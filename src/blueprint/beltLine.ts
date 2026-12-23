import {
    BlueprintBuilding,
    BlueprintData,
    IODir,
    StationParameters,
} from "./parser";
import { Command } from "@/render/command";
import {
    absToLocal,
    areaGridSize,
    AreaGridOrigin,
    bandKey,
    localToAbs,
    mapBuildingPoints,
    ROOT_GRID_SIZE,
} from "./globe";
import { bandOfRow, PlanetBand } from "@/planet/planet";
import { createBuilding } from "./create";
import { stationPortItemId } from "./setStationPort";
import { itemIconId } from "@/data/icons";
import { isInterstellarStation } from "@/data/items";

/** 传送带路径走法模式（R 键循环切换） */
export type BeltPathMode =
    | "latFirst" // 默认：先走纬度线（x/东西），后走经度线（y/南北）
    | "lonFirst" // 先走经度线（y/南北），后走纬度线（x/东西）
    | "straight"; // 两点之间直线等分（自由角度，见 `freePath`）

/** 经向短弧位移：把 x1-x0 归一化到 (-gridSize/2, gridSize/2]；`gridSize` = 该区域一整圈的经向格数 */
function shortArcDelta(x0: number, x1: number, gridSize = ROOT_GRID_SIZE): number {
    let dx = x1 - x0;
    dx =
        ((((dx + gridSize / 2) % gridSize) + gridSize) % gridSize) -
        gridSize / 2;
    return dx;
}

/** L 形路径：先走 x 方向 stepsX 步，再走 y 方向 stepsY 步 */
function lShape(
    x0: number,
    y0: number,
    dx: number,
    dy: number,
    xFirst: boolean,
    gridSize = ROOT_GRID_SIZE
): { x: number; y: number }[] {
    const pts: { x: number; y: number }[] = [];
    let x = x0,
        y = y0;
    pts.push({ x, y });

    const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepsX = Math.abs(Math.round(dx));
    const stepsY = Math.abs(Math.round(dy));

    const first = xFirst
        ? {
              fn: () => {
                  x = (x + sx + gridSize) % gridSize;
              },
              n: stepsX,
          }
        : {
              fn: () => {
                  y += sy;
              },
              n: stepsY,
          };
    const second = xFirst
        ? {
              fn: () => {
                  y += sy;
              },
              n: stepsY,
          }
        : {
              fn: () => {
                  x = (x + sx + gridSize) % gridSize;
              },
              n: stepsX,
          };

    for (let i = 0; i < first.n; i++) {
        first.fn();
        pts.push({ x, y });
    }
    for (let i = 0; i < second.n; i++) {
        second.fn();
        pts.push({ x, y });
    }
    return pts;
}

/**
 * 自由角度直线：两端点之间按 `round(欧氏距离)` 等分，节点可以是分数格。
 *
 * 游戏真实蓝图（`data/不同斜角传送带.json`）即如此：端点是整格点，段数
 * = round(直线长度)，中间节点 = 起点到终点的等分点，每段约 1 格。
 * x 为经向环形坐标，逐点按短弧回绕。
 */
function freePath(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    gridSize = ROOT_GRID_SIZE
): { x: number; y: number }[] {
    const dx = shortArcDelta(x0, x1, gridSize);
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return [{ x: wrapX(x0, gridSize), y: y0 }];
    const n = Math.max(1, Math.round(len));
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= n; i++) {
        // 末点直接用目标值，避免 x0 + dx 的浮点尾巴
        if (i === n) pts.push({ x: wrapX(x1, gridSize), y: y1 });
        else
            pts.push({
                x: wrapX(x0 + (dx * i) / n, gridSize),
                y: y0 + (dy * i) / n,
            });
    }
    return pts;
}

/**
 * 传送带路径：返回从 (p0) 到 (p1) 的节点序列。
 * - `latFirst` / `lonFirst`：整数格 L 形，每步仅沿 x 或 y 移动一格；
 * - `straight`：自由角度直线，节点可为分数（{@link freePath}）。
 * x 方向为经向环形坐标（0 ~ gridSize），自动取短弧。
 * @param mode 路径走法：latFirst / lonFirst / straight
 */
export function rasterizeLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    mode: BeltPathMode = "latFirst",
    gridSize = ROOT_GRID_SIZE
): { x: number; y: number }[] {
    if (mode === "straight") return freePath(x0, y0, x1, y1, gridSize);
    const dx = shortArcDelta(x0, x1, gridSize);
    const dy = y1 - y0;
    return lShape(x0, y0, dx, dy, mode === "latFirst", gridSize);
}

/**
 * 下游方向 (a→b) → 传送带 yaw（0° = +y，90° = +x）。
 * 支持分数坐标，并经向按短弧计算，因此任意斜率的直线/拐角都可用。
 */
function directionYaw(
    a: { x: number; y: number },
    b: { x: number; y: number },
    gridSize = ROOT_GRID_SIZE
): number {
    const rad = Math.PI / 180;
    const dx = shortArcDelta(a.x, b.x, gridSize);
    const dy = b.y - a.y;
    return (Math.atan2(dx, dy) / rad + 360) % 360;
}

/** 相邻两节点 (a→b) 的方向 yaw；两点重合返回 null */
function stepYaw(
    a: { x: number; y: number },
    b: { x: number; y: number },
    gridSize = ROOT_GRID_SIZE
): number | null {
    const dx = shortArcDelta(a.x, b.x, gridSize);
    const dy = b.y - a.y;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return null;
    return directionYaw(a, b, gridSize);
}

/**
 * 单元格 yaw = **进入方向与离开方向的平分角**（游戏真实蓝图实测）。
 * 直格两者相同 → 就是行进方向；拐角格两者相差 90° → 得到 45° 的斜角
 * （例如东进南出 → 135°，南进西出 → 225°），游戏里的转弯格正是这么存的；
 * 只写"离开方向"会让传送带在拐角处缺失 45° 过渡。
 *
 * 方向按连续坐标计算，所以自由角度直线/任意角度拐角的平分角也走同一套公式。
 */
function cellYaw(
    prev: { x: number; y: number } | null,
    next: { x: number; y: number } | null,
    self: { x: number; y: number },
    fallbackYaw: number,
    gridSize = ROOT_GRID_SIZE
): number {
    const dirIn = prev === null ? null : stepYaw(prev, self, gridSize);
    const dirOut = next === null ? null : stepYaw(self, next, gridSize);
    if (dirIn === null) return dirOut ?? fallbackYaw;
    if (dirOut === null) return dirIn;
    const rad = Math.PI / 180;
    const vx = Math.sin(dirIn * rad) + Math.sin(dirOut * rad);
    const vy = Math.cos(dirIn * rad) + Math.cos(dirOut * rad);
    if (Math.abs(vx) < 1e-9 && Math.abs(vy) < 1e-9) return dirOut; // 180° 折返（不应出现）：退回离开方向
    const deg = Math.atan2(vx, vy) / rad;
    return (deg + 360) % 360;
}

