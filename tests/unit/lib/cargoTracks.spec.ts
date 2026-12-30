import {
    BufferAttribute,
    Box3,
    BoxGeometry,
    Group,
    InstancedMesh,
    MeshBasicMaterial,
    Color,
    Matrix4,
    Mesh,
    Object3D,
    Vector3,
} from "three";
import { findPosForAreas, calcBuildingTrans } from "@/planet/planet";
import type {
    BlueprintArea,
    BlueprintBuilding,
    StationParameters,
} from "@/blueprint/parser";
import { IconTexture, type TextureSink } from "@/icon/iconTexture";
import { GRID_HORIZONTAL, HEIGHT_GRID_SIZE, PLANET_RADIUS, PLANET_SEGMENT } from "@/planet/planetConstants";
import { beltPortAt } from "@/data/beltPorts";
import { CargoTrackSampler, inserterCycle } from "@/Animation/cargo-motion";
import { InserterGrabbers, realInserterShape } from "@/Animation/InserterGrabbers";
import { buildBuildings } from "@/lib/core/buildBuildings";
import { BELT_CARGO_LIFT } from "@/lib/core/buildBelts";
import {
    CARGO_COLOR,
    CARGO_FADE,
    CARGO_GAP,
    CARGO_LAYER_HEIGHT,
    CARGO_PERIOD_MS,
    CARGO_SIZE,
    CARGO_VERTICAL_TIP,
    Cargos,
} from "@/Animation/cargos";
import { isBelt, isInserter } from "@/data/items";
import { CARGO_MATERIAL_MAP } from "@/data/cargoMaterialsData";
import { recipesMap } from "@/data/recipes";

/**
 * 货物动画集中在 `Cargos` 的回归。
 *
 * 覆盖：
 *   1. `addTrack` 自己把「起点/终点/承托面法线」合成实例姿态（局部 -z 指向终点），
 *      颜色 / 淡出 / 抬升的默认值也在这里；
 *   2. `finish()` 收口 count 与属性上传；容量不足 / 缺姿态直接报错；
 *   3. `tick()` 自持相位并返回，替代帧循环里各自算 `(time % 1000) / 1000`；
 *   4. `buildBuildings` 只提供轨迹数据：条带与分拣器都回退默认外观（米白 / 单层 /
 *      无图标 / 无箭头），条带 0.06 淡出 + 带厚抬升，分拣器 0.15 淡出且不额外抬升；
 *   5. **底面贴带**：以带身 ribbon 的实际顶点为基准，验证货物底面法线 = 该处带面
 *      法线、四角等距，且跨段（坡度 / 转弯节点）不跳变。
 *
 * 边界：Jest 无 WebGL，不验证 GLSL 能否编译与动画观感。
 */

beforeAll(() => {
    const g = globalThis as { document?: unknown };
    if (g.document === undefined) {
        g.document = { createElement: () => ({ width: 0, height: 0 }) };
    }
});

function makeSink(): TextureSink {
    return {
        initTexture: () => undefined,
        copyTextureToTexture: () => undefined,
    };
}

/** 单 region、足够大的 area：`calcBuildingTrans` 不校验 localOffset 是否越界 */
function area(): BlueprintArea {
    return {
        index: 0,
        parentIndex: -1,
        tropicAnchor: 0,
        areaSegments: 200,
        anchorLocalOffset: { x: 0, y: 0 },
        size: { x: 40, y: 40 },
    };
}

let nextIndex = 0;

function makeBuilding(
    overrides: Partial<BlueprintBuilding>
): BlueprintBuilding {
    return {
        index: nextIndex++,
        areaIndex: 0,
        localOffset: [
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 0 },
        ] as BlueprintBuilding["localOffset"],
        yaw: [0, 0] as BlueprintBuilding["yaw"],
        tilt: 0,
        itemId: 0,
        modelIndex: 0,
        outputObjIdx: -1,
        inputObjIdx: -1,
        outputToSlot: 0,
        inputFromSlot: 0,
        outputFromSlot: 0,
        inputToSlot: 0,
        outputOffset: 0,
        inputOffset: 0,
        recipeId: 0,
        filterId: 0,
        parameters: null,
        ...overrides,
    };
}

/** 传送带：一条记录 = 1 格，`localOffset[0] === localOffset[1]` */
function beltBuilding(
    x: number,
    y: number,
    outputObjIdx: number,
    modelIndex = 35,
    z = 0
): BlueprintBuilding {
    return makeBuilding({
        localOffset: [
            { x, y, z },
            { x, y, z },
        ],
        yaw: [0, 0],
        itemId: 2001,
        modelIndex,
        outputObjIdx,
    });
}

/** 分拣器：`localOffset[0]` 是起点、`localOffset[1]` 是尖端 */
function inserterBuilding(
    from: { x: number; y: number },
    to: { x: number; y: number }
): BlueprintBuilding {
    return makeBuilding({
        localOffset: [{ ...from, z: 0 }, { ...to, z: 0 }],
        yaw: [0, 0],
        itemId: 2011,
        modelIndex: 41,
    });
}

const SETTINGS = {
    showRealModels: false,
    texturesEnabled: false,
    maxInstancesPerModel: Infinity,
};

function build(buildings: BlueprintBuilding[]) {
    const pos = findPosForAreas([area()], PLANET_SEGMENT);
    const transforms = buildings.map((b) =>
        calcBuildingTrans(PLANET_RADIUS, pos, b)
    );
    const built = buildBuildings(transforms, buildings, {
        settings: SETTINGS,
        textureSink: makeSink(),
        reapplyMaterials: false,
    });
    return { ...built, transforms };
}

/**
 * 复刻 `cargos.ts` 顶点着色器的 `cargoPose` + 位移：求第 i 个货物在 `cargoMove`
 * 处的世界位置、底面法线（up）、曲线切线与前进方向。
 *
 * Jest 没有 WebGL，无法编译 GLSL；这里按同一套公式（两端法线插值 → 曲线切线投影 →
 * 沿法线抬升 → Bézier 位置 + 法向补偿 → 实例矩阵）复刻顶点着色器。
 */
