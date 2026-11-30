import {
    BoxGeometry,
    Color,
    InstancedBufferAttribute,
    InstancedMesh,
    Matrix4,
    MeshLambertMaterial,
    Vector3,
    WebGLProgramParametersWithUniforms,
    WebGLRenderer,
} from "three";

/**
 * 货物立方体的边长（世界单位）。
 *
 * 单点定义：`CargoGeometry` 用它构造几何，承托面一侧（条带 ribbon、分拣器横梁）
 * 的抬升预算由各自的常量从这里推导，必须一致，否则货物会压到承托面上。
 */
export const CARGO_SIZE = 0.3;

/**
 * 货物颜色：高亮度暖色（浅米白）。
 *
 * 与三种带子元数据色（`0xe3a263` 橙 / `0x51a896` 青 / `0x61a5d7` 蓝）的明度差
 * 均 ≥ 0.2（方案 §10.2-Q5 / §9.1-E-1），因此货物与条带、横梁可以一眼区分。
 * 使用 Color 实例常量，避免在逐实例循环里反复 new（方案 §6.6-S8）。
 */
export const CARGO_COLOR = new Color(0xf5e6c8);

/**
 * 条带货物的端点淡出宽度（`cargoMove` 单位，0..0.5）。
 *
 * 立方体在 `cargoMove ∈ [0, FADE]`（刚在端点"生成"）和 `[1−FADE, 1]`（到达端点"消失"）
 * 两段里缩到 0，因此货物**不会被画到条带端点之外**。0.06 ≈ 一格的 6%，肉眼看是
 * "在端点出现/消失"。
 *
 * 只给**真正断链**的端点：线路起点淡入、线路终点淡出。中段相邻格共用节点带面法线
 * （见 `CargoTrack` 的 `startUp` / `endUp`），货物在接缝处是同一位置、同一底面法线
 * 的交接，不需要缩放，也不该缩放 —— 否则整条线会每秒同时闪一次。
 */
export const CARGO_FADE = 0.06;

/**
 * 货物底面与承托面（条带顶面 / 分拣器横梁底面）之间的视觉间隙（世界单位）。
 *
 * 单点定义：`buildBuildings` 的条带抬升与分拣器预算、`cargos.ts` 的
 * `CARGO_LIFT_ABOVE_SURFACE` 都从这里推导，两种条带实现与分拣器的垂直预算
 * 因此不会各写一份。
 */
export const CARGO_GAP = 0.02;

/**
 * 货物中心相对「承托面顶面」的抬升（世界单位）= 立方体半高 + 视觉间隙。
 *
 * 承托面高度由调用方决定（ribbon 条带 = 挤出厚度，分拣器 = 横梁高度），
 * 这里只提供与货物自身尺寸相关的那一半，避免 `cargos.ts` 反向依赖条带几何。
 */
export const CARGO_LIFT_ABOVE_SURFACE = CARGO_SIZE / 2 + CARGO_GAP;

/**
 * 曲线在坡口处允许的最大法向补偿（世界单位）。
 *
 * 带面几何仍是折线，刚性货箱跨过坡口时不可能既贴面又完全不抬升：
 *   - 预算太大 → 货物在坡口附近明显“浮起来”；
 *   - 预算太小 → 曲线被压得几乎没有长度，转向集中在节点附近，看起来又像瞬间翻转。
 * 取两个视觉间隙的量级（4cm）：再小会把转向压缩到两三帧，看起来又像瞬间翻转；
 * 再大则货箱在坡口附近明显“浮起来”。手柄缩短只改变长度，不改变端点切线方向，
 * 因此跨段切线连续性仍然精确成立。
 */
export const CARGO_CURVE_LIFT_BUDGET = CARGO_GAP * 2;