/**
 * 传送带坡度剖面：**起点/终点的单元格与首末两段都保持水平**，爬坡夹在中间。
 *
 * 结构：`z[0] = z[1] = z0`（第一个点水平建造，首段不爬坡）→ 爬坡段 →
 * 剩余节点全部平铺在 `z1`（**最后一段永远水平**，终点格只放一条 z1 的带）。
 *
 * 爬坡写法按"可用水平爬升段数"选择（样本 `data/三种坡度上升的高度1.json`）：
 * - 可用段 ≥ 2×剩余层数 → 缓坡：两段各升 0.5 层（样本链 1：z = 0,0,0.5,1,1）；
 * - 否则 → 陡坡：一段升 1 层（样本链 2：z = 0,0,1,1）；
 * - 层数超出可用段 → 先在**起点后第一格**原地垂直堆叠补层（样本链 3 的写法）。
 * 可用段 = 总段数 − 2（首段与末段固定水平）。
 *
 * 特殊长度：
 * - 单格路径（A=B）：只能原地堆叠；
 * - 两节点路径（L=1）：首段水平到终点格，再在该格原地垂直升层
 *   （用户规则"一格的爬升只能通过垂直爬升实现"）。
 *
 * 同一格的重复节点（垂直/堆叠）共用一个平面下标：yaw 由调用方按平面路径取，
 * 因此原地升层的带仍朝行进方向（与样本链 3 一致，不会退回 fallbackYaw）。
 */
function slopeProfile(
    pointCount: number,
    z0: number,
    z1: number
): { idx: number; z: number }[] {
    const nodes: { idx: number; z: number }[] = [{ idx: 0, z: z0 }];
    const dir = Math.sign(z1 - z0);
    const EPS = 1e-6;
    if (dir === 0) {
        for (let i = 1; i < pointCount; i++) nodes.push({ idx: i, z: z0 });
        return nodes;
    }
    if (pointCount === 1) {
        // 单格路径：只能原地堆叠
        let z = z0;
        while (Math.abs(z1 - z) > EPS) {
            z += dir * Math.min(1, Math.abs(z1 - z));
            nodes.push({ idx: 0, z });
        }
        return nodes;
    }
    // 第一个点水平建造：首段固定平铺
    nodes.push({ idx: 1, z: z0 });
    if (pointCount === 2) {
        // L=1 没有水平爬升空间：到终点格后原地垂直升层
        let z = z0;
        while (Math.abs(z1 - z) > EPS) {
            z += dir * Math.min(1, Math.abs(z1 - z));
            nodes.push({ idx: 1, z });
        }
        return nodes;
    }
    let i = 1;
    let z = z0;
    // 可用水平爬升段 = 总段数 − 首段 − 末段
    const climbGaps = pointCount - 3;
    // 层数超出水平爬升能力：先在起点后第一格垂直堆叠补层
    let excess = Math.abs(z1 - z0) - climbGaps;
    while (excess > EPS) {
        const step = Math.min(1, excess);
        z += dir * step;
        excess -= step;
        nodes.push({ idx: 1, z });
    }
    while (Math.abs(z1 - z) > EPS) {
        const remaining = pointCount - 2 - i;
        const levelsLeft = Math.abs(z1 - z);
        if (
            remaining >= 2 &&
            levelsLeft >= 1 - EPS &&
            remaining >= 2 * Math.ceil(levelsLeft - EPS)
        ) {
            // 缓坡：两段各升 0.5 层
            nodes.push({ idx: i + 1, z: z + dir * 0.5 });
            nodes.push({ idx: i + 2, z: z + dir });
            i += 2;
            z += dir;
        } else if (remaining >= 1 && levelsLeft >= 1 - EPS) {
            // 陡坡：一段升 1 层
            nodes.push({ idx: i + 1, z: z + dir });
            i += 1;
            z += dir;
        } else if (remaining >= 1) {
            // 只剩 0.5 层：一段收口
            nodes.push({ idx: i + 1, z: z1 });
            i += 1;
            z = z1;
        } else {
            // 兜底：段位用尽时在当前格堆叠（正常不会走到这里，excess 已提前处理）
            z += dir * Math.min(1, levelsLeft);
            nodes.push({ idx: i, z });
        }
    }
    for (let j = i + 1; j < pointCount; j++) nodes.push({ idx: j, z: z1 });
    return nodes;
}

/**
 * 传送带端点绑定的建筑口（起/止各一个，见 `@/data/beltPorts` 的标定表）。
 * 起点的口 = **取出**（建筑→带：`inputObjIdx/inputFromSlot`），
 * 终点的口 = **送入**（带→建筑：`outputObjIdx/outputToSlot`），与游戏一致；
 * 建筑自身不写反向引用（真实蓝图里建筑的 out/in 恒为 -1/0/0/0）。
 */
export interface BeltPortEnd {
    /** 目标建筑（其 `index` 必须是当前蓝图里的值） */
    building: BlueprintBuilding;
    /** 建筑上的口编号（游戏 slot） */
    slot: number;
    /** 口的网格坐标：可为分数（口不在整格上），z 为高度格 */
    point: { x: number; y: number; z: number };
    /** 口的朝外法线（网格轴向单位向量） */
    nx: number;
    /** 口的朝外法线（网格轴向单位向量） */
    ny: number;
}

/** 口所在格的**整数身份**（经向回绕到 0..ROOT_GRID_SIZE） */
function portCell(
    point: { x: number; y: number },
    gridSize = ROOT_GRID_SIZE
): { x: number; y: number } {
    return {
        x: wrapX(Math.round(point.x), gridSize),
        y: Math.round(point.y),
    };
}

/** 经向回绕到 0..gridSize-1（gridSize = 该区域一整圈的经向格数） */
function wrapX(x: number, gridSize = ROOT_GRID_SIZE): number {
    return ((x % gridSize) + gridSize) % gridSize;
}

/** 口格的**记录位置**写成口的精确坐标（游戏即如此：带端贴在建筑口上，位置是分数） */
function placeAtPort(
    belt: BlueprintBuilding,
    point: { x: number; y: number; z: number },
    gridSize = ROOT_GRID_SIZE
): void {
    const x = wrapX(point.x, gridSize);
    for (const p of belt.localOffset) {
        p.x = x;
        p.y = point.y;
        p.z = point.z;
    }
}

/** 高度层（0.1 格精度）：同一格不同高度是游戏允许的桥接（样本有同格 z=0 / z=0.5 两条带） */
function zLayer(z: number): number {
    return Math.round(z * 10) / 10;
}

/** 普通传送带的"格身份"：格 + 高度层 */
function cellKey(b: BlueprintBuilding, gridSize = ROOT_GRID_SIZE): string {
    return `${b.areaIndex}:${wrapX(
        Math.round(b.localOffset[0].x),
        gridSize
    )},${Math.round(b.localOffset[0].y)},${zLayer(b.localOffset[0].z)}`;
}

/**
 * 接在建筑口上的传送带的身份 = **口**（取/送方向 + 建筑 index + 口编号 + 高度层）。
 *
 * 为什么不能按格判重：口格的记录位置是口的**精确坐标**（游戏如此，见 {@link placeAtPort}），
 * 四向分流器四个口都在 ±0.2 格处 → `round()` 后全部落在**分流器自己那一格**。
 * 按格判重会把"给第二个口接带"误判成"该格已有带"而整条丢弃，
 * 表现为"传送带接分流器没反应 / 没有连接"（用户反馈，样本 `分流器6状态.txt` 里
 * 同一分流器的 0 口与 2 口各有一条带）。
 *
 * 注意：只有被连接的一端是**建筑**时才算"口带"；带↔带的串联仍是普通格身份
 * （否则每一条串联带都会变成"口带"，同格截断判定就失效了）。
 */
function portKey(
    b: BlueprintBuilding,
    byIndex: ReadonlyMap<number, BlueprintBuilding>
): string | null {
    const isInput = b.inputObjIdx >= 0;
    const idx = isInput ? b.inputObjIdx : b.outputObjIdx;
    if (idx < 0) return null;
    const other = byIndex.get(idx);
    if (!other || isBelt(other)) return null;
    const slot = isInput ? b.inputFromSlot : b.outputToSlot;
    return `${b.areaIndex}:${isInput ? "in" : "out"}:${idx}:${slot}:${zLayer(
        b.localOffset[0].z
    )}`;
}