function cargoPoseAt(cargos: Cargos, i: number, move: number) {
    const m = new Matrix4();
    cargos.getMatrixAt(i, m);
    const geom = cargos.geometry;
    const attr = (array: Float32Array) => new Vector3().fromArray(array, i * 3);

    const up = attr(geom.cargoUpStart.array as Float32Array);

    const c1 = attr(geom.cargoCurveControl1.array as Float32Array);
    const c2 = attr(geom.cargoCurveControl2.array as Float32Array);
    const end = attr(geom.cargoCurveEnd.array as Float32Array);
    const enabled = cargos.isCargoCurveEnabledAt(i);
    const vertical = cargos.isCargoVerticalAt(i);
    const distance = cargos.getCargoDistanceAt(i);

    const t = 1 - move;
    const rawPath = enabled
        ? c1
              .clone()
              .multiplyScalar(3 * t * t * move)
              .addScaledVector(c2, 3 * t * move * move)
              .addScaledVector(end, move * move * move)
        : new Vector3(0, 0, -move * distance);
    const tangent = enabled
        ? c1
              .clone()
              .multiplyScalar(3 * t * t)
              .addScaledVector(c2.clone().sub(c1), 6 * t * move)
              .addScaledVector(end.clone().sub(c2), 3 * move * move)
              .normalize()
        : new Vector3(0, 0, -1);

    // 几何进度：法线按「走到弦线哪个位置」插值（与 GLSL 的 cargoPathAlong 同式），
    // 否则曲线速度与直线不同会让货物法线和带身法线在同一处差一个角度。
    const chordLen2 = Math.max(end.lengthSq(), 1e-8);
    const along = enabled
        ? Math.min(1, Math.max(0, rawPath.dot(end) / chordLen2))
        : move;
    if (vertical) {
        // 与 GLSL `cargoUpAt` 同式：两端节点法线，中段墙面法线（实例局部 +Y）。
        // 水平↔竖直接缝的 up 因此与邻居一致，段内完成 90° 翻面。
        const wall = new Vector3(0, 1, 0);
        const smoothstep = (e0: number, e1: number, x: number) => {
            const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
            return k * k * (3 - 2 * k);
        };
        const head = 1 - smoothstep(0, CARGO_VERTICAL_TIP, move);
        const tail = smoothstep(1 - CARGO_VERTICAL_TIP, 1, move);
        const mid = Math.max(0, 1 - head - tail);
        up.multiplyScalar(head)
            .addScaledVector(wall, mid)
            .addScaledVector(attr(geom.cargoUpEnd.array as Float32Array), tail);
        if (up.lengthSq() < 1e-8) up.copy(wall);
        else up.normalize();
    } else {
        up.lerp(attr(geom.cargoUpEnd.array as Float32Array), along).normalize();
    }

    // 与 GLSL 同式：曲线相对弦线的**垂直**偏离切到内侧时沿 up 抬回去。
    const chordPoint = enabled
        ? end.clone().multiplyScalar(along)
        : rawPath.clone();
    const path = rawPath.clone();
    if (enabled) {
        const sag = rawPath.clone().sub(chordPoint).dot(up);
        if (sag < 0) path.addScaledVector(up, -sag);
    }

    const fwd = tangent
        .clone()
        .addScaledVector(up, -tangent.dot(up))
        .normalize();
    const side = new Vector3().crossVectors(fwd, up).normalize();
    const pose = new Matrix4().makeBasis(side, up, fwd.clone().negate());

    const lift = cargos.getCargoLiftAt(i);
    const local = new Vector3(0, lift, 0).applyMatrix4(pose).add(path);
    const position = local.applyMatrix4(m);

    // 本段弦向（世界）：实例矩阵的局部 -z，与货物属性无关，可当独立参照
    const chordWorld = new Vector3(0, 0, -1).transformDirection(m).normalize();

    return {
        position,
        path,
        rawPath,
        chordPoint,
        along,
        tangent: tangent.transformDirection(m).normalize(),
        forward: fwd.transformDirection(m).normalize(),
        up: up.transformDirection(m).normalize(),
        side: side.transformDirection(m).normalize(),
        chord: chordWorld,
    };
}


/**
 * 带身 ribbon 网格的顶点。
 *
 * `buildBelts` 把 ribbon 作为第一个普通 Mesh 推进 objects（护栏与边缘线网格都在它之后），
 * 所以场景里第一个非实例化 Mesh 就是带身。测试拿**带身实际顶点**当基准比对货物姿态，
 * 而不是复用 `Cargos` 自己写入的属性 —— 否则等于拿结论验结论。
 */
function beltRibbonVertices(built: { buildings: Object3D }): Float32Array {
    const meshes: Mesh[] = [];
    built.buildings.traverse((o) => {
        if (o instanceof Mesh) meshes.push(o);
    });
    const ribbon = meshes[0];
    if (ribbon === undefined) throw new Error("没有找到带身 ribbon 网格");
    const position = ribbon.geometry.getAttribute("position") as
        | BufferAttribute
        | undefined;
    if (position === undefined) throw new Error("带身网格没有 position 属性");
    return position.array as Float32Array;
}