/**
 * 竖直堆叠段两端的「翻面」过渡占比（`cargoMove` 单位，0..0.5）。
 *
 * 竖直段（同格仅 z 变化）的货物必须贴着水平的墙面法线走，否则 up 与行进方向
 * 平行、姿态矩阵退化；而相邻水平段用的是径向节点法线。两条边在共享节点上
 * 的 up 因此相差约 90°，若直接插值，接缝处货物会瞬移 + 瞬间翻转（闪烁）。
 * 这里让 up 在每端各用该占比从节点法线过渡到墙面法线（取 0.5 = 各占半段），
 * 接缝两端仍严格等于共享节点法线，位置 / 法线 / 切线保持连续。
 */
export const CARGO_VERTICAL_TIP = 0.5;

/**
 * 一个完整动画周期（毫秒）：一条传送带格 / 一根分拣器横梁走完一次。
 *
 * 相位由 `Cargos.tick()` 自持，条带与横梁的箭头复用同一个返回值，
 * 因此「箭头与货物同向同速」不依赖调用方各自乘一遍时间。
 */
export const CARGO_PERIOD_MS = 1000;

class CargoGeometry extends BoxGeometry {
    /**
     * 逐实例标量，打包成一个 vec3 以节省顶点属性槽位：
     *   x = 段长（分拣器 = 臂长；条带直线回退分支也用它）
     *   y = 垂直抬升（沿当前承托面法线）
     *   z = 曲线模式（0 = 直线滑行，1 = 三次 Bézier 轨迹，2 = 竖直堆叠段）
     *
     * z = 2 只在 `isVertical` 时出现：位置 / 切线仍按同一条 Bézier 采样，
     * 但承托面法线要在段内做「节点法线 → 墙面法线」翻面过渡（见着色器 `cargoUpAt`）。
     *
     * 为什么要打包：`instanceMatrix` 独占 4 个属性槽，加上 position/normal/uv、
     * `instanceColor` 与其它逐实例属性，很容易撞上 WebGL 的 16 槽上限；超限时
     * 着色器链接失败，整批货物会**一个都画不出来**。
     */
    cargoPath: InstancedBufferAttribute;

    /** 带身顶面两端的承托面法线（实例局部空间） */
    cargoUpStart: InstancedBufferAttribute;
    cargoUpEnd: InstancedBufferAttribute;

    /**
     * 三次 Bézier 轨迹（实例局部空间）：控制点 1 / 控制点 2 / 终点。
     *
     * 起点恒为实例原点（货物在本段的起点），所以只存后三个点。
     * `cargoPath.z` 为 0 时退回直线滑行（分拣器走这条分支，姿态全交给实例矩阵），
     * 为 1 时位置与切线都按同一条曲线采样 —— 折线传送带上货物因此能沿曲面过渡。
     */
    cargoCurveControl1: InstancedBufferAttribute;
    cargoCurveControl2: InstancedBufferAttribute;
    cargoCurveEnd: InstancedBufferAttribute;

    /**
     * 逐实例两端淡入 / 淡出宽度 `(fadeIn, fadeOut)`（`cargoMove` 单位，0..0.5；0 = 该端不淡出）。
     *
     * **必须按端点给，不能两端同时给**：所有货物共用一个 `cargoMove`，若每段两端都缩到 0，
     * 整条线上的货物会每秒同时消失再长回来（闪烁）。条带只在「链条断掉」的端点淡出：
     * 线路起点（无入边）淡入、线路终点（无出边）淡出，中段两端都是 0 —— 相邻段的货物在
     * 节点处交接，本来就无缝。分拣器是单件抓放，两端都给 0.15。
     */
    cargoFade: InstancedBufferAttribute;

    constructor(count: number) {
        super(CARGO_SIZE, CARGO_SIZE, CARGO_SIZE);
        this.cargoPath = new InstancedBufferAttribute(
            new Float32Array(count * 3),
            3
        );
        this.setAttribute("aCargoPath", this.cargoPath);

        const frame = (name: string) => {
            const attribute = new InstancedBufferAttribute(
                new Float32Array(count * 3),
                3
            );
            this.setAttribute(name, attribute);
            return attribute;
        };
        this.cargoUpStart = frame("aCargoUpStart");
        this.cargoUpEnd = frame("aCargoUpEnd");
        this.cargoCurveControl1 = frame("aCargoCurveControl1");
        this.cargoCurveControl2 = frame("aCargoCurveControl2");
        this.cargoCurveEnd = frame("aCargoCurveEnd");

        this.cargoFade = new InstancedBufferAttribute(
            new Float32Array(count * 2),
            2
        );
        this.setAttribute("aCargoFade", this.cargoFade);
    }
}