/** 自由角度带的"位置身份"：经向回绕后把 x/y 量化到 1e-3 格 + 高度层 */
function freePointKey(
    b: BlueprintBuilding,
    gridSize = ROOT_GRID_SIZE
): string {
    const p = b.localOffset[0];
    const q = (v: number) => Math.round(v * 1000) / 1000;
    return `${b.areaIndex}:pt:${q(wrapX(p.x, gridSize))},${q(
        p.y
    )},${zLayer(p.z)}`;
}

/** 坐标是否不在整格上（自由角度带的中间节点/口带端点是分数坐标） */
function isFractional(p: { x: number; y: number }): boolean {
    return (
        Math.abs(p.x - Math.round(p.x)) > 1e-4 ||
        Math.abs(p.y - Math.round(p.y)) > 1e-4
    );
}

/**
 * 传送带在占用表里的键：
 * - 口带 → 口身份（见 {@link portKey}）；
 * - 自由角度带的分数节点 → 位置身份（{@link freePointKey}）；
 * - 其余整格节点 → 格身份（{@link cellKey}）。
 *
 * 不能对所有带都 round 成格：自由角度线按比例等分，两个相邻节点
 * 可能四舍五入到同一格（样本 `data/不同斜角传送带.json` 的 #3/#4、#7/#8），
 * 按格判重会把后一条带误判成"该格已有带"而截断。
 * 端点仍吸整格，所以自由线和已有 cardinal 线路仍能在整格节点处复用/截断。
 */
function occupancyKey(
    b: BlueprintBuilding,
    byIndex: ReadonlyMap<number, BlueprintBuilding>,
    gridSize = ROOT_GRID_SIZE
): string {
    return (
        portKey(b, byIndex) ??
        (isFractional(b.localOffset[0])
            ? freePointKey(b, gridSize)
            : cellKey(b, gridSize))
    );
}

/** 判断某格上是否已有传送带（同 itemId 家族：2001/2002/2003） */
function isBelt(b: BlueprintBuilding): boolean {
    return b.itemId >= 2001 && b.itemId <= 2003;
}

/**
 * 收集某条传送带所在的**完整链路**（双向）：沿 `outputObjIdx` 向下游、
 * 沿"谁指向我"向上游。返回按行进顺序排列的建筑下标数组
 * （依赖既有不变量 `b.index === 数组下标`，见 `CreateBeltLineCommand`）。
 *
 * 用于编辑器"整条链路高亮"：悬停/选中任意一节，整条线路一起亮。
 * 防环：访问集去重，两个方向都不会重访；多个上游（非法数据）只认第一个。
 */
export function collectBeltChain(
    buildings: readonly BlueprintBuilding[],
    startIndex: number
): number[] {
    const start = buildings[startIndex];
    if (start === undefined || !isBelt(start)) return [];
    const next = new Map<number, number>();
    const prev = new Map<number, number>();
    for (const b of buildings) {
        if (!isBelt(b) || b.outputObjIdx < 0) continue;
        next.set(b.index, b.outputObjIdx);
        if (!prev.has(b.outputObjIdx)) prev.set(b.outputObjIdx, b.index);
    }
    const seen = new Set<number>();
    // 下游：start → 末格
    const downstream: number[] = [];
    let cur: number | undefined = start.index;
    while (cur !== undefined && !seen.has(cur)) {
        seen.add(cur);
        downstream.push(cur);
        cur = next.get(cur);
    }
    // 上游：链头 → start 的前一格（逆序收集后反转）
    const upstream: number[] = [];
    let up = prev.get(start.index);
    while (up !== undefined && !seen.has(up)) {
        seen.add(up);
        upstream.push(up);
        up = prev.get(up);
    }
    upstream.reverse();
    return [...upstream, ...downstream];
}

/**
 * 由拖拽起止网格点构造一条传送带（尚未入库）。
 * 每格 yaw = 进入/离开方向的平分角（拐角处为 45° 斜角，与游戏一致）；
 * 末格延续最后一段方向，单点时退回 @param fallbackYaw。
 * 相邻格之间的 outputObjIdx 在命令执行、index 分配后建立。
 *
 * `straight` 模式是**自由角度直线**：端点仍是整格（或建筑口），中间节点按
 * `round(欧氏距离)` 等分，坐标可为分数；游戏真实样本见 `data/不同斜角传送带.json`。
 * `latFirst` / `lonFirst` 仍是每步一格的 L 形路径。
 *
 * 端点绑定建筑口时（@param startPort / @param endPort）：
 * - 口格的**身份**取 `round(口坐标)`，**记录位置**写成口的精确坐标；
 * - 口格的外侧一格固定为 `口格 + 口法线`，保证带沿口的面离开/进入（游戏要求）；
 * - 带的高度 = 从起点高度到终点高度自动生成坡度（见 {@link slopeProfile}）：
 *   起点绑口时取口高度，否则取 `startZ`；终点绑口时取口高度，否则取 `baseZ`；
 *   两端相同即整条同高（`data/阶梯高度传送带.json` 的做法）；
 * - 连接字段（out/in + slot + offset）在构造时就写好，由命令分配 index 后生效。
 * @param pathMode 路径走法模式
 */
export function buildBeltLine(
    itemId: number,
    modelIndex: number,
    p0: { x: number; y: number },
    p1: { x: number; y: number },
    fallbackYaw: number,
    pathMode: BeltPathMode = "latFirst",
    startPort: BeltPortEnd | null = null,
    endPort: BeltPortEnd | null = null,
    /** 该区域的经向格数（一整圈）：赤道带 1000、160 段带 800 ……；缺省按赤道带 */
    gridSize = ROOT_GRID_SIZE,
    /**
     * 终点高度（建造高度，↑/↓ 调整）：**省略 = 起点高度**（整条同高，兼容旧调用）。
     * 绑定时以口高度为准（口高度与起点不同 → 自动生成坡度）。
     */
    baseZ?: number,
    /**
     * 起点高度（A 点继承口/已有带的高度）：**省略 = baseZ**（整条同高，无坡度）。
     * 起点绑定 startPort 时以口高度为准。
     */
    startZ?: number,
    /** 终点拧转角（度），省略时整条带使用 startTilt。 */
    baseTilt?: number,
    /** A 点拧转角（度），省略时与 baseTilt 相同。 */
    startTilt?: number
): BlueprintBuilding[] {
    const z0 = startPort?.point.z ?? startZ ?? baseZ ?? 0;
    const z1 = endPort?.point.z ?? baseZ ?? z0;
    const g0 = startPort ? portCell(startPort.point, gridSize) : { ...p0 };
    const g1 = endPort ? portCell(endPort.point, gridSize) : { ...p1 };
    const b0 = startPort
        ? { x: wrapX(g0.x + startPort.nx, gridSize), y: g0.y + startPort.ny }
        : g0;
    const b1 = endPort
        ? { x: wrapX(g1.x + endPort.nx, gridSize), y: g1.y + endPort.ny }
        : g1;
    const pts = rasterizeLine(b0.x, b0.y, b1.x, b1.y, pathMode, gridSize);
    if (startPort) pts.unshift(g0);
    if (endPort) pts.push(g1);
    // 每个平面节点的 yaw 只由平面路径决定：同格的重复节点（垂直/堆叠）沿用同一朝向
    const yaws = pts.map((p, i) =>
        cellYaw(
            pts[i - 1] ?? null,
            pts[i + 1] ?? null,
            p,
            fallbackYaw,
            gridSize
        )
    );
    const nodes = slopeProfile(pts.length, z0, z1);
    const belts = nodes.map((n) =>
        createBuilding(itemId, modelIndex, pts[n.idx], yaws[n.idx], n.z)
    );
    const tilt0 = startTilt ?? baseTilt ?? 0;
    const tilt1 = baseTilt ?? tilt0;
    // 拧转角按**平面节点**插值：同格的垂直/堆叠节点共用同一角度（与 yaw 一致）。
    const tilts = pts.map((_p, i) =>
        tilt0 +
        (tilt1 - tilt0) * (pts.length <= 1 ? 1 : i / (pts.length - 1))
    );
    for (let i = 0; i < belts.length; i++) {
        // A 点锁定起始角，终点使用当前建造角；中间节点逐格平滑拧转。
        belts[i].tilt = tilts[nodes[i].idx];
    }
    for (let i = 0; i < belts.length; i++) {
        // 传送带 slot 与游戏一致：inputToSlot 恒为 1；outputToSlot 为 1（有下游）或 0（末格）
        belts[i].inputToSlot = 1;
        belts[i].outputToSlot = i < belts.length - 1 ? 1 : 0;
    }
    // 口格：记录位置改成口的精确坐标 + 写连接字段
    if (startPort) {
        const first = belts[0];
        placeAtPort(first, startPort.point, gridSize);
        first.inputObjIdx = startPort.building.index;
        first.inputFromSlot = startPort.slot;
        first.inputToSlot = 1;
        first.inputOffset = 0;
    }
    if (endPort) {
        const last = belts[belts.length - 1];
        placeAtPort(last, endPort.point, gridSize);
        last.outputObjIdx = endPort.building.index;
        last.outputToSlot = endPort.slot;
        last.outputFromSlot = 0;
        last.outputOffset = 0;
    }
    return belts;
}