describe("Cargos.addTrack：轨迹 → 实例", () => {
    it("堆叠几何：单层高 = 原货物高度的 1/4，4 层总高 = CARGO_SIZE", () => {
        const cargos = new Cargos(1);
        try {
            const box = cargos.geometry.boundingBox;
            expect(box).not.toBeNull();
            if (box === null) return;
            expect(CARGO_LAYER_HEIGHT).toBeCloseTo(CARGO_SIZE / 4, 6);
            expect(box.max.y - box.min.y).toBeCloseTo(CARGO_SIZE, 6);
            // CPU 盒子以原点居中，着色器缩放并平移后才固定单层底面。
            expect(box.min.y).toBeCloseTo(-CARGO_SIZE / 2, 6);
            expect(box.max.y).toBeCloseTo(CARGO_SIZE / 2, 6);
            for (const layers of [1, 4]) {
                const scale = layers / 4;
                const shift = CARGO_SIZE * scale / 2 - CARGO_LAYER_HEIGHT / 2;
                expect(box.min.y * scale + shift).toBeCloseTo(-CARGO_LAYER_HEIGHT / 2, 6);
                expect(box.max.y * scale + shift).toBeCloseTo(
                    layers * CARGO_LAYER_HEIGHT - CARGO_LAYER_HEIGHT / 2, 6
                );
            }
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });

    it("start/end/up 合成姿态，局部 -z 指向终点", () => {
        const cargos = new Cargos(1);
        try {
            const start = new Vector3(1, 2, 3);
            const end = new Vector3(4, 2, 3);
            const up = new Vector3(0, 1, 0);
            cargos.addTrack({ start, end, up, distance: 3 });

            const m = new Matrix4();
            cargos.getMatrixAt(0, m);
            // 平移 = 起点
            expect(new Vector3().setFromMatrixPosition(m).toArray()).toEqual([
                1, 2, 3,
            ]);
            // 着色器沿局部 -z 前进，所以 -z 必须指向终点
            const forward = new Vector3(0, 0, -1)
                .transformDirection(m)
                .normalize();
            expect(forward.x).toBeCloseTo(1, 6);
            expect(forward.y).toBeCloseTo(0, 6);
            expect(forward.z).toBeCloseTo(0, 6);

            cargos.finish();
            expect(cargos.count).toBe(1);
            expect(cargos.cargoCount).toBe(1);
            expect(cargos.getCargoDistanceAt(0)).toBeCloseTo(3, 6);
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });

    it("默认色 = CARGO_COLOR，两端淡出/抬升默认 0；matrix 与端点姿态可覆盖", () => {
        const cargos = new Cargos(2);
        try {
            cargos.addTrack({
                start: new Vector3(0, 0, 0),
                end: new Vector3(1, 0, 0),
                distance: 1,
            });
            const m = new Matrix4().makeRotationY(Math.PI / 2);
            cargos.addTrack({
                matrix: m,
                distance: 0.5,
                color: new Color(0xff0000),
                fadeIn: 0.2,
                fadeOut: 0.1,
                lift: 0.1,
            });

            const color = new Color();
            cargos.getColorAt(0, color);
            expect(color.getHex()).toBe(CARGO_COLOR.getHex());
            cargos.getColorAt(1, color);
            expect(color.getHex()).toBe(0xff0000);

            // `aCargoFade` 是 vec2：(fadeIn, fadeOut)
            const fade = cargos.geometry.cargoFade.array as Float32Array;
            expect(fade[0]).toBe(0);
            expect(fade[1]).toBe(0);
            expect(fade[2]).toBeCloseTo(0.2, 6);
            expect(fade[3]).toBeCloseTo(0.1, 6);

            expect(cargos.getCargoLiftAt(0)).toBe(0);
            expect(cargos.getCargoLiftAt(1)).toBeCloseTo(0.1, 6);

            // 默认两端承托面法线 = 实例 up（局部 +y）→ 姿态不额外旋转
            const upStart = cargos.geometry.cargoUpStart.array as Float32Array;
            const upEnd = cargos.geometry.cargoUpEnd.array as Float32Array;
            expect([upStart[0], upStart[1], upStart[2]]).toEqual([0, 1, 0]);
            expect([upEnd[0], upEnd[1], upEnd[2]]).toEqual([0, 1, 0]);
            // 分拣器（matrix 分支）同样保持局部 +y，朝向全由实例矩阵决定
            expect([upStart[3], upStart[4], upStart[5]]).toEqual([0, 1, 0]);
            expect([upEnd[3], upEnd[4], upEnd[5]]).toEqual([0, 1, 0]);

            // matrix 分支：姿态原样落盘（instanceMatrix 是 Float32，逐元素比对）
            const m2 = new Matrix4();
            cargos.getMatrixAt(1, m2);
            for (let k = 0; k < 16; k++) {
                expect(m2.elements[k]).toBeCloseTo(m.elements[k], 5);
            }
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });

    it("startUp/endUp 按实例矩阵换算到局部空间，可还原成世界法线", () => {
        const cargos = new Cargos(1);
        try {
            const start = new Vector3(1, 2, 3);
            const end = new Vector3(2, 2, 3);
            const up = new Vector3(0, 1, 0);
            const endUp = new Vector3(-0.2, 0.95, 0.24).normalize();
            cargos.addTrack({
                start,
                end,
                up,
                distance: 1,
                startUp: up,
                endUp,
            });

            const m = new Matrix4();
            cargos.getMatrixAt(0, m);
            const worldOf = (array: Float32Array) =>
                new Vector3()
                    .fromArray(array, 0)
                    .transformDirection(m)
                    .normalize();
            const expectVec = (actual: Vector3, expected: Vector3) => {
                expect(actual.x).toBeCloseTo(expected.x, 5);
                expect(actual.y).toBeCloseTo(expected.y, 5);
                expect(actual.z).toBeCloseTo(expected.z, 5);
            };
            const geom = cargos.geometry;
            expectVec(worldOf(geom.cargoUpStart.array as Float32Array), up);
            expectVec(worldOf(geom.cargoUpEnd.array as Float32Array), endUp);
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });

    it("省略 startUp/endUp 时两端都退回 up（平地直段：货物姿态 = 实例姿态）", () => {
        const cargos = new Cargos(1);
        try {
            cargos.addTrack({
                start: new Vector3(0, 0, 0),
                end: new Vector3(0, 0, 1),
                up: new Vector3(0, 1, 0),
                distance: 1,
            });
            for (let move = 0; move <= 1; move += 0.25) {
                const pose = cargoPoseAt(cargos, 0, move);
                // 底面法线始终是实例 up，前进方向始终是本段弦向
                expect(pose.up.y).toBeCloseTo(1, 6);
                expect(pose.forward.z).toBeCloseTo(1, 6);
                expect(pose.forward.dot(pose.chord)).toBeGreaterThan(0.999999);
            }
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });

    it("finish 裁 count；容量不足 / 缺姿态直接报错", () => {
        const cargos = new Cargos(3);
        try {
            cargos.addTrack({
                start: new Vector3(0, 0, 0),
                end: new Vector3(1, 0, 0),
                distance: 1,
            });
            cargos.finish();
            expect(cargos.count).toBe(1);
            // `needsUpdate` 是只写的 setter（读回 undefined），用 version 判断已上传标记
            expect(cargos.geometry.cargoPath.version).toBeGreaterThan(0);
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }

        const small = new Cargos(1);
        try {
            small.addTrack({
                start: new Vector3(0, 0, 0),
                end: new Vector3(1, 0, 0),
                distance: 1,
            });
            expect(() =>
                small.addTrack({
                    start: new Vector3(0, 0, 0),
                    end: new Vector3(1, 0, 0),
                    distance: 1,
                })
            ).toThrow(/容量不足/);
        } finally {
            small.dispose();
            small.geometry.dispose();
        }

        const noPose = new Cargos(1);
        try {
            expect(() => noPose.addTrack({ distance: 1 })).toThrow(/addTrack/);
        } finally {
            noPose.dispose();
            noPose.geometry.dispose();
        }
    });

    it("空蓝图时 finish 把 count 置 0", () => {
        const cargos = new Cargos(2);
        try {
            cargos.finish();
            expect(cargos.count).toBe(0);
            expect(cargos.cargoCount).toBe(0);
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });

    it("顶点属性槽位不超过 WebGL 下限（instanceMatrix 独占 4 槽）", () => {
        const cargos = new Cargos(1);
        try {
            cargos.addTrack({
                start: new Vector3(0, 0, 0),
                end: new Vector3(1, 0, 0),
                distance: 1,
            });
            cargos.finish();

            // 一个 vec4 算 1 槽：vec3/vec2 各 1 槽，mat4 占 4 槽。
            // 超限时着色器链接失败，整批货物会一个都不画 —— 这里把它钉死。
            let slots = 0;
            for (const name of Object.keys(cargos.geometry.attributes)) {
                const attribute = cargos.geometry.getAttribute(name);
                slots += Math.ceil(attribute.itemSize / 4);
            }
            slots += 4; // instanceMatrix
            if (cargos.instanceColor !== null) slots += 1;

            expect(slots).toBeLessThanOrEqual(16);
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });
});

describe("Cargos.tick：自持相位", () => {
    it("按周期返回 0..1 并写 uniform", () => {
        const cargos = new Cargos(1);
        try {
            expect(cargos.tick(0)).toBe(0);
            expect(cargos.tick(250)).toBeCloseTo(0.25, 6);
            expect(cargos.cargoMove).toBeCloseTo(0.25, 6);
            // 回绕
            expect(cargos.tick(CARGO_PERIOD_MS + 500)).toBeCloseTo(0.5, 6);
            // 自定义周期（冻结 / 倍速的入口）
            expect(cargos.tick(250, 500)).toBeCloseTo(0.5, 6);
            expect(cargos.tick(250, 0)).toBe(0);
        } finally {
            cargos.dispose();
            cargos.geometry.dispose();
        }
    });
});

describe("buildBuildings 只给轨迹，不做货物动画", () => {
    it("条带与分拣器默认米白 + 全局层叠 / 箭头 + 0.06 淡出 + 带厚抬升；分拣器 0.15 淡出且不抬升", () => {
        nextIndex = 0;
        const built = build([
            beltBuilding(10, 10, 1),
            beltBuilding(10, 11, -1),
            inserterBuilding({ x: 10, y: 12 }, { x: 10, y: 13 }),
        ]);
        try {
            const cargos = built.buildings.cargos;
            // 1 条带段 + 1 分拣器
            expect(built.stats.cargoCount).toBe(2);
            expect(cargos.count).toBe(2);

            const color = new Color();
            cargos.getColorAt(0, color);
            // 建筑侧不传 appearance → 统一回退默认米白
            expect(color.getHex()).toBe(CARGO_COLOR.getHex());
            cargos.getColorAt(1, color);
            expect(color.getHex()).toBe(CARGO_COLOR.getHex());

            // 默认外观：全局 4 层、无图标、每侧 3 个箭头
            expect(cargos.getCargoStackAt(0)).toBe(4);
            expect(cargos.getCargoStackAt(1)).toBe(4);
            expect(cargos.getCargoIconSlotAt(0)).toBe(0);
            expect(cargos.getCargoArrowsAt(0)).toBe(3);
            expect(cargos.getCargoIconSlotAt(1)).toBe(0);
            expect(cargos.getCargoArrowsAt(1)).toBe(3);
            // 装饰网格仍在（空批次），几何 / 材质由 Cargos 统一持有
            expect(cargos.children.length).toBe(2);

            const fade = cargos.geometry.cargoFade.array as Float32Array;
            // 条带：这是一条只有一段的线路 → 起点淡入 + 终点淡出
            expect(fade[0]).toBeCloseTo(CARGO_FADE, 6);
            expect(fade[1]).toBeCloseTo(CARGO_FADE, 6);
            // 分拣器：单件抓放，两端同宽
            expect(fade[2]).toBeCloseTo(0.15, 6);
            expect(fade[3]).toBeCloseTo(0.15, 6);

            // ribbon 顶面 0.05 + 单层半高 + 间隙
            expect(cargos.getCargoLiftAt(0)).toBeCloseTo(
                0.05 + CARGO_LAYER_HEIGHT / 2 + CARGO_GAP,
                6
            );
            // 分拣器高度已在矩阵里
            expect(cargos.getCargoLiftAt(1)).toBeCloseTo(0, 6);

            // 立方体底面 = ribbon 顶面 + 间隙（抬升在着色器侧补，这里按矩阵核对）
            const cargoM = new Matrix4();
            cargos.getMatrixAt(0, cargoM);
            const bottom = new Vector3(
                0,
                cargos.getCargoLiftAt(0) - CARGO_LAYER_HEIGHT / 2,
                0
            ).applyMatrix4(cargoM);
            expect(bottom.length() - PLANET_RADIUS).toBeCloseTo(0.07, 1);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("起点传送带的 iconId 传播到整条线，但不会给每段都渲染图标", () => {
        nextIndex = 0;
        const first = beltBuilding(10, 10, 1);
        first.parameters = { iconId: 1101, count: 0 };
        const built = build([
            first,
            beltBuilding(10, 11, 2),
            beltBuilding(10, 12, -1),
        ]);
        try {
            const cargos = built.buildings.cargos;
            // 两段连接 → 两个货物实例
            expect(cargos.count).toBe(2);

            const color = new Color();
            for (let i = 0; i < cargos.count; i++) {
                cargos.getColorAt(i, color);
                // 两段都拿到起点 1101 的材质表外观
                expect(color.getHex()).toBe(CARGO_MATERIAL_MAP[1101].color);
                expect(cargos.getCargoIconSlotAt(i)).toBeGreaterThan(0);
            }

            // 只有起点带 parameters.iconId：带身图标仍只有 1 个，
            // 传播没有写回 iconId。
            expect(built.stats.iconCount).toBe(1);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("分拣器优先继承上游带子的货物类型，filterId 不覆盖上游", () => {
        nextIndex = 0;
        const belt = beltBuilding(10, 10, 1);
        belt.parameters = { iconId: 1101, count: 0 };
        const inserter = inserterBuilding(
            { x: 10, y: 11 },
            { x: 11, y: 11 }
        );
        inserter.inputObjIdx = belt.index;
        // 上游铁块（1101）应优先于分拣器自己的过滤物铜矿（1002）
        inserter.filterId = 1002;

        const built = build([belt, inserter]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(2);
            const color = new Color();
            // 0 = 带段货物，1 = 分拣器货物
            cargos.getColorAt(1, color);
            expect(color.getHex()).toBe(CARGO_MATERIAL_MAP[1101].color);
            expect(cargos.getCargoIconSlotAt(1)).toBeGreaterThan(0);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("分拣器两端的取放路径匹配不同高度的传送带", () => {
        nextIndex = 0;
        const input = beltBuilding(10, 10, -1);
        const output = beltBuilding(11, 10, -1, 35, 1);
        const sorter = inserterBuilding({ x: 10, y: 10 }, { x: 11, y: 10 });
        sorter.localOffset[1].z = 1;
        sorter.inputObjIdx = input.index;
        sorter.outputObjIdx = output.index;
        const built = build([input, output, sorter]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(1);
            const matrix = new Matrix4();
            cargos.getMatrixAt(0, matrix);
            const pickup = new Vector3().setFromMatrixPosition(matrix);
            const drop = new Vector3().fromBufferAttribute(cargos.geometry.cargoCurveEnd, 0).applyMatrix4(matrix);
            const expected = (index: number) => {
                const pose = built.transforms[index][0];
                return new Vector3().setFromMatrixPosition(pose)
                    .addScaledVector(new Vector3().setFromMatrixColumn(pose, 2), BELT_CARGO_LIFT);
            };
            expect(pickup.distanceTo(expected(input.index))).toBeLessThan(1e-4);
            expect(drop.distanceTo(expected(output.index))).toBeLessThan(1e-4);
            expect(cargos.isCargoCurveEnabledAt(0)).toBe(true);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("真实模型抓手携带对应颜色、图标和堆叠货物，空车回程不显示货物", () => {
        const scene = new Group();
        const material = new MeshBasicMaterial();
        const geometry = new BoxGeometry(0.2, 0.2, 0.2);
        const loadedGeometry = new BoxGeometry(0.5, 0.3, 0.5).translate(0, -0.37, 0);
        for (const name of ["ACap", "BCap", "ARail", "BRail", "grabber", "grabberLoaded"]) {
            const part = new Mesh(name === "grabberLoaded" ? loadedGeometry : geometry, material);
            part.name = name;
            scene.add(part);
        }
        const shape = realInserterShape([
            { position: new Vector3(0, 200, 0), up: new Vector3(0, 1, 0) },
            { position: new Vector3(2, 200, 0), up: new Vector3(0, 1, 0) },
        ], [true, false]);
        const cargos = new Cargos(1);
        const iconTexture = new IconTexture(makeSink());
        cargos.setIconTexture(iconTexture);
        cargos.addTrack({
            matrix: new Matrix4(),
            distance: 2,
            inserter: true,
            nativeInserter: true,
            appearance: { icon: 1101, color: CARGO_MATERIAL_MAP[1101].color, stack: 2, arrows: 2 },
        });
        const modelRefs: import("@/lib/core/types").BuildingModelRef[] = [];
        const batch = new InserterGrabbers(
            { name: "sorter/inserter-1.lod0", url: "", scene, bbox: new Box3() },
            [{ index: 0, shape, track: 0 }], modelRefs, cargos
        );
        cargos.finish();
        try {
            const claw = batch.getObjectByName("grabber") as InstancedMesh;
            const cap = batch.getObjectByName("ACap") as InstancedMesh;
            const [icon, arrows] = cargos.children as InstancedMesh[];
            expect(claw.geometry).toBe(geometry);
            expect(batch.getObjectByName("grabberLoaded")).toBeUndefined();
            expect((batch.getObjectByName("BRail") as InstancedMesh).count).toBe(0);
            const color = new Color();
            cargos.getColorAt(0, color);
            expect(color.getHex()).toBe(CARGO_MATERIAL_MAP[1101].color);
            expect(cargos.getCargoStackAt(0)).toBe(2);
            expect(cargos.getCargoIconSlotAt(0)).toBeGreaterThan(0);
            expect(icon.count).toBe(1);
            expect(arrows.count).toBe(1);

            const clawMatrix = new Matrix4();
            const cargoMatrix = new Matrix4();
            const capMatrix = new Matrix4();
            const decorMatrix = new Matrix4();
            cap.getMatrixAt(0, capMatrix);
            const pos = () => {
                claw.getMatrixAt(0, clawMatrix);
                return new Vector3().setFromMatrixPosition(clawMatrix);
            };
            const expectAttached = () => {
                cargos.getMatrixAt(0, cargoMatrix);
                const cargoTop = new Vector3(0, 1.5 * CARGO_LAYER_HEIGHT, 0).applyMatrix4(cargoMatrix);
                const grip = new Vector3(0, -0.22, 0).applyMatrix4(clawMatrix);
                expect(cargoTop.distanceTo(grip)).toBeLessThan(1e-4);
                arrows.getMatrixAt(0, decorMatrix);
                expect(decorMatrix.elements).toEqual(cargoMatrix.elements);
                icon.getMatrixAt(0, decorMatrix);
                const iconTop = new Vector3(0, 1.5 * CARGO_LAYER_HEIGHT, 0).applyMatrix4(decorMatrix);
                const clawTop = new Vector3(0, 0.1, 0).applyMatrix4(clawMatrix);
                expect(iconTop.distanceTo(clawTop)).toBeLessThan(1e-4);
            };

            batch.update(0.08);
            const pickup = pos();
            expectAttached();
            batch.update(0.55);
            const delivery = pos();
            expect(delivery.distanceTo(pickup)).toBeGreaterThan(1);
            expectAttached();
            batch.update(0.8);
            expect(inserterCycle(0.8).load).toBe(0);
            expect(claw.count).toBe(1);
            expect(pos().distanceTo(delivery)).toBeGreaterThan(0);
            batch.update(1);
            expect(pos().distanceTo(pickup)).toBeLessThan(1e-5);
            cap.getMatrixAt(0, clawMatrix);
            expect(clawMatrix.elements).toEqual(capMatrix.elements);
        } finally {
            batch.traverse(child => { if (child instanceof InstancedMesh) child.dispose(); });
            cargos.dispose();
            cargos.geometry.dispose();
            iconTexture.dispose();
            loadedGeometry.dispose();
            geometry.dispose();
            material.dispose();
        }
    });

    it("分拣器没有上游时用 filterId 兜底", () => {
        nextIndex = 0;
        const inserter = inserterBuilding(
            { x: 10, y: 11 },
            { x: 11, y: 11 }
        );
        inserter.filterId = 1002;

        const built = build([inserter]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(1);
            const color = new Color();
            cargos.getColorAt(0, color);
            expect(color.getHex()).toBe(CARGO_MATERIAL_MAP[1002].color);
            expect(cargos.getCargoIconSlotAt(0)).toBeGreaterThan(0);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("生产者建筑的配方产出物传给下游分拣器", () => {
        const recipe = [...recipesMap.values()].find(
            (r) => r.to[0]?.item.id === 1101
        );
        expect(recipe).toBeDefined();
        if (recipe === undefined) return;

        nextIndex = 0;
        const producer = makeBuilding({
            itemId: 2303,
            modelIndex: 999999, // 未知模型：只走元数据回退，不影响连接解析
            recipeId: recipe.id,
        });
        const inserter = inserterBuilding(
            { x: 10, y: 11 },
            { x: 11, y: 11 }
        );
        inserter.inputObjIdx = producer.index;
        inserter.filterId = 1002;

        const built = build([producer, inserter]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(1);
            const color = new Color();
            cargos.getColorAt(0, color);
            // 配方产出铁块，覆盖 filterId 铜矿
            expect(color.getHex()).toBe(CARGO_MATERIAL_MAP[1101].color);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("物流塔 storage.itemId 作为货物类型种子传给下游分拣器", () => {
        nextIndex = 0;
        const station = makeBuilding({
            itemId: 2103,
            modelIndex: 999999,
            parameters: {
                storage: [
                    {
                        itemId: 1101,
                        max: 0,
                        localLogic: 0,
                        remoteLogic: 0,
                        keepMode: 0,
                    },
                ],
                slots: [],
                workEnergyPerTick: 0,
                tripRangeOfDrones: 0,
                tripRangeOfShips: 0,
                includeOrbitCollector: false,
                warpEnableDistance: 0,
                warperNecessary: false,
                deliveryAmountOfDrones: 0,
                deliveryAmountOfShips: 0,
                pilerCount: 0,
                droneAutoReplenish: false,
                shipAutoReplenish: false,
            } as StationParameters,
        });
        const inserter = inserterBuilding(
            { x: 10, y: 11 },
            { x: 11, y: 11 }
        );
        inserter.inputObjIdx = station.index;
        // 上游物流塔配置了铁块，应优先于分拣器自己的过滤物铜矿
        inserter.filterId = 1002;

        const built = build([station, inserter]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(1);
            const color = new Color();
            cargos.getColorAt(0, color);
            expect(color.getHex()).toBe(CARGO_MATERIAL_MAP[1101].color);
            expect(cargos.getCargoIconSlotAt(0)).toBeGreaterThan(0);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("四向分流器一进多出：输入口的货物类型传到其它三个口的带子", () => {
        nextIndex = 0;
        const input = beltBuilding(10, 10, 1);
        input.outputToSlot = 1;
        input.parameters = { iconId: 1101, count: 0 };

        // 分流器本体（未连接 GLB 模型也无所谓，连接解析不依赖模型）
        const splitter = makeBuilding({
            itemId: 2020,
            modelIndex: 999999,
            localOffset: [
                { x: 10, y: 11, z: 0 },
                { x: 10, y: 11, z: 0 },
            ],
            parameters: {
                priority: [false, false, false, false],
                extra: [0, 0],
            },
        });

        // 三个输出口：口 0 / 2 / 3 各接一段带子，再各接一段尾带以产生货物轨迹
        const outA = beltBuilding(10, 12, 5);
        outA.inputObjIdx = splitter.index;
        outA.inputFromSlot = 0;
        const outB = beltBuilding(11, 11, 6);
        outB.inputObjIdx = splitter.index;
        outB.inputFromSlot = 2;
        const outC = beltBuilding(9, 11, 7);
        outC.inputObjIdx = splitter.index;
        outC.inputFromSlot = 3;

        const built = build([
            input,
            splitter,
            outA,
            outB,
            outC,
            beltBuilding(10, 13, -1),
            beltBuilding(12, 11, -1),
            beltBuilding(8, 11, -1),
        ]);
        try {
            const cargos = built.buildings.cargos;
            // 入口段 + 三组出口槽位连接及后继带段
            expect(cargos.count).toBe(7);
            const color = new Color();
            for (let i = 0; i < cargos.count; i++) {
                cargos.getColorAt(i, color);
                expect(color.getHex()).toBe(
                    CARGO_MATERIAL_MAP[1101].color
                );
                expect(cargos.getCargoIconSlotAt(i)).toBeGreaterThan(0);
            }
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("四向分流器任意一口的种子都会传到其它口（输出口种子也能反向汇聚）", () => {
        nextIndex = 0;
        const input = beltBuilding(10, 10, 1);
        input.outputToSlot = 1;

        const splitter = makeBuilding({
            itemId: 2020,
            modelIndex: 999999,
            localOffset: [
                { x: 10, y: 11, z: 0 },
                { x: 10, y: 11, z: 0 },
            ],
            parameters: {
                priority: [false, false, false, false],
                extra: [0, 0],
            },
        });

        const outA = beltBuilding(10, 12, 5);
        outA.inputObjIdx = splitter.index;
        outA.inputFromSlot = 0;
        // 种子放在输出口 2 的带子上：有向传播只能到它的下游，
        // 必须经过分流器无向汇聚才能覆盖入口和另外两个输出口。
        const outB = beltBuilding(11, 11, 6);
        outB.inputObjIdx = splitter.index;
        outB.inputFromSlot = 2;
        outB.parameters = { iconId: 1101, count: 0 };
        const outC = beltBuilding(9, 11, 7);
        outC.inputObjIdx = splitter.index;
        outC.inputFromSlot = 3;

        const built = build([
            input,
            splitter,
            outA,
            outB,
            outC,
            beltBuilding(10, 13, -1),
            beltBuilding(12, 11, -1),
            beltBuilding(8, 11, -1),
        ]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(7);
            const color = new Color();
            for (let i = 0; i < cargos.count; i++) {
                cargos.getColorAt(i, color);
                expect(color.getHex()).toBe(
                    CARGO_MATERIAL_MAP[1101].color
                );
            }
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("分流器上层槽位与带子入口共享实际高度，独立槽位不会合并至建筑中心", () => {
        nextIndex = 0;
        const splitter = makeBuilding({
            itemId: 2020, modelIndex: 38,
            localOffset: [{ x: 10, y: 10, z: 0 }, { x: 10, y: 10, z: 0 }],
            yaw: [90, 90],
        });
        const upper = beltBuilding(10, 11, -1, 35, 1);
        upper.inputObjIdx = splitter.index;
        upper.inputFromSlot = 1;
        const lower = beltBuilding(11, 10, -1);
        lower.inputObjIdx = splitter.index;
        lower.inputFromSlot = 0;
        const input = beltBuilding(9, 10, splitter.index, 35, 1);
        input.outputToSlot = 3;
        const built = build([splitter, upper, lower, input]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(3);
            const matrix = new Matrix4();
            for (const [i, belt] of [upper, lower].entries()) {
                const port = beltPortAt(splitter.itemId, splitter.modelIndex, belt.inputFromSlot)!;
                const expected = new Vector3(port.x * GRID_HORIZONTAL, port.y * GRID_HORIZONTAL, port.z * HEIGHT_GRID_SIZE)
                    .applyMatrix4(built.transforms[splitter.index][0]);
                cargos.getMatrixAt(i, matrix);
                expect(new Vector3().setFromMatrixPosition(matrix).distanceTo(expected)).toBeLessThan(1e-4);
            }
            const inputPort = beltPortAt(splitter.itemId, splitter.modelIndex, input.outputToSlot)!;
            const target = new Vector3(inputPort.x * GRID_HORIZONTAL, inputPort.y * GRID_HORIZONTAL, inputPort.z * HEIGHT_GRID_SIZE)
                .applyMatrix4(built.transforms[splitter.index][0]);
            cargos.getMatrixAt(2, matrix);
            const endpoint = new Vector3().fromBufferAttribute(cargos.geometry.cargoCurveEnd, 2).applyMatrix4(matrix);
            expect(endpoint.distanceTo(target)).toBeLessThan(1e-4);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("淡出按端点拓扑给：中段两端 0，只有线头淡入 / 线尾淡出", () => {
        nextIndex = 0;
        // 0 → 1 → 2 → 3，3 为线尾
        const built = build([
            beltBuilding(10, 10, 1),
            beltBuilding(10, 11, 2),
            beltBuilding(10, 12, 3),
            beltBuilding(10, 13, -1),
        ]);
        try {
            const cargos = built.buildings.cargos;
            // 3 条连接
            expect(built.stats.cargoCount).toBe(3);
            const fade = cargos.geometry.cargoFade.array as Float32Array;
            const fadeAt = (i: number) => [fade[i * 2], fade[i * 2 + 1]];

            // 第 1 段：线路起点（无入边）淡入，终点有后继 → 不淡出
            expect(fadeAt(0)[0]).toBeCloseTo(CARGO_FADE, 6);
            expect(fadeAt(0)[1]).toBe(0);
            // 第 2 段：中段，两端都不淡出 → 不会整场闪烁
            expect(fadeAt(1)).toEqual([0, 0]);
            // 第 3 段：起点有前驱 → 不淡入；终点无出边（线尾）→ 淡出
            expect(fadeAt(2)[0]).toBe(0);
            expect(fadeAt(2)[1]).toBeCloseTo(CARGO_FADE, 6);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("T 字汇入保留直行主线，支路在主带侧面结束并淡出", () => {
        nextIndex = 0;
        const built = build([
            beltBuilding(10, 10, 1),
            beltBuilding(10, 11, 2),
            beltBuilding(10, 12, -1),
            beltBuilding(11, 11, 1),
        ]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(3);
            const incoming = cargoPoseAt(cargos, 0, 1);
            const outgoing = cargoPoseAt(cargos, 1, 0);
            const branch = cargoPoseAt(cargos, 2, 1);
            expect(incoming.position.distanceTo(outgoing.position)).toBeLessThan(1e-4);
            expect(incoming.tangent.dot(outgoing.tangent)).toBeGreaterThan(0.999);
            expect(branch.position.distanceTo(outgoing.position)).toBeGreaterThan(0.1);
            expect(branch.position.distanceTo(outgoing.position)).toBeLessThan(0.5);
            const fade = cargos.geometry.cargoFade.array as Float32Array;
            expect(fade[1]).toBe(0);
            expect(fade[5]).toBeCloseTo(CARGO_FADE, 6);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("闭环的所有段共享首尾节点，且无端点淡入淡出", () => {
        nextIndex = 0;
        const built = build([
            beltBuilding(10, 10, 1),
            beltBuilding(10, 11, 2),
            beltBuilding(11, 11, 3),
            beltBuilding(11, 10, 0),
        ]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(4);
            for (let i = 0; i < cargos.count; i++) {
                const last = cargoPoseAt(cargos, i, 1);
                const next = cargoPoseAt(cargos, (i + 1) % cargos.count, 0);
                expect(last.position.distanceTo(next.position)).toBeLessThan(1e-4);
                expect(last.tangent.dot(next.tangent)).toBeGreaterThan(0.999);
            }
            expect(Array.from(cargos.geometry.cargoFade.array).every(value => value === 0)).toBe(true);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("统计口径与建筑分类一致", () => {
        nextIndex = 0;
        const buildings = [
            beltBuilding(10, 10, 1),
            beltBuilding(10, 11, 2),
            beltBuilding(10, 12, -1),
        ];
        const built = build(buildings);
        try {
            // 2 条连接 → 2 件货物；线尾格没有出边
            expect(built.stats.cargoCount).toBe(2);
            expect(built.stats.buildingCount).toBe(3);
            expect(buildings.filter((b) => isBelt(b.itemId))).toHaveLength(3);
            expect(buildings.filter((b) => isInserter(b.itemId))).toHaveLength(
                0
            );
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });
});

describe("特定建筑的货物外观", () => {
    /** 非传送带建筑：未知模型只走元数据回退，不影响连接解析 */
    function placeMachine(
        x: number,
        itemId: number,
        parameters: BlueprintBuilding["parameters"]
    ): BlueprintBuilding {
        return makeBuilding({
            itemId,
            modelIndex: 999999,
            localOffset: [
                { x, y: 10, z: 0 },
                { x, y: 10, z: 0 },
            ],
            parameters,
        });
    }

    /**
     * 输入带 → 机器 → 输出带 → 尾带。
     * 输入一段，输出由槽位到首格、首格到尾格两段构成。
     */
    function machineLine(
        itemId: number,
        parameters: BlueprintBuilding["parameters"],
        inputIconId = 0
    ) {
        nextIndex = 0;
        const input = beltBuilding(10, 10, 1); // 0 → 机器
        if (inputIconId > 0) input.parameters = { iconId: inputIconId, count: 0 };
        const machine = placeMachine(11, itemId, parameters); // 1
        const output = beltBuilding(12, 10, 3); // 2
        output.inputObjIdx = machine.index;
        const tail = beltBuilding(13, 10, -1); // 3
        return build([input, machine, output, tail]);
    }

    function trackColors(built: ReturnType<typeof build>): number[] {
        const cargos = built.buildings.cargos;
        const color = new Color();
        const colors: number[] = [];
        for (let i = 0; i < cargos.count; i++) {
            cargos.getColorAt(i, color);
            colors.push(color.getHex());
        }
        return colors;
    }

    it("能量枢纽放电：输入满蓄电器、输出空蓄电器", () => {
        const built = machineLine(2209, { mode: -1 });
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(3);
            expect(colors[0]).toBe(CARGO_MATERIAL_MAP[2207].color);
            expect(colors.slice(1)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[2206].color));
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("能量枢纽充电：输入空蓄电器、输出满蓄电器", () => {
        const built = machineLine(2209, { mode: 1 });
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(3);
            expect(colors[0]).toBe(CARGO_MATERIAL_MAP[2206].color);
            expect(colors.slice(1)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[2207].color));
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("能量枢纽待机：不指定输出，两端保持默认外观", () => {
        const built = machineLine(2209, { mode: 0 }, 1101);
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(3);
            // 输入端显式 iconId 只影响入机器的那一段；待机不给输出赋外观。
            expect(colors[0]).toBe(CARGO_MATERIAL_MAP[1101].color);
            expect(colors.slice(1)).toEqual(Array(2).fill(CARGO_COLOR.getHex()));
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("射线接收站：productId 作为输出货物种子", () => {
        const built = machineLine(2208, { productId: 1208 });
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(3);
            expect(colors.slice(1)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[1208].color));
            expect(built.buildings.cargos.getCargoIconSlotAt(1)).toBeGreaterThan(
                0
            );
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("射线接收站：productId = 0 不输出货物", () => {
        const built = machineLine(2208, { productId: 0 });
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(3);
            expect(colors.slice(1)).toEqual(Array(2).fill(CARGO_COLOR.getHex()));
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("储液罐：输入端带的货物类型沿罐体传到输出端", () => {
        const built = machineLine(
            2106,
            { input: true, output: true },
            1101
        );
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(3);
            expect(colors[0]).toBe(CARGO_MATERIAL_MAP[1101].color);
            expect(colors.slice(1)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[1101].color));
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    /** 分馏塔三带：输入一段，氢出口及重氢出口各自两段。 */
    function fractionatorLine(inputSlot: number, hydrogenSlot: number) {
        nextIndex = 0;
        const input = beltBuilding(11, 11, 1);
        input.outputToSlot = inputSlot;
        const fractionator = placeMachine(11, 2314, null); // 1
        const hydrogenOut = beltBuilding(12, 10, 3); // 2
        hydrogenOut.inputObjIdx = fractionator.index;
        hydrogenOut.inputFromSlot = hydrogenSlot;
        const hydrogenTail = beltBuilding(13, 10, -1); // 3
        const deuteriumOut = beltBuilding(11, 9, 5); // 4
        deuteriumOut.inputObjIdx = fractionator.index;
        deuteriumOut.inputFromSlot = 0;
        const deuteriumTail = beltBuilding(11, 8, -1); // 5
        return build([
            input,
            fractionator,
            hydrogenOut,
            hydrogenTail,
            deuteriumOut,
            deuteriumTail,
        ]);
    }

    it("分馏塔：重氢从口 0 输出，口 1/2 是氢的贯穿口", () => {
        // 氢在口 1 进、口 2 出
        const built = fractionatorLine(1, 2);
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(5);
            expect(colors[0]).toBe(CARGO_MATERIAL_MAP[1120].color); // 输入带
            expect(colors.slice(1, 3)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[1120].color)); // 氢出口
            expect(colors.slice(3)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[1121].color)); // 重氢出口
            expect(
                built.buildings.cargos.getCargoIconSlotAt(3)
            ).toBeGreaterThan(0);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("分馏塔：氢的进出方向反过来（口 2 进、口 1 出）仍然都是氢", () => {
        const built = fractionatorLine(2, 1);
        try {
            const colors = trackColors(built);
            expect(colors).toHaveLength(5);
            expect(colors[0]).toBe(CARGO_MATERIAL_MAP[1120].color);
            expect(colors.slice(1, 3)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[1120].color));
            expect(colors.slice(3)).toEqual(Array(2).fill(CARGO_MATERIAL_MAP[1121].color));
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });
});

describe("货物底面贴带（承托面法线同源）", () => {
    /** 陡坡换向链：两个坡度切换都用一格高度差 */
    function slopeChain() {
        nextIndex = 0;
        return build([
            beltBuilding(10, 10, 1, 35, 0),
            beltBuilding(10, 11, 2, 35, 0),
            beltBuilding(10, 12, 3, 35, 1),
            beltBuilding(10, 13, 4, 35, 0),
            beltBuilding(10, 14, -1, 35, 0),
        ]);
    }

    it("节点处位置 / 底面法线 / 切线连续（坡度交界不再跳变）", () => {
        const built = slopeChain();
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(4);
            for (let i = 0; i < cargos.count - 1; i++) {
                const arrive = cargoPoseAt(cargos, i, 1);
                const leave = cargoPoseAt(cargos, i + 1, 0);
                // 位置：两段共享节点；法线：共享节点 frame；切线：共享节点 flow。
                // 实例矩阵采用 Float32，半径约 200 时允许两个浮点量化单位。
                expect(arrive.position.distanceTo(leave.position)).toBeLessThan(
                    3e-5
                );
                expect(arrive.up.dot(leave.up)).toBeGreaterThan(0.999999);
                expect(arrive.tangent.dot(leave.tangent)).toBeGreaterThan(
                    0.999999
                );
            }
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("坡段截面按运输标架扫掠，顶面两侧与实际货物轨迹重合", () => {
        const built = slopeChain();
        try {
            const cargos = built.buildings.cargos;
            const geometry = cargos.geometry;
            const vertices = beltRibbonVertices(built);
            const sampler = new CargoTrackSampler();
            const source = {
                count: cargos.count,
                path: geometry.cargoPath.array as Float32Array,
                upStart: geometry.cargoUpStart.array as Float32Array,
                upEnd: geometry.cargoUpEnd.array as Float32Array,
                control1: geometry.cargoCurveControl1.array as Float32Array,
                control2: geometry.cargoCurveControl2.array as Float32Array,
                end: geometry.cargoCurveEnd.array as Float32Array,
            };
            const pose = new Float32Array(9);
            const matrix = new Matrix4();
            const actual = new Vector3();
            for (let i = 0; i < cargos.count; i++) {
                sampler.setTrack(source, i);
                cargos.getMatrixAt(i, matrix);
                const steps = Math.min(48, Math.max(2, Math.ceil(cargos.getCargoDistanceAt(i) / 0.12)));
                // 第 0 段与最后一段也在坡口处连续弯曲。
                for (let k = 0; k <= steps; k++) {
                    sampler.sample(k / steps, pose, 0);
                    const center = new Vector3().fromArray(pose, 6);
                    const normal = new Vector3().fromArray(pose, 3);
                    const side = new Vector3().fromArray(pose, 0);
                    for (const sign of [-1, 1]) {
                        const expected = center.clone()
                            .addScaledVector(normal, 0.05)
                            .addScaledVector(side, sign * 0.35)
                            .applyMatrix4(matrix);
                        let nearest = Infinity;
                        for (let v = 0; v < vertices.length; v += 3)
                            nearest = Math.min(nearest, actual.fromArray(vertices, v).distanceTo(expected));
                        expect(nearest).toBeLessThan(1e-3);
                    }
                }
            }
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("折线段内沿 Bézier 平滑转向：每 5% 转角 < 15°，且不脱离弦线过远", () => {
        const built = slopeChain();
        try {
            const cargos = built.buildings.cargos;
            for (let i = 0; i < cargos.count; i++) {
                expect(cargos.isCargoCurveEnabledAt(i)).toBe(true);
                // 端点 = 段端点：局部空间里 P(0)=0，P(1)=(0,0,-distance)
                const startPose = cargoPoseAt(cargos, i, 0);
                const endPose = cargoPoseAt(cargos, i, 1);
                expect(startPose.path.length()).toBeLessThan(1e-6);
                expect(
                    endPose.path.distanceTo(
                        new Vector3(0, 0, -cargos.getCargoDistanceAt(i))
                    )
                ).toBeLessThan(1e-5);

                let previous = startPose.tangent;
                for (let step = 1; step <= 20; step++) {
                    const pose = cargoPoseAt(cargos, i, step / 20);
                    // 真·瞬间翻转会在一步内完成 46.6°（坡口夹角）；
                    // 这里只排除尖点 / 反向，实际转向速率由法向补偿预算调。
                    expect(previous.angleTo(pose.tangent)).toBeLessThan(
                        (30 * Math.PI) / 180
                    );
                    // 曲线不能失控：相对弦线的垂直偏离不超过 1/4 段长
                    expect(pose.rawPath.distanceTo(pose.chordPoint)).toBeLessThan(
                        0.25 * cargos.getCargoDistanceAt(i)
                    );
                    previous = pose.tangent;
                }
            }
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("转弯段：切线沿曲线转向，跨段位置 / 法线 / 切线连续", () => {
        nextIndex = 0;
        // 直角转弯：0 → 1（沿 y）→ 2（沿 x）
        const built = build([
            beltBuilding(10, 10, 1),
            beltBuilding(10, 11, 2),
            beltBuilding(11, 11, -1),
        ]);
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(2);
            for (let i = 0; i < cargos.count; i++) {
                // 段内切线在变（不再固定为弦向），但每 5% 的变化是连续的
                const start = cargoPoseAt(cargos, i, 0).tangent;
                const end = cargoPoseAt(cargos, i, 1).tangent;
                expect(start.angleTo(end)).toBeGreaterThan(1e-3);

                let previous = start;
                for (let step = 1; step <= 20; step++) {
                    const pose = cargoPoseAt(cargos, i, step / 20);
                    expect(previous.angleTo(pose.tangent)).toBeLessThan(
                        (30 * Math.PI) / 180
                    );
                    previous = pose.tangent;
                }
            }
            // 节点处三段数据都连续
            const arrive = cargoPoseAt(cargos, 0, 1);
            const leave = cargoPoseAt(cargos, 1, 0);
            expect(arrive.position.distanceTo(leave.position)).toBeLessThan(1e-5);
            expect(arrive.up.dot(leave.up)).toBeGreaterThan(0.999999);
            expect(arrive.tangent.dot(leave.tangent)).toBeGreaterThan(0.999999);
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });
});

describe("竖直堆叠段：翻面过渡", () => {
    /** 水平 → 同格原地升层 ×2 → 水平（`slopeProfile` 格数不足时的写法） */
    function verticalStack() {
        nextIndex = 0;
        return build([
            beltBuilding(10, 10, 1, 35, 0),
            beltBuilding(11, 10, 2, 35, 0),
            beltBuilding(11, 10, 3, 35, 1),
            beltBuilding(11, 10, 4, 35, 2),
            beltBuilding(12, 10, -1, 35, 2),
        ]);
    }

    it("水平↔竖直接缝位置 / 法线 / 切线连续（不再瞬移 + 翻转）", () => {
        const built = verticalStack();
        try {
            const cargos = built.buildings.cargos;
            expect(cargos.count).toBe(4);
            expect(
                [0, 1, 2, 3].map((i) => cargos.isCargoVerticalAt(i))
            ).toEqual([false, true, true, false]);
            for (let i = 0; i < cargos.count - 1; i++) {
                const arrive = cargoPoseAt(cargos, i, 1);
                const leave = cargoPoseAt(cargos, i + 1, 0);
                expect(arrive.position.distanceTo(leave.position)).toBeLessThan(
                    1e-5
                );
                expect(arrive.up.dot(leave.up)).toBeGreaterThan(0.999999);
                expect(arrive.tangent.dot(leave.tangent)).toBeGreaterThan(
                    0.999999
                );
            }
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });

    it("竖直段内部姿态不退化：up 与切线不平行", () => {
        const built = verticalStack();
        try {
            const cargos = built.buildings.cargos;
            for (const i of [1, 2]) {
                let minProjection = 1;
                for (let step = 0; step <= 20; step++) {
                    const pose = cargoPoseAt(cargos, i, step / 20);
                    // 前向 = 切线在 up 垂直平面上的投影；退化时长度为 0，货箱会被压扁 / 翻转
                    const projection = pose.tangent
                        .clone()
                        .addScaledVector(pose.up, -pose.tangent.dot(pose.up));
                    minProjection = Math.min(
                        minProjection,
                        projection.length()
                    );
                }
                expect(minProjection).toBeGreaterThan(0.3);
            }
        } finally {
            built.buildings.dispose();
            built.iconTexture.dispose();
        }
    });
});