class CargoMaterial extends MeshLambertMaterial {
    cargoMoveUniform = { value: 0 };

    // this overrides base class method
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    onBeforeCompile(
        parameters: WebGLProgramParametersWithUniforms,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        renderer: WebGLRenderer
    ) {
        parameters.vertexShader = parameters.vertexShader
            .replace(
                "#include <common>",
                `attribute vec3 aCargoPath;   // (段长, 抬升, 曲线开关)
attribute vec3 aCargoUpStart; // 带身顶面起点法线（实例局部空间）
attribute vec3 aCargoUpEnd;   // 带身顶面终点法线（实例局部空间）
attribute vec3 aCargoCurveControl1; // 三次 Bézier 控制点 1（实例局部空间）
attribute vec3 aCargoCurveControl2; // 三次 Bézier 控制点 2
attribute vec3 aCargoCurveEnd;      // 三次 Bézier 终点
attribute vec2 aCargoFade;  // (fadeIn, fadeOut)：两端各自的淡出宽度，0 = 该端不淡出
uniform float cargoMove;

#include <common>

// 三次 Bézier 位置：P(m) = Bezier(0, c1, c2, end; m)。曲线起点是实例原点。
vec3 cargoCurvePosition(float m) {
    float t = 1.0 - m;
    return 3.0 * t * t * m * aCargoCurveControl1
        + 3.0 * t * m * m * aCargoCurveControl2
        + m * m * m * aCargoCurveEnd;
}

// 三次 Bézier 切线：B'(m) = 3(1-m)^2 c1 + 6(1-m)m (c2-c1) + 3m^2 (end-c2)
vec3 cargoPathTangent(float m) {
    if (aCargoPath.z < 0.5) return vec3(0.0, 0.0, -1.0);
    float t = 1.0 - m;
    return 3.0 * t * t * aCargoCurveControl1
        + 6.0 * t * m * (aCargoCurveControl2 - aCargoCurveControl1)
        + 3.0 * m * m * (aCargoCurveEnd - aCargoCurveControl2);
}

// 货物中心路径：曲线 + 「不许压进折线带面」的法向补偿。
// 带面几何仍是折线，曲线在坡口处会切到弦线内侧；把这段法向偏离沿 up 抬回去，
// 货箱就不会扎进带面。补偿在两端恒为 0，因此跨段位置仍严格连续。
vec3 cargoPathPosition(float m, vec3 up) {
    if (aCargoPath.z < 0.5) return vec3(0.0, 0.0, -m * aCargoPath.x);
    vec3 p = cargoCurvePosition(m);
    // 相对弦线（实例原点 → 段终点）的**垂直**偏离。不能写成 p - end*m：
    // 曲线与直线的参数化速度不同，那样会把「走得快 / 慢」误判成「压进带面」。
    vec3 chord = aCargoCurveEnd;
    float chordLen2 = max(dot(chord, chord), 1e-8);
    vec3 offset = p - chord * (dot(p, chord) / chordLen2);
    return p + up * max(0.0, -dot(offset, up));
}

// 货物在 cargoMove 处的几何进度：曲线与直线的参数化速度不同，
// 法线必须按「走到弦线哪个位置」插值，才能和带身顶面在同一处对齐。
float cargoPathAlong(float m) {
    if (aCargoPath.z < 0.5) return m;
    vec3 chord = aCargoCurveEnd;
    float chordLen2 = max(dot(chord, chord), 1e-8);
    return clamp(dot(cargoCurvePosition(m), chord) / chordLen2, 0.0, 1.0);
}

// 货物在 cargoMove 处的承托面法线（实例局部空间）。
// - 普通段：两端节点法线按「几何进度」插值，与带身顶面同源；
// - 竖直堆叠段（aCargoPath.z > 1.5）：两端用与水平段共享的节点法线，中段回到
//   墙面法线（实例局部 +Y）。否则水平↔竖直接缝处 up 会硬跳约 90°，而抬升是沿
//   up 施加的，货物会瞬移 + 闪一下。两端各占半段做过渡（中段仍贴墙）。
vec3 cargoUpAt(float m) {
    if (aCargoPath.z > 1.5) {
        vec3 wall = vec3(0.0, 1.0, 0.0);
        float head = 1.0 - smoothstep(0.0, ${CARGO_VERTICAL_TIP.toFixed(2)}, m);
        float tail = smoothstep(${(1 - CARGO_VERTICAL_TIP).toFixed(2)}, 1.0, m);
        float mid = max(0.0, 1.0 - head - tail);
        vec3 up = aCargoUpStart * head + wall * mid + aCargoUpEnd * tail;
        float len = length(up);
        // 退化兜底：退回墙面法线
        return len > 1e-4 ? up / len : wall;
    }
    vec3 up = mix(aCargoUpStart, aCargoUpEnd, cargoPathAlong(m));
    float upLen = length(up);
    // 退化兜底：退回实例自身的上方向（局部 +y）
    return upLen > 1e-4 ? up / upLen : vec3(0.0, 1.0, 0.0);
}

// 货物在 cargoMove 处的局部姿态（叠在实例矩阵之上的刚性旋转）。
// up 与带身顶面共用两端节点 frame 的法线，避免沿相邻路线平均方向掰弯姿态。
mat3 cargoPose(float m) {
    vec3 up = cargoUpAt(m);
    vec3 tangent = cargoPathTangent(m);
    vec3 fwd = tangent - up * dot(tangent, up);
    float fwdLen = length(fwd);
    // 法线几乎与切线平行（异常数据）：退回局部 -z，避免 NaN
    fwd = fwdLen > 1e-4 ? fwd / fwdLen : vec3(0.0, 0.0, -1.0);
    vec3 side = cross(fwd, up);
    return mat3(side, up, -fwd);
}`
            )
            .replace(
                "#include <beginnormal_vertex>",
                `#include <beginnormal_vertex>
// 姿态旋转也要作用到法线：否则立方体倾斜了、光照还停在弦向上
objectNormal = cargoPose(cargoMove) * objectNormal;`
            )
            .replace(
                "#include <skinning_vertex>",
                `#include <skinning_vertex>
// 端点「生成 / 消失」：只在**该端确实断链**时缩放（条带线路的起点淡入、终点淡出），
// 中段两端都是 0 → sizeScale 恒为 1，相邻段的货物在节点处交接，不会出现整场闪烁。
// 分拣器是单件抓放，两端都给 0.15。
float scaleIn = aCargoFade.x > 0.0
    ? smoothstep(0.0, aCargoFade.x, cargoMove)
    : 1.0;
float scaleOut = aCargoFade.y > 0.0
    ? 1.0 - smoothstep(1.0 - aCargoFade.y, 1.0, cargoMove)
    : 1.0;
float sizeScale = scaleIn * scaleOut;

// 底面、抬升与带身法线使用同一姿态数据。
mat3 pose = cargoPose(cargoMove);
vec3 localPos = position * sizeScale;
localPos.y += aCargoPath.y;

// 位置：曲线（+ 法向补偿）；姿态：同一条曲线在 cargoMove 处的切线。
// 位移不再跟着盒子旋转，否则坡口处货箱会绕自身中心甩出一个弧。
transformed = pose * localPos + cargoPathPosition(cargoMove, pose[1]);
`
            );
        parameters.uniforms.cargoMove = this.cargoMoveUniform;
    }
}