/* ------------------------------------------------------------------------------------------------
 * 跨带建造：把起点带坐标系下的路径按纬度带拆组。
 *
 * 编辑画布下每条纬度带一个区域（见 `@/blueprint/globe`），传送带路径越出起点带时，
 * 越界节点要落到相邻带的区域里 —— 游戏导出的跨带蓝图（如"跨赤道带与 160 段带的
 * 传送带链"）就是这么存的：链上节点的 `areaIndex` 各归各带，`outputObjIdx` 按
 * 建筑全局 index 引用、不要求同区域，边界两侧的末格/首格物理相邻即可接驳。
 * ---------------------------------------------------------------------------------------------- */

/** 传送带路径按纬度带拆分后的一组：同一条带上的连续节点 */
export interface BeltBandGroup {
    /** 该组节点所在的纬度带 */
    band: PlanetBand;
    /** 该带画布区域的原点（可能是还没建区域的虚拟规范原点，见 `canvasBandArea`） */
    origin: AreaGridOrigin;
    /** 区域下标；-1 = 该带还没有区域（提交前先 `ensureCanvasArea` 补建） */
    areaIndex: number;
    /** 已换算到该区域坐标系的节点（保持路径顺序；起点带节点原样保留） */
    belts: BlueprintBuilding[];
}

/** 传送带命令的跨带参数：每个节点所属区域 + 各区域画布原点（缺省 = 整条同区域，兼容旧调用） */
export interface BeltLineAreas {
    /** 与 belts 同序：每个节点的区域下标；缺省下标全部取命令的 `areaIndex` */
    areaAssignments?: number[];
    /** 区域下标 → 画布原点；跨区域的相邻 / 汇入判定用它换算绝对位置 */
    origins?: (AreaGridOrigin | undefined)[];
}

/**
 * 两个可能在不同区域（纬度带）的建筑格是否**物理相邻**（≤1.5 全球格）。
 *
 * 跨带后两条带的局部格不能直接比距离（经向格宽不同），统一换算成
 * "绝对纬度行 + 经度分数（0..1 圈）"再算；经向取短弧。
 */
export function adjacentAcrossAreas(
    a: BlueprintBuilding,
    aOrigin: AreaGridOrigin | undefined,
    b: BlueprintBuilding,
    bOrigin: AreaGridOrigin | undefined
): boolean {
    if (aOrigin === undefined || bOrigin === undefined) return false;
    const pa = localToAbs(aOrigin, a.localOffset[0]);
    const pb = localToAbs(bOrigin, b.localOffset[0]);
    let dLon = pb.lonFrac - pa.lonFrac;
    dLon = ((((dLon + 0.5) % 1) + 1) % 1) - 0.5;
    return Math.hypot(dLon * ROOT_GRID_SIZE, pb.row - pa.row) < 1.5;
}

/**
 * 把"起点带坐标系"下栅格化好的传送带节点按**所在纬度带**拆组（跨带建造）。
 *
 * - **纬向**：绝对行在画布上是连续的，换算只是平移（y′ = 绝对行 − 新区域原点纬度）；
 * - **经向**：两条带的格宽不同（seg200 一圈 1000 格、seg160 一圈 800 格……），
 *   按物理经度比例换算 x。起点带**整格**节点吸附到新带最近整格 —— 游戏导出的跨带
 *   蓝图正是这么存（节点在新带的格点上、在父区域坐标系里是分数，如样本里的 -0.25）；
 *   **分数**节点（自由角度直线中间点 / 建筑口端点）保留分数，物理位置一格不动；
 * - 越出星球的行按旧"边界截断"规则处理：该格及其后的节点全部丢弃；
 * - 换带节点的 yaw 按**新带格网**重算（经向格宽变了，同样的行进方向角度不同；
 *   游戏跨带样本里边界节点的 173.75° 就是这么来的），起点带节点保持原 yaw。
 *
 * @param belts 起点带坐标系下的路径节点（`buildBeltLine` 的输出，顺序 = 行进顺序）
 * @param startOrigin 起点带画布区域原点
 * @param startAreaIndex 起点带区域下标
 * @param resolve 其它纬度带 → 该带画布区域（原点 + 区域下标）；返回 null = 该带不可用，
 *   当作越界截断。预览用 `canvasBandArea` 的虚拟原点，提交用补建后的真实原点，
 *   画布下两者一致（见 `@/blueprint/globe` 的画布约定）。
 */