/** `lookAt` 缺少 up 时的兜底；条带调用方总会给带面法线 */
const WORLD_UP = new Vector3(0, 1, 0);

/**
 * 一条货物轨迹：调用方只提供几何事实，姿态 / 参数由 `Cargos.addTrack` 落地。
 *
 * 二选一的姿态来源：
 *   - 条带：`start` + `end`（+ `up` = 段起点带面法线，含 roll）；
 *   - 分拣器：`matrix`（横梁朝向与货物下移已在矩阵里）。
 *
 * 条带还可以给**两端承托面法线与运输切线**（`startUp` / `endUp` / `startForward` / `endForward`）。
 * 相邻两段在同一节点上必须给同一组值，货物跨段时位置、切线、法线才连续；
 * `addTrack` 据此生成段内三次 Bézier 轨迹，折线带面上货物也能沿曲面过渡。
 */
export interface CargoTrack {
    /** 条带：段起点（世界坐标） */
    start?: Vector3;
    /** 条带：段终点（世界坐标） */
    end?: Vector3;
    /** 条带：`lookAt` 的 up = 段起点带面法线；省略时退回世界 +Y */
    up?: Vector3;
    /** 条带：起点的承托面法线（世界）；省略 = `up` */
    startUp?: Vector3;
    /** 条带：终点的承托面法线（世界）；省略 = `up` */
    endUp?: Vector3;
    /**
     * 条带：起点的运输切线（世界，朝终点方向）；省略 = start→end 弦向。
     *
     * 与 `endForward` 一起决定 Bézier 轨迹两端的朝向。相邻两段在同一节点上
     * 必须给**同一个**切线，货物跨段时位置与姿态才连续。
     */
    startForward?: Vector3;
    /** 条带：终点的运输切线（世界）；省略 = start→end 弦向 */
    endForward?: Vector3;
    /**
     * 条带：该段是否为「竖直堆叠段」（同格仅 z 变化）。
     *
     * 竖直段的承托面是水平墙面法线，两端在混合节点上却要与水平段共享径向节点法线，
     * 因此需要在段内做翻面过渡（见 `CARGO_VERTICAL_TIP`）。省略 = 普通曲线段。
     */
    vertical?: boolean;
    /** 分拣器：已算好的姿态矩阵，与 `start`/`end` 二选一 */
    matrix?: Matrix4;
    /** 滑行距离：条带 = 段长，分拣器 = 臂长 */
    distance: number;
    /** 逐实例颜色；省略 = `CARGO_COLOR`（统一米白） */
    color?: Color;
    /**
     * 起点淡入宽度（`cargoMove` 单位）；省略 = 0。
     *
     * 只有「线路起点」（该节点没有入边、没有前一段货物接班）才该给非 0。
     */
    fadeIn?: number;
    /**
     * 终点淡出宽度（`cargoMove` 单位）；省略 = 0。
     *
     * 只有「线路终点」（该节点没有出边、没有后一段货物接班）才该给非 0。
     */
    fadeOut?: number;
    /** 垂直抬升（沿当前承托面法线）；省略 = 0 */
    lift?: number;
}

/** 分拣器（`matrix` 分支）的承托面法线：不额外旋转，姿态全由实例矩阵决定 */
const LOCAL_UP = new Vector3(0, 1, 0);

export class Cargos extends InstancedMesh {
    declare geometry: CargoGeometry;
    declare material: CargoMaterial;

    /** 构造时给的容量上限；`addTrack` 超出直接报错，避免静默丢货物 */
    private readonly capacity: number;

    /** 已写入的轨迹数（`finish()` 用它裁 `count`） */
    private trackCount = 0;

    /** `addTrack` 复用，避免逐轨迹 new */
    private readonly trackMatrix = new Matrix4();
    private readonly basisX = new Vector3();
    private readonly basisY = new Vector3();
    private readonly basisZ = new Vector3();
    private readonly localUpStart = new Vector3();
    private readonly localUpEnd = new Vector3();
    private readonly curveControl1 = new Vector3();
    private readonly curveControl2 = new Vector3();
    private readonly curveEndLocal = new Vector3();
    private readonly curveChordDir = new Vector3();
    private readonly curveChordPoint = new Vector3();
    private readonly curveSamplePoint = new Vector3();
    private readonly curveUpSample = new Vector3();

    constructor(count: number) {
        super(new CargoGeometry(count), new CargoMaterial(), count);
        this.capacity = count;
    }