export function splitBeltPathToBands(
    belts: BlueprintBuilding[],
    startOrigin: AreaGridOrigin,
    startAreaIndex: number,
    resolve: (
        band: PlanetBand
    ) => { origin: AreaGridOrigin; areaIndex: number } | null
): BeltBandGroup[] {
    if (belts.length === 0) return [];
    const startBand = bandOfRow(startOrigin.latitude);
    if (startBand === null) return [];
    const startKey = bandKey(startBand);
    // 每个节点的绝对位置（行可为分数：自由角度直线的中间点 / 口端点）
    const absList = belts.map((b) => localToAbs(startOrigin, b.localOffset[0]));
    const groups: {
        band: PlanetBand;
        origin: AreaGridOrigin;
        areaIndex: number;
        slots: { belt: BlueprintBuilding; abs: (typeof absList)[number]; index: number }[];
    }[] = [];
    const byKey = new Map<string, (typeof groups)[number]>();
    for (let i = 0; i < belts.length; i++) {
        // 越出星球：与旧"边界截断"同规则，该格及其后的节点全部丢弃
        const band = bandOfRow(Math.floor(absList[i].row));
        if (band === null) break;
        const key = bandKey(band);
        let group = byKey.get(key);
        if (group === undefined) {
            const resolved =
                key === startKey
                    ? { origin: startOrigin, areaIndex: startAreaIndex }
                    : resolve(band);
            if (resolved === null) break;
            group = {
                band,
                origin: resolved.origin,
                areaIndex: resolved.areaIndex,
                slots: [],
            };
            byKey.set(key, group);
            groups.push(group);
        }
        group.slots.push({ belt: belts[i], abs: absList[i], index: i });
    }
    return groups.map((group) => {
        const beltsOut = group.slots.map((s) => s.belt);
        if (bandKey(group.band) === startKey) {
            // 起点带：坐标系没变，节点原样保留（命令层照旧按起点区域入库）
            return {
                band: group.band,
                origin: group.origin,
                areaIndex: group.areaIndex,
                belts: beltsOut,
            };
        }
        const turn = areaGridSize(group.origin.segment);
        // 节点换算到本带局部格
        const locals = group.slots.map((s) => {
            const src = s.belt.localOffset[0];
            const raw = s.abs.lonFrac * turn - group.origin.longitude;
            return {
                x: isFractional(src) ? wrapX(raw, turn) : wrapX(Math.round(raw), turn),
                y: s.abs.row - group.origin.latitude,
                z: src.z,
            };
        });
        // 同组节点用换算后坐标，跨组邻居按绝对位置换算到本带格坐标
        const localAt = new Map<number, { x: number; y: number }>();
        group.slots.forEach((s, k) => localAt.set(s.index, locals[k]));
        const coordAt = (index: number): { x: number; y: number } | null => {
            const hit = localAt.get(index);
            if (hit !== undefined) return hit;
            const abs = absList[index];
            return abs === undefined
                ? null
                : {
                      x: abs.lonFrac * turn - group.origin.longitude,
                      y: abs.row - group.origin.latitude,
                  };
        };
        const out = group.slots.map((s, k) => {
            // 换带节点 yaw 按本带格网重算（邻居坐标随格宽缩放，行进方向角随之变化）
            const yaw = cellYaw(
                coordAt(s.index - 1),
                coordAt(s.index + 1),
                locals[k],
                s.belt.yaw[0],
                turn
            );
            const belt = mapBuildingPoints(
                s.belt,
                group.areaIndex,
                (p) => ({ x: locals[k].x, y: locals[k].y, z: p.z })
            );
            belt.yaw = [yaw, yaw];
            return belt;
        });
        return {
            band: group.band,
            origin: group.origin,
            areaIndex: group.areaIndex,
            belts: out,
        };
    });
}

/**
 * 批量铺设一条传送带：整条作为一个命令，一次撤销移除整段。
 *
 * 执行时统一分配 index/area，再按顺序串联相邻格（只写 outputObjIdx，与游戏一致；
 * 末格 outputObjIdx=-1、outputToSlot=0）。已存在传送带的格子处理规则：
 * - 该格是**已有线路的末格**（没有下游）→ 复用（含它的 index 与所有引用），
 *   常见于"接着上一段继续画"；并用实际上下游重算它的 yaw（跨拖拽拼接处进入方向
 *   来自上一次拖拽）。
 * - 该格在**已有线路中间**（已有下游）→ 再接入会形成两个上游，游戏不支持
 *   （需要分流器/集装机），因此本次拖拽在冲突格**之前**截断：冲突格与其后的格都不新建，
 *   已建的前缀保留并正常终结，老线路逐字段不变。
 *
 * 这样多次拖拽拼接不会出现"同一格两条传送带"（游戏里一格只能有一条）。
 * 撤销时弹出新增格，并恢复被复用格的 yaw 与输出连接。
 *
 * `areaIndex` = 缺省区域（兼容旧调用）；跨带路径由编辑器按带拆组后用 `areas`
 * 逐节点指派区域，相邻格跨区域时 `outputObjIdx` 按全局 index 引用（游戏支持）。
 * `gridSize` = 起点区域一整圈的经向格数；其它区域按各自段数换算。
 */
export class CreateBeltLineCommand implements Command {
    /**
     * 被扩宽区域的原始宽度（每个区域记一次，撤销时还原）。
     * 跨带路径会写到多个区域，不能再像旧版那样只记起点区域一个值。
     */
    private sizeChanges: { areaIndex: number; prevSizeX: number }[] = [];
    /**
     * 复用的已有传送带：撤销时恢复其原 yaw 与输出连接。
     *
     * 复用格在 `do` 里会被重新接到本次新增的下一格；只恢复 yaw 不够——
     * 新增格撤销后 outputObjIdx 会指向已弹出的下标（悬空引用，导出即非法）。
     */
    private reused: {
        belt: BlueprintBuilding;
        yaw: [number, number];
        outputObjIdx: number;
        outputToSlot: number;
        outputFromSlot: number;
        outputOffset: number;
    }[] = [];
    /** 本次实际新增的传送带数量（undo 时按此弹出） */
    private added = 0;
    /** 本次建立的路径（新建 + 复用的对象，按路径顺序） */
    private path: BlueprintBuilding[] = [];
    /** 物流站口方向改动（撤销时逐口还原） */
    private portDirChanges: {
        building: BlueprintBuilding;
        slot: number;
        prev: number;
    }[] = [];
    /** 新建带接到物流站/大矿机口时按口配置写入的图标（撤销时还原） */
    private beltParamChanges: {
        belt: BlueprintBuilding;
        prev: BlueprintBuilding["parameters"];
    }[] = [];
    /** 起点/终点是否真的接上了建筑口（被截断时不算） */
    private connectedStart = false;
    private connectedEnd = false;
    /**
     * 本次是否真的把末格汇入到了 {@link mergeTarget}。
     * 路径被截断（末格没走到目标旁边）、目标与末格重合时都是 false，
     * 编辑器据此提示"末端未能接到目标节点"。跨区域目标允许汇入（物理相邻即可）。
     */
    private mergedFlag = false;

    constructor(
        private readonly belts: BlueprintBuilding[],
        /** 起点绑定的建筑口（取出：建筑→带） */
        private readonly startPort: BeltPortEnd | null = null,
        /** 终点绑定的建筑口（送入：带→建筑） */
        private readonly endPort: BeltPortEnd | null = null,
        /** 整条带所属区域（缺省 0 = 根区域）；跨带路径逐节点指派后它只是缺省值 */
        private readonly areaIndex = 0,
        /** 起点区域一整圈的经向格数（缺省按赤道带 1000） */
        private readonly gridSize = ROOT_GRID_SIZE,
        /**
         * 汇入目标（阶段 7）：末格输出指向这条**已建**传送带，目标原线路完全不动。
         * 与"末格终结"（末格 outputObjIdx = -1）互斥；与 endPort 也互斥（endPort 优先）。
         * 允许多个上游指向同一节点（游戏/渲染都按多入边处理）。
         */
        private readonly mergeTarget: BlueprintBuilding | null = null,
        /** 跨带参数：逐节点区域指派 + 各区域画布原点（缺省整条同区域，兼容旧调用） */
        private readonly areas: BeltLineAreas = {}
    ) {}

    /** 本次是否成功汇入（`queue.push()` 同步执行 do 后可读） */
    get merged(): boolean {
        return this.mergedFlag;
    }