    /** 逐实例标量在 `aCargoPath` 里的分量下标 */
    private static readonly PATH_DISTANCE = 0;
    private static readonly PATH_LIFT = 1;
    private static readonly PATH_CURVE = 2;

    private pathArray(): Float32Array {
        return this.geometry.cargoPath.array as Float32Array;
    }

    setCargoDistanceAt(i: number, d: number) {
        this.pathArray()[i * 3 + Cargos.PATH_DISTANCE] = d;
    }

    /** 第 i 个货物的段长 / 臂长（供测试与调试读取） */
    getCargoDistanceAt(i: number): number {
        return this.pathArray()[i * 3 + Cargos.PATH_DISTANCE];
    }

    /** 写第 i 个货物两端的承托面法线（实例局部空间）。 */
    setCargoSurfaceNormalsAt(i: number, upStart: Vector3, upEnd: Vector3) {
        (this.geometry.cargoUpStart.array as Float32Array).set(
            [upStart.x, upStart.y, upStart.z],
            i * 3
        );
        (this.geometry.cargoUpEnd.array as Float32Array).set(
            [upEnd.x, upEnd.y, upEnd.z],
            i * 3
        );
    }

    /**
     * 写第 i 个货物两端的淡入 / 淡出宽度（`cargoMove` 单位；0 = 该端不淡出）。
     *
     * 条带只在断链端点给值（线路起点 / 终点），中段两端都是 0；分拣器两端都给 0.15。
     */
    setCargoFadeAt(i: number, fadeIn: number, fadeOut: number) {
        const a = this.geometry.cargoFade.array as Float32Array;
        a[i * 2] = fadeIn;
        a[i * 2 + 1] = fadeOut;
    }

    /**
     * 写第 i 个货物的垂直抬升（沿当前姿态的法线，世界单位；0 = 不抬升）。
     *
     * 条带给「承托面顶面 + `CARGO_LIFT_ABOVE_SURFACE`」，分拣器给 0。
     */
    setCargoLiftAt(i: number, lift: number) {
        this.pathArray()[i * 3 + Cargos.PATH_LIFT] = lift;
    }

    /** 第 i 个货物的抬升（供测试与调试读取） */
    getCargoLiftAt(i: number): number {
        return this.pathArray()[i * 3 + Cargos.PATH_LIFT];
    }

    /**
     * 写第 i 个货物的三次 Bézier 轨迹（实例局部空间）并打开曲线分支。
     *
     * 起点恒为实例原点；终点必须落在 `(0, 0, -distance)` 附近（同一段的弦向终点），
     * 这样相邻段在节点处的位置才一致。控制点由 `addTrack` 按两端切线生成。
     */
    setCargoCurveAt(
        i: number,
        control1: Vector3,
        control2: Vector3,
        end: Vector3
    ) {
        (this.geometry.cargoCurveControl1.array as Float32Array).set(
            [control1.x, control1.y, control1.z],
            i * 3
        );
        (this.geometry.cargoCurveControl2.array as Float32Array).set(
            [control2.x, control2.y, control2.z],
            i * 3
        );
        (this.geometry.cargoCurveEnd.array as Float32Array).set(
            [end.x, end.y, end.z],
            i * 3
        );
        this.pathArray()[i * 3 + Cargos.PATH_CURVE] = 1;
    }

    /** 第 i 个货物是否走 Bézier 分支 */
    isCargoCurveEnabledAt(i: number): boolean {
        return this.pathArray()[i * 3 + Cargos.PATH_CURVE] > 0.5;
    }

    /** 第 i 个货物是否为竖直堆叠段（up 在段内翻面过渡，供测试与调试读取） */
    isCargoVerticalAt(i: number): boolean {
        return this.pathArray()[i * 3 + Cargos.PATH_CURVE] > 1.5;
    }

    /** 分拣器（matrix 分支）显式关闭曲线，避免复用实例时残留旧轨迹 */
    private disableCargoCurveAt(i: number) {
        this.pathArray()[i * 3 + Cargos.PATH_CURVE] = 0;
    }

    /**
     * 采样曲线相对弦线的最大垂直偏离（沿承托面法线，世界单位）。
     *
     * 用「点到弦线」的垂直距离，而不是同一参数下的坐标差：曲线与直线的参数化
     * 速度不同，坐标差会把「走得快 / 慢」误判成「压进带面」。垂直偏离与手柄
     * 长度严格成正比，因此按预算等比缩短手柄即可精确落到预算内。
     */
    private measureCurveSag(
        control1: Vector3,
        control2: Vector3,
        end: Vector3
    ): number {
        const chordLen2 = Math.max(end.lengthSq(), 1e-8);
        let sag = 0;
        for (let k = 1; k < 32; k++) {
            const m = k / 32;
            const t = 1 - m;
            this.curveSamplePoint
                .copy(control1)
                .multiplyScalar(3 * t * t * m)
                .addScaledVector(control2, 3 * t * m * m)
                .addScaledVector(end, m * m * m);
            const along = this.curveSamplePoint.dot(end) / chordLen2;
            this.curveChordPoint.copy(end).multiplyScalar(along);
            this.curveUpSample
                .copy(this.localUpStart)
                .lerp(
                    this.localUpEnd,
                    Math.min(1, Math.max(0, along))
                )
                .normalize();
            const offset = this.curveSamplePoint
                .sub(this.curveChordPoint)
                .dot(this.curveUpSample);
            sag = Math.max(sag, Math.abs(offset));
        }
        return sag;
    }

    /** 世界方向 → 实例局部方向（`basis*` 是实例矩阵的世界列向量，等价于 Rᵀ·w） */
    private localize(out: Vector3, world: Vector3): Vector3 {
        return out.set(
            world.dot(this.basisX),
            world.dot(this.basisY),
            world.dot(this.basisZ)
        );
    }