    do(data: BlueprintData): void {
        this.reused = [];
        this.added = 0;
        this.path = [];
        this.portDirChanges = [];
        this.beltParamChanges = [];
        this.sizeChanges = [];
        this.connectedStart = false;
        this.connectedEnd = false;
        this.mergedFlag = false;
        if (this.belts.length === 0) return;
        // 逐节点区域：跨带路径由编辑器按带拆组后指派（见 `splitBeltPathToBands`），
        // 缺省全部落在起点区域（兼容旧调用）。经向格数按各自区域的段数取。
        const areaOf = (i: number): number =>
            this.areas.areaAssignments?.[i] ?? this.areaIndex;
        const turnOf = (areaIndex: number): number => {
            if (areaIndex === this.areaIndex) return this.gridSize;
            const area = data.areas[areaIndex];
            return area !== undefined
                ? areaGridSize(area.areaSegments)
                : this.gridSize;
        };

        const existing = new Map<string, BlueprintBuilding>();
        /** index → 建筑（判断"带接的是建筑还是带"用） */
        const byIndex = new Map<number, BlueprintBuilding>();
        for (const b of data.buildings) byIndex.set(b.index, b);
        for (const b of data.buildings) {
            if (isBelt(b))
                existing.set(occupancyKey(b, byIndex, turnOf(b.areaIndex)), b);
        }

        for (let i = 0; i < this.belts.length; i++) {
            const b = this.belts[i];
            const areaIndex = areaOf(i);
            b.areaIndex = areaIndex;
            const area = data.areas[areaIndex];
            if (area === undefined)
                throw new Error("Placement area not found on canvas");
            const gridSize = turnOf(areaIndex);
            // 占用键里带区域号：先归到本条带的区域，再查占用表（否则跨区域的同格会误判）
            const portBound =
                (i === 0 && this.startPort !== null) ||
                (i === this.belts.length - 1 && this.endPort !== null);
            const hit = existing.get(occupancyKey(b, byIndex, gridSize));
            if (hit !== undefined) {
                // 口已被占用：该口已经有带（游戏里一个口只能接一条），本次拖拽截断
                if (portBound) break;
                // 该格已在某条线路**中间**（已有下游）：再接入会形成两个上游，游戏不支持
                // （需要分流器/集装机）。此时截断本次拖拽：不改动已有格、也不再新建后续格，
                // 保证老线路完整且不产生非法数据。
                if (hit.outputObjIdx >= 0) break;
                // 复用它（常见于"接着上一段继续画"：上一段末格没有下游）
                this.reused.push({
                    belt: hit,
                    yaw: [hit.yaw[0], hit.yaw[1]],
                    outputObjIdx: hit.outputObjIdx,
                    outputToSlot: hit.outputToSlot,
                    outputFromSlot: hit.outputFromSlot,
                    outputOffset: hit.outputOffset,
                });
                this.path.push(hit);
                continue;
            }
            if (b.localOffset[0].y < 0 || b.localOffset[0].y >= area.size.y)
                throw new Error("Placement outside the latitude band");
            // 首次碰到该区域时记下原始宽度（撤销时还原；没扩宽就是还原成原值）
            if (!this.sizeChanges.some((c) => c.areaIndex === areaIndex))
                this.sizeChanges.push({
                    areaIndex,
                    prevSizeX: area.size.x,
                });
            b.index = data.buildings.length;
            data.buildings.push(b);
            byIndex.set(b.index, b);
            existing.set(occupancyKey(b, byIndex, gridSize), b);
            this.path.push(b);
            this.added++;
            if (b.localOffset[0].x < 0 || b.localOffset[0].x >= area.size.x)
                area.size.x = Math.floor(b.localOffset[0].x) + 1;
        }
        if (this.path.length === 0) return;

        // 路径内部连接：仅通过 outputObjIdx 串联（与游戏一致，inputObjIdx 恒为 -1）。
        // 跨带的相邻格落在不同区域：outputObjIdx 按全局 index 引用，不要求同区域。
        for (let i = 0; i < this.path.length - 1; i++) {
            const cur = this.path[i];
            cur.outputObjIdx = this.path[i + 1].index;
            cur.outputToSlot = 1;
        }
        // 末格终结：与游戏一致 outputObjIdx=-1、outputToSlot=0
        // （复用格必无下游，见上面的截断规则）
        const last = this.path[this.path.length - 1];
        const lastIsEndPort =
            this.endPort !== null &&
            this.belts.length > 0 &&
            last === this.belts[this.belts.length - 1];
        if (lastIsEndPort) {
            // 送入建筑口：连接字段由 buildBeltLine 写好，这里保留（不能清成 -1）
            last.outputObjIdx = this.endPort!.building.index;
            last.outputToSlot = this.endPort!.slot;
            last.outputFromSlot = 0;
            last.outputOffset = 0;
            this.connectedEnd = true;
        } else if (this.canMerge(last, byIndex, turnOf(last.areaIndex))) {
            // 汇入既有传送带节点（起点/中间格）：只写末格的输出，
            // 目标自己的上下游连接完全不动 —— 目标因此可以有多个上游。
            last.outputObjIdx = this.mergeTarget!.index;
            last.outputToSlot = 1;
            last.outputFromSlot = 0;
            last.outputOffset = 0;
            this.mergedFlag = true;
        } else {
            last.outputObjIdx = -1;
            last.outputToSlot = 0;
        }
        // 起点绑定建筑口：buildBeltLine 已写好 inputObjIdx/inputFromSlot
        const firstIsStartPort =
            this.startPort !== null &&
            this.path[0] === this.belts[0] &&
            this.belts[0].inputObjIdx >= 0;
        if (firstIsStartPort) this.connectedStart = true;
        if (this.connectedStart || this.connectedEnd)
            this.syncStationPorts(data);

        // 复用格：yaw 按**实际**上下游重算（多次拖拽拼接时进入方向来自上一次拖拽）
        for (const r of this.reused) {
            const cell = r.belt;
            const succ =
                cell.outputObjIdx >= 0
                    ? byIndex.get(cell.outputObjIdx) ?? null
                    : null;
            const pred =
                cell.index >= 0
                    ? data.buildings.find(
                          (b) =>
                              b !== cell &&
                              isBelt(b) &&
                              b.outputObjIdx === cell.index
                      ) ?? null
                    : null;
            const yaw = cellYaw(
                pred?.localOffset[0] ?? null,
                succ?.localOffset[0] ?? null,
                cell.localOffset[0],
                cell.yaw[0],
                // 复用格可能落在另一条带（跨带续建）——按它自己区域的格宽算
                turnOf(cell.areaIndex)
            );
            cell.yaw = [yaw, yaw];
        }
    }

    /**
     * 末格能否汇入目标（见构造参数 {@link mergeTarget}）：
     * - 目标仍在蓝图里、是传送带；
     * - 目标不是末格自己，也不在本条路径里（否则会成环）；
     * - 与末格**相邻**：同区域按局部格短弧距离（旧行为）；
     *   跨区域（跨纬度带）没有共同局部系，按绝对位置判物理相邻。
     * 高度不限：高差由相邻格的 z 差表达（坡度），与普通带-带连接一致。
     */
    private canMerge(
        last: BlueprintBuilding,
        byIndex: ReadonlyMap<number, BlueprintBuilding>,
        lastTurn: number
    ): boolean {
        const t = this.mergeTarget;
        if (t === null || t === last) return false;
        if (!isBelt(t)) return false;
        if (byIndex.get(t.index) !== t) return false; // 目标已被删除/替换
        if (this.path.some((b) => b === t)) return false; // 目标在本条路径上 → 环路
        if (t.areaIndex === last.areaIndex) {
            return (
                Math.hypot(
                    shortArcDelta(
                        last.localOffset[0].x,
                        t.localOffset[0].x,
                        lastTurn
                    ),
                    last.localOffset[0].y - t.localOffset[0].y
                ) < 1.5
            );
        }
        // 跨区域汇入：末格与目标分别落在相邻两条带的区域里（跨带汇入的常规形态）
        return adjacentAcrossAreas(
            last,
            this.areas.origins?.[last.areaIndex],
            t,
            this.areas.origins?.[t.areaIndex]
        );
    }