    /**
     * 追加一条货物轨迹：**货物动画自己的入口**，调用方只给几何事实。
     *
     * - 条带：给 `start` / `end` / `up`，内部用 `lookAt` 求弦向姿态（局部 -z 指向终点），
     *   再把两端节点切线与法线换算到局部空间，生成段内三次 Bézier；
     * - 分拣器：给 `matrix`，姿态（横梁朝向、货物下移）由调用方算好，
     *   本方法只写逐实例参数。
     *
     * 其余参数都有默认值：颜色 = `CARGO_COLOR`、淡出 / 抬升 = 0、两端法线 = `up`，
     * 因此「条带货物是米白色」这类视觉约定不再散落在建筑装配代码里。
     */
    addTrack(track: CargoTrack): void {
        if (this.trackCount >= this.capacity) {
            throw new Error(
                `Cargos 容量不足：capacity=${this.capacity}，` +
                    "容量必须按「可能产生货物的建筑数」预留"
            );
        }

        const i = this.trackCount;

        if (track.matrix !== undefined) {
            this.setMatrixAt(i, track.matrix);
            this.setCargoSurfaceNormalsAt(i, LOCAL_UP, LOCAL_UP);
            this.disableCargoCurveAt(i);
        } else if (track.start !== undefined && track.end !== undefined) {
            // 先求朝向再补平移：Matrix4.lookAt 只写旋转部分，平移要单独落位
            const m = this.trackMatrix
                .identity()
                .lookAt(track.start, track.end, track.up ?? WORLD_UP);
            m.setPosition(track.start);
            this.setMatrixAt(i, m);

            // 节点法线是世界方向；换算到实例局部空间后，两端仍保持同一世界姿态。
            m.extractBasis(this.basisX, this.basisY, this.basisZ);
            const instanceUp = track.up ?? WORLD_UP;
            this.localize(this.localUpStart, track.startUp ?? instanceUp);
            this.localize(this.localUpEnd, track.endUp ?? instanceUp);
            this.setCargoSurfaceNormalsAt(i, this.localUpStart, this.localUpEnd);

            // 三次 Bézier：P0 = 实例原点，P3 = 段终点；两端手柄沿共享节点切线。
            // 相邻段在同一节点给同一条切线，曲线在接缝处的位置 / 切线因此连续。
            const delta = this.curveChordPoint.subVectors(
                track.end,
                track.start
            );
            const chordLength = delta.length();
            const handle = chordLength / 3;
            const chordDir = this.curveChordDir.copy(delta).normalize();
            const startForward = track.startForward ?? chordDir;
            const endForward = track.endForward ?? chordDir;

            const c1 = this.localize(
                this.curveControl1,
                startForward
            ).multiplyScalar(handle);
            const endLocal = this.localize(this.curveEndLocal, delta);
            const c2 = this.localize(this.curveControl2, endForward)
                .multiplyScalar(-handle)
                .add(endLocal);

            // 法向补偿预算：曲线相对弦线的向内偏离与手柄长度成正比，
            // 超出预算就等比缩短两个手柄。端点切线方向不变，连续性不受影响。
            const sag = this.measureCurveSag(c1, c2, endLocal);
            if (sag > CARGO_CURVE_LIFT_BUDGET) {
                const scale = CARGO_CURVE_LIFT_BUDGET / sag;
                c1.multiplyScalar(scale);
                c2.sub(endLocal).multiplyScalar(scale).add(endLocal);
            }
            this.setCargoCurveAt(i, c1, c2, endLocal);
            // 竖直堆叠段：位置 / 切线同一条曲线，但承托面法线要在段内翻面过渡
            if (track.vertical) {
                this.pathArray()[i * 3 + Cargos.PATH_CURVE] = 2;
            }
        } else {
            throw new Error(
                "addTrack 需要 matrix，或同时给 start + end（可选 up）"
            );
        }

        this.setColorAt(i, track.color ?? CARGO_COLOR);
        this.setCargoDistanceAt(i, track.distance);
        this.setCargoFadeAt(i, track.fadeIn ?? 0, track.fadeOut ?? 0);
        this.setCargoLiftAt(i, track.lift ?? 0);

        this.trackCount += 1;
    }

    /**
     * 构建期收尾：裁到实际写入数，并标记所有逐实例属性需要上传。
     *
     * 没有货物时把 `count` 置 0（而不是保留容量），否则全零矩阵的实例会堆在原点。
     */
    finish(): void {
        this.count = this.trackCount;
        this.instanceMatrix.needsUpdate = true;
        if (this.instanceColor !== null) this.instanceColor.needsUpdate = true;
        this.geometry.cargoPath.needsUpdate = true;
        this.geometry.cargoFade.needsUpdate = true;
        this.geometry.cargoUpStart.needsUpdate = true;
        this.geometry.cargoUpEnd.needsUpdate = true;
        this.geometry.cargoCurveControl1.needsUpdate = true;
        this.geometry.cargoCurveControl2.needsUpdate = true;
        this.geometry.cargoCurveEnd.needsUpdate = true;
    }

    /** 实际货物数量（`finish()` 之后的 `count` 同值，供 stats 使用） */
    public get cargoCount(): number {
        return this.trackCount;
    }

    /**
     * 推进相位并写 uniform，返回 0..1 的相位。
     *
     * 相位是**货物系统的单一来源**：条带 / 横梁的箭头直接复用返回值，
     * 因此「箭头与货物同向同速」不依赖调用方各自再算一遍时间。
     */
    tick(timeMs: number, periodMs: number = CARGO_PERIOD_MS): number {
        const progress = periodMs > 0 ? (timeMs % periodMs) / periodMs : 0;
        this.cargoMove = progress;
        return progress;
    }

    public get cargoMove() {
        return this.material.cargoMoveUniform.value;
    }
    public set cargoMove(v) {
        this.material.cargoMoveUniform.value = v;
    }
}