    /**
     * 传送带接到物流站口时，站自己的口配置要同步方向：
     * 出塔（带从站取出）= `dir 1`，入塔（带送入站）= `dir 2`；撤销时逐口还原。
     * 只有参数里带 `slots` 的建筑（物流站）需要，其余建筑不写反向引用。
     */
    private syncStationPorts(data: BlueprintData): void {
        const bindings: {
            building: BlueprintBuilding;
            slot: number;
            dir: number;
            end: "start" | "end";
        }[] = [];
        if (this.connectedStart && this.startPort)
            bindings.push({
                building: this.startPort.building,
                slot: this.startPort.slot,
                dir: IODir.Output,
                end: "start",
            });
        if (this.connectedEnd && this.endPort)
            bindings.push({
                building: this.endPort.building,
                slot: this.endPort.slot,
                dir: IODir.Input,
                end: "end",
            });
        const live = new Set(data.buildings);
        const assignedBelts = new Set<BlueprintBuilding>();
        for (const b of bindings) {
            if (!live.has(b.building)) continue;
            const params = b.building.parameters as {
                slots?: StationParameters["slots"];
                storage?: StationParameters["storage"];
            } | null;
            const slot = params?.slots?.[b.slot];
            if (!slot) continue;
            this.portDirChanges.push({
                building: b.building,
                slot: b.slot,
                prev: slot.dir,
            });
            slot.dir = b.dir;

            // 新带接上带存储/物品栏配置的口时，同步带图标（无货则清空参数）。
            // 同一根带同时连接两个口时以起点（出塔口）的货物为准。
            const belt =
                b.end === "start"
                    ? this.path[0]
                    : this.path[this.path.length - 1];
            if (!belt || assignedBelts.has(belt)) continue;
            const itemId = stationPortItemId(
                params?.storage ?? [],
                slot.storageIdx ?? 0,
                isInterstellarStation(b.building.itemId)
            );
            this.beltParamChanges.push({ belt, prev: belt.parameters });
            belt.parameters =
                itemId > 0
                    ? { iconId: itemIconId(itemId), count: 0 }
                    : null;
            assignedBelts.add(belt);
        }
    }

    undo(data: BlueprintData): void {
        for (const c of this.portDirChanges) {
            const params = c.building.parameters as {
                slots?: { dir: number }[];
            } | null;
            const slot = params?.slots?.[c.slot];
            if (slot) slot.dir = c.prev;
        }
        this.portDirChanges = [];
        for (const c of this.beltParamChanges) {
            c.belt.parameters = c.prev;
        }
        this.beltParamChanges = [];
        this.mergedFlag = false;
        for (let i = 0; i < this.added; i++) data.buildings.pop();
        for (const r of this.reused) {
            r.belt.yaw = [r.yaw[0], r.yaw[1]];
            r.belt.outputObjIdx = r.outputObjIdx;
            r.belt.outputToSlot = r.outputToSlot;
            r.belt.outputFromSlot = r.outputFromSlot;
            r.belt.outputOffset = r.outputOffset;
        }
        // 跨带路径可能扩宽了多个区域，逐个还原
        for (const c of this.sizeChanges) {
            const area = data.areas[c.areaIndex];
            if (area !== undefined) area.size.x = c.prevSizeX;
        }
        this.sizeChanges = [];
    }

    merge() {
        return false;
    }
}

/**
 * 从中间节点"插入"一条传送带线路（阶段 5）。
 *
 * 原线路：`P → B → C`（B 是被点选的中间格，P 上游 / C 下游都不只有一个）
 * 插入后：`P → B → N2 → … → Nk → C`（绕行）或 `P → B → N2 → … → Nk`（C 被断开）
 *
 * - `belts[0]` 必须就是 B 那一格（调用方从 B 格铺到光标端，首格即目标格）；
 *   命令**复用 B**（不重复入库），只新增 N2..Nk；
 * - `do` 改写 B 的输出（B → N2），原下游 C 在 Nk 与它相邻时接回
 *   （Nk → C，可形成绕行线路），否则断开（C 成为一条新线路的链头，编辑器提示）；
 * - B 的上游 P 完全不动 —— 全线始终唯一上游、唯一下游，不产生分叉/合流；
 * - B 与 C 的 yaw 按**实际**上下游平分角重算（B 的离开方向、C 的进入方向变了）；
 * - 撤销：弹出新增格、恢复 B 的输出字段与双方 yaw；重做重新接线。
 *
 * 约束（`do` 内校验，抛错由编辑器转成提示，不产生部分插入）：
 * - B 必须仍带下游，且下游是传送带（B 已把货送入建筑口时插入会切断供料）；
 * - 新增格必须无占用。
 */
export class InsertBeltLineCommand implements Command {
    private added = 0;
    /** 被扩宽区域的原始宽度（跨带路径会写到多个区域，逐个还原） */
    private sizeChanges: { areaIndex: number; prevSizeX: number }[] = [];
    /** 原下游（可能被接回或断开）；null = 目标格输出指向建筑（已拒绝，不会走到） */
    private oldDown: BlueprintBuilding | null = null;
    private reconnected = false;
    /** 新线路末端接物流站口时的方向改动（撤销时逐口还原） */
    private portDirChanges: {
        building: BlueprintBuilding;
        slot: number;
        prev: number;
    }[] = [];
    private targetPrev = {
        yaw: [0, 0] as [number, number],
        outputObjIdx: -1,
        outputToSlot: 0,
        outputFromSlot: 0,
        outputOffset: 0,
    };
    private downPrevYaw: [number, number] = [0, 0];

    constructor(
        /** 新线路（含首格 = 目标格本身；只有它被复用，其余全部新增） */
        private readonly belts: BlueprintBuilding[],
        /** 被点选的中间格 */
        private readonly target: BlueprintBuilding,
        /** 首格（目标格）所属区域；跨带的新增格由 `areas` 逐节点指派 */
        private readonly areaIndex: number,
        private readonly gridSize = ROOT_GRID_SIZE,
        /** 跨带参数：逐节点区域指派 + 各区域画布原点（缺省整条同区域，兼容旧调用） */
        private readonly areas: BeltLineAreas = {}
    ) {}

    do(data: BlueprintData): void {
        this.added = 0;
        this.oldDown = null;
        this.reconnected = false;
        this.portDirChanges = [];
        this.sizeChanges = [];
        if (this.belts.length < 2) return; // 只有目标格自己 → 没有新线路
        // 逐节点区域：新线路越出目标带的部分由编辑器按带拆组后指派
        const areaOf = (i: number): number =>
            this.areas.areaAssignments?.[i] ?? this.areaIndex;
        const turnOf = (areaIndex: number): number => {
            if (areaIndex === this.areaIndex) return this.gridSize;
            const area = data.areas[areaIndex];
            return area !== undefined
                ? areaGridSize(area.areaSegments)
                : this.gridSize;
        };
        // 首格（目标格）所在区域必须存在：旧版在 do 开头就校验，这里保持同等约束
        if (data.areas[this.areaIndex] === undefined)
            throw new Error("Placement area not found on canvas");

        const byIndex = new Map<number, BlueprintBuilding>();
        for (const b of data.buildings) byIndex.set(b.index, b);
        // 首格必须就是目标格（同一格 + 同一高度层）
        const head = this.belts[0];
        if (
            wrapX(Math.round(head.localOffset[0].x), this.gridSize) !==
                wrapX(Math.round(this.target.localOffset[0].x), this.gridSize) ||
            Math.round(head.localOffset[0].y) !==
                Math.round(this.target.localOffset[0].y) ||
            zLayer(head.localOffset[0].z) !==
                zLayer(this.target.localOffset[0].z)
        )
            throw new Error("插入起点与目标格不一致");
        // 目标必须仍带下游，且下游是传送带（送入建筑口的带不允许插入）
        const down =
            this.target.outputObjIdx >= 0
                ? byIndex.get(this.target.outputObjIdx)
                : undefined;
        if (down === undefined || !isBelt(down))
            throw new Error("目标传送带已接入建筑口，无法在此插入");
        this.oldDown = down;

        // 占用检查：新增格必须空闲（先查后写，保证不产生部分插入）
        const existing = new Map<string, BlueprintBuilding>();
        for (const b of data.buildings) {
            if (isBelt(b))
                existing.set(occupancyKey(b, byIndex, turnOf(b.areaIndex)), b);
        }
        for (let i = 1; i < this.belts.length; i++) {
            const b = this.belts[i];
            const checkArea = data.areas[areaOf(i)];
            if (checkArea === undefined)
                throw new Error("Placement area not found on canvas");
            if (
                existing.has(occupancyKey(b, byIndex, turnOf(areaOf(i))))
            )
                throw new Error("插入位置已有传送带");
            if (
                b.localOffset[0].y < 0 ||
                b.localOffset[0].y >= checkArea.size.y
            )
                throw new Error("Placement outside the latitude band");
        }

        // 记录撤销要恢复的字段
        this.targetPrev = {
            yaw: [this.target.yaw[0], this.target.yaw[1]],
            outputObjIdx: this.target.outputObjIdx,
            outputToSlot: this.target.outputToSlot,
            outputFromSlot: this.target.outputFromSlot,
            outputOffset: this.target.outputOffset,
        };
        this.downPrevYaw = [down.yaw[0], down.yaw[1]];

        // 入库（首格 = 目标格本身，复用不新增）
        for (let i = 1; i < this.belts.length; i++) {
            const b = this.belts[i];
            const areaIndex = areaOf(i);
            b.areaIndex = areaIndex;
            const owner = data.areas[areaIndex];
            if (owner === undefined)
                throw new Error("Placement area not found on canvas");
            if (!this.sizeChanges.some((c) => c.areaIndex === areaIndex))
                this.sizeChanges.push({ areaIndex, prevSizeX: owner.size.x });
            b.index = data.buildings.length;
            data.buildings.push(b);
            byIndex.set(b.index, b);
            existing.set(occupancyKey(b, byIndex, turnOf(areaIndex)), b);
            this.added++;
            if (b.localOffset[0].x < 0 || b.localOffset[0].x >= owner.size.x)
                owner.size.x = Math.floor(b.localOffset[0].x) + 1;
        }
        // 线路串联：首格就是目标格本身（复用，不新增）→ 直接改写它的输出；
        // 其余新格依次串到下一格
        this.target.outputObjIdx = this.belts[1].index;
        this.target.outputToSlot = 1;
        for (let i = 1; i < this.belts.length - 1; i++) {
            this.belts[i].outputObjIdx = this.belts[i + 1].index;
            this.belts[i].outputToSlot = 1;
        }
        // 末端：已绑定建筑口（光标停在口上）→ 保留绑定并同步站口方向；
        // 否则与原下游相邻 → 接回（绕行）；再否则断开（新线路末格终结）。
        // 相邻判定：同区域按局部格距离（旧行为）；跨区域（跨纬度带）按绝对位置。
        const last = this.belts[this.belts.length - 1];
        const lastTarget =
            last.outputObjIdx >= 0 ? byIndex.get(last.outputObjIdx) : undefined;
        const lastIsPortEnd = lastTarget !== undefined && !isBelt(lastTarget);
        this.reconnected =
            !lastIsPortEnd &&
            (last.areaIndex === down.areaIndex
                ? Math.hypot(
                      last.localOffset[0].x - down.localOffset[0].x,
                      last.localOffset[0].y - down.localOffset[0].y
                  ) < 1.5
                : adjacentAcrossAreas(
                      last,
                      this.areas.origins?.[last.areaIndex],
                      down,
                      this.areas.origins?.[down.areaIndex]
                  ));
        if (this.reconnected) {
            last.outputObjIdx = down.index;
            last.outputToSlot = 1;
        } else if (!lastIsPortEnd) {
            last.outputObjIdx = -1;
            last.outputToSlot = 0;
        } else {
            // 末端接物流站口：站自己的口配置要同步方向（入塔 = dir 2）
            const params = lastTarget!.parameters as {
                slots?: { dir: number }[];
            } | null;
            const slot = params?.slots?.[last.outputToSlot];
            if (slot) {
                this.portDirChanges.push({
                    building: lastTarget!,
                    slot: last.outputToSlot,
                    prev: slot.dir,
                });
                slot.dir = IODir.Input;
            }
        }

        // yaw 按实际上下游重算（B 的离开方向、C 的进入方向都变了）
        const predOf = (x: BlueprintBuilding) =>
            data.buildings.find(
                (b) => b !== x && isBelt(b) && b.outputObjIdx === x.index
            ) ?? null;
        const succOf = (x: BlueprintBuilding) =>
            x.outputObjIdx >= 0 ? byIndex.get(x.outputObjIdx) ?? null : null;
        const targetYaw = cellYaw(
            predOf(this.target)?.localOffset[0] ?? null,
            succOf(this.target)?.localOffset[0] ?? null,
            this.target.localOffset[0],
            this.target.yaw[0],
            this.gridSize
        );
        this.target.yaw = [targetYaw, targetYaw];
        if (this.reconnected) {
            // 接回时原下游的进入方向变了：last 换到下游自己的格坐标系再算平分角
            // （跨区域时两条带的局部格不能直接比，按绝对位置换算）
            const lastOrigin = this.areas.origins?.[last.areaIndex];
            const downOrigin = this.areas.origins?.[down.areaIndex];
            const lastInDownFrame =
                last.areaIndex === down.areaIndex || lastOrigin === undefined
                    ? last.localOffset[0]
                    : downOrigin !== undefined
                    ? absToLocal(
                          downOrigin,
                          localToAbs(lastOrigin, last.localOffset[0])
                      )
                    : last.localOffset[0];
            const downYaw = cellYaw(
                lastInDownFrame,
                succOf(down)?.localOffset[0] ?? null,
                down.localOffset[0],
                down.yaw[0],
                // 下游格可能已在另一条带（此前跨带铺出来的链路）——按它自己区域的格宽算
                turnOf(down.areaIndex)
            );
            down.yaw = [downYaw, downYaw];
        }
    }

    undo(data: BlueprintData): void {
        for (let i = 0; i < this.added; i++) data.buildings.pop();
        this.added = 0;
        for (const c of this.portDirChanges) {
            const params = c.building.parameters as {
                slots?: { dir: number }[];
            } | null;
            const slot = params?.slots?.[c.slot];
            if (slot) slot.dir = c.prev;
        }
        this.portDirChanges = [];
        this.target.yaw = [this.targetPrev.yaw[0], this.targetPrev.yaw[1]];
        this.target.outputObjIdx = this.targetPrev.outputObjIdx;
        this.target.outputToSlot = this.targetPrev.outputToSlot;
        this.target.outputFromSlot = this.targetPrev.outputFromSlot;
        this.target.outputOffset = this.targetPrev.outputOffset;
        if (this.reconnected && this.oldDown !== null)
            this.oldDown.yaw = [this.downPrevYaw[0], this.downPrevYaw[1]];
        // 跨带路径可能扩宽了多个区域，逐个还原
        for (const c of this.sizeChanges) {
            const area = data.areas[c.areaIndex];
            if (area !== undefined) area.size.x = c.prevSizeX;
        }
        this.sizeChanges = [];
    }

    merge() {
        return false;
    }
}
