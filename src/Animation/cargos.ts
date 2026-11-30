import {
    BoxGeometry,
    BufferAttribute,
    BufferGeometry,
    Color,
    Float32BufferAttribute,
    InstancedBufferAttribute,
    InstancedMesh,
    Matrix4,
    MeshLambertMaterial,
    Vector3,
    WebGLProgramParametersWithUniforms,
    WebGLRenderer,
} from "three";

import {
    MAX_CARGO_STACK,
    resolveCargoAppearance,
} from "./cargo-config";

import type {
    CargoAppearanceConfig,
    ResolvedCargoAppearance,
} from "./cargo-types";

/**
 * 货物立方体的边长（世界单位）。
 *
 * 单点定义：`CargoGeometry` 用它构造几何，承托面一侧（条带 ribbon、分拣器横梁）
 * 的抬升预算由各自的常量从这里推导，必须一致，否则货物会压到承托面上。
 *
 * 堆叠后每层仍是这个边长，整体高度 = CARGO_SIZE * stack。
 */
export const CARGO_SIZE = 0.3;

/**
 * 货物颜色：高亮度暖色（浅米白）。
 *
 * 与 cargo-config.ts 的 DEFAULT_CARGO_COLOR 同值（0xf5e6c8）。
 * 直接用数值常量解耦 ESM 循环依赖；注释负责对齐，任何一处改动都要同步另一处。
 */
export const CARGO_COLOR = new Color(0xf5e6c8);

/** 条带货物的端点淡出宽度（`cargoMove` 单位，0..0.5） */
export const CARGO_FADE = 0.06;

/** 货物底面与承托面之间的视觉间隙（世界单位） */
export const CARGO_GAP = 0.02;

/**
 * 货物中心相对「承托面顶面」的抬升（世界单位）= 立方体半高 + 视觉间隙。
 *
 * 注意：堆叠只影响几何高度，不影响这个常量。
 * 调用方仍按第一层中心计算承托面高度。
 */
export const CARGO_LIFT_ABOVE_SURFACE = CARGO_SIZE / 2 + CARGO_GAP;

/** 曲线在坡口处允许的最大法向补偿（世界单位） */
export const CARGO_CURVE_LIFT_BUDGET = CARGO_GAP * 2;

/** 竖直堆叠段两端的「翻面」过渡占比（`cargoMove` 单位，0..0.5） */
export const CARGO_VERTICAL_TIP = 0.5;

/** 一个完整动画周期（毫秒） */
export const CARGO_PERIOD_MS = 1000;
/**
 * 全局默认外观覆盖（快速体验开关）。
 *
 * 未设置时，`addTrack` 对未传 `appearance` 的轨迹使用完整默认外观
 * （米白 / 单层 / solid / 无图标 / 无箭头），与改造前行为一致。
 *
 * 设置后，所有未传 `appearance` 的轨迹都改用这个配置。
 * 用途：不改动任何建筑调用代码，一行开启堆叠 / 颜色 / 箭头体验。
 *
 * 存 `ResolvedCargoAppearance` 而不是原始 config，是为了让 `addTrack`
 * 在热路径上少一次 `resolveCargoAppearance` 调用；颜色对象只读，
 * 被 `setColorAt` 复制进 `instanceColor`，不会泄漏引用。
 */
let globalResolvedAppearance: ResolvedCargoAppearance | undefined;

/**
 * 设置全局默认外观（快速体验入口）。
 *
 * 示例：
 *   setGlobalCargoAppearance({ stack: 4, color: 0x397eb5, arrows: 3 });
 *   // 此后所有 addTrack({ start, end, distance }) 都自动堆叠 4 层、蓝色、每侧 3 个箭头
 *
 * 传 `undefined` / `null` 恢复改造前行为。
 *
 * 作用范围：
 *   - 对本函数调用**之后** `addTrack` 的轨迹立即生效；
 *   - 对已经 `finish()` 的实例，需要再调一次 `cargos.applyGlobalAppearanceToAll()`。
 *
 * 注意：`material` / `icon` / `arrows` 字段会被解析并保存，但当前阶段
 * 只呈现 `stack` 与 `color`：材质需要按类型拆批次，图标 / 箭头需要独立
 * Renderer（见实施方案第 7～9 节），它们接入后不需要再改调用方。
 */
export function setGlobalCargoAppearance(
    config?: CargoAppearanceConfig | null
): void {
    globalResolvedAppearance = config
        ? resolveCargoAppearance(config)
        : undefined;
}

/**
 * 未设置全局外观时的默认解析结果。
 *
 * 缓存成模块级常量，避免每条 `addTrack` 都 `new Color`：
 * 大场景（上万货物）重建时这是几万次不必要的分配。
 * `setColorAt` 会复制颜色分量，共享这个实例是安全的。
 */
const DEFAULT_APPEARANCE = resolveCargoAppearance();

/** 清除全局默认外观，恢复改造前行为 */
export function clearGlobalCargoAppearance(): void {
    globalResolvedAppearance = undefined;
}

/** 读取当前全局默认外观（已解析）；未设置时返回 undefined */
export function getGlobalCargoAppearance():
    | ResolvedCargoAppearance
    | undefined {
    return globalResolvedAppearance;
}

/**
 * 货物几何：MAX_CARGO_STACK 层独立立方体合并为一个 BufferGeometry。
 *
 * 与旧实现的区别：
 *   1. 旧版 extends BoxGeometry（单层），新版 extends BufferGeometry；
 *   2. 每层仍保留独立的 position / normal / uv，层间边界清晰；
 *   3. 新增逐顶点属性 `aCargoLayer`（层号 0..MAX_CARGO_STACK-1），
 *      片元着色器据此丢弃超过 `aCargoStack` 的层；
 *   4. `aCargoStack`（逐实例堆叠层数）合并进 `aCargoPath` 的 w 分量，
 *      避免超过 WebGL 16 个顶点属性槽的上限。
 *
 * 属性槽位账（MAX_VERTEX_ATTRIBS = 16）：
 *   顶点属性：position / normal / uv / aCargoLayer          = 4
 *   实例属性：instanceMatrix(占 4 槽) / instanceColor(1)
 *             / aCargoPath(1) / aCargoUpStart(1) / aCargoUpEnd(1)
 *             / aCargoCurveControl1(1) / aCargoCurveControl2(1)
 *             / aCargoCurveEnd(1) / aCargoFade(1)            = 12
 *   合计 16，正好卡线。任何新增逐实例 vec 属性都需要先合并或压缩。
 */
class CargoGeometry extends BufferGeometry {
    /**
     * 逐实例 vec4：(段长, 抬升, 曲线模式, 堆叠层数)
     *
     * - x = 段长（分拣器 = 臂长；条带直线回退分支也用它）
     * - y = 垂直抬升（沿当前承托面法线）
     * - z = 曲线模式（0 = 直线，1 = 三次 Bézier，2 = 竖直堆叠段）
     * - w = 堆叠层数（1..MAX_CARGO_STACK）
     *
     * 把 stack 放进 vec4 的 w 分量是为了控制属性槽数量：
     * 单独加一个 aCargoStack 会超出 16 槽上限，着色器链接失败时
     * 整批货物会一个都画不出来。
     */
    cargoPath: InstancedBufferAttribute;

    /** 带身顶面两端的承托面法线（实例局部空间） */
    cargoUpStart: InstancedBufferAttribute;
    cargoUpEnd: InstancedBufferAttribute;

    /** 三次 Bézier 轨迹（实例局部空间）：控制点 1 / 控制点 2 / 终点 */
    cargoCurveControl1: InstancedBufferAttribute;
    cargoCurveControl2: InstancedBufferAttribute;
    cargoCurveEnd: InstancedBufferAttribute;

    /** 逐实例两端淡入 / 淡出宽度 `(fadeIn, fadeOut)`（`cargoMove` 单位，0..0.5） */
    cargoFade: InstancedBufferAttribute;

    constructor(count: number) {
        super();

        const positions: number[] = [];
        const normals: number[] = [];
        const uvs: number[] = [];
        const layers: number[] = [];

        // 每层是一个独立的 BoxGeometry，合并后层与层之间保留六个面
        for (let layer = 0; layer < MAX_CARGO_STACK; layer++) {
            const box = new BoxGeometry(
                CARGO_SIZE,
                CARGO_SIZE,
                CARGO_SIZE
            ).toNonIndexed();

            const position = box.getAttribute("position") as BufferAttribute;
            const normal = box.getAttribute("normal") as BufferAttribute;
            const uv = box.getAttribute("uv") as BufferAttribute;

            for (let i = 0; i < position.count; i++) {
                positions.push(
                    position.getX(i),
                    position.getY(i) + layer * CARGO_SIZE,
                    position.getZ(i)
                );
                normals.push(
                    normal.getX(i),
                    normal.getY(i),
                    normal.getZ(i)
                );
                uvs.push(uv.getX(i), uv.getY(i));
                layers.push(layer);
            }

            box.dispose();
        }

        this.setAttribute(
            "position",
            new Float32BufferAttribute(positions, 3)
        );
        this.setAttribute(
            "normal",
            new Float32BufferAttribute(normals, 3)
        );
        this.setAttribute(
            "uv",
            new Float32BufferAttribute(uvs, 2)
        );
        this.setAttribute(
            "aCargoLayer",
            new Float32BufferAttribute(layers, 1)
        );

        this.cargoPath = new InstancedBufferAttribute(
            new Float32Array(count * 4),
            4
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

        // 四层合并后 boundingBox / boundingSphere 必须重算，
        // 否则相机视锥剔除仍按单层高度判断，高层货物会被错误剔除。
        this.computeBoundingBox();
        this.computeBoundingSphere();
    }

    /** 写第 i 个实例的堆叠层数（合并进 aCargoPath.w） */
    setStackAt(index: number, stack: number) {
        this.cargoPath.array[index * 4 + 3] = stack;
    }

    /** 读第 i 个实例的堆叠层数（供测试与调试读取） */
    getStackAt(index: number): number {
        return this.cargoPath.array[index * 4 + 3];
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
                `attribute vec4 aCargoPath;   // (段长, 抬升, 曲线开关, 堆叠层数)
attribute vec3 aCargoUpStart; // 带身顶面起点法线（实例局部空间）
attribute vec3 aCargoUpEnd;   // 带身顶面终点法线（实例局部空间）
attribute vec3 aCargoCurveControl1; // 三次 Bézier 控制点 1（实例局部空间）
attribute vec3 aCargoCurveControl2; // 三次 Bézier 控制点 2
attribute vec3 aCargoCurveEnd;      // 三次 Bézier 终点
attribute vec2 aCargoFade;  // (fadeIn, fadeOut)：两端各自的淡出宽度，0 = 该端不淡出
attribute float aCargoLayer; // 逐顶点：层号 0..MAX_CARGO_STACK-1
uniform float cargoMove;
varying float vCargoLayerVisible; // 传给片元：当前顶点所在层是否可见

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
vec3 cargoPathPosition(float m, vec3 up) {
    if (aCargoPath.z < 0.5) return vec3(0.0, 0.0, -m * aCargoPath.x);
    vec3 p = cargoCurvePosition(m);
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
vec3 cargoUpAt(float m) {
    if (aCargoPath.z > 1.5) {
        vec3 wall = vec3(0.0, 1.0, 0.0);
        float head = 1.0 - smoothstep(0.0, ${CARGO_VERTICAL_TIP.toFixed(2)}, m);
        float tail = smoothstep(${(1 - CARGO_VERTICAL_TIP).toFixed(2)}, 1.0, m);
        float mid = max(0.0, 1.0 - head - tail);
        vec3 up = aCargoUpStart * head + wall * mid + aCargoUpEnd * tail;
        float len = length(up);
        return len > 1e-4 ? up / len : wall;
    }
    vec3 up = mix(aCargoUpStart, aCargoUpEnd, cargoPathAlong(m));
    float upLen = length(up);
    return upLen > 1e-4 ? up / upLen : vec3(0.0, 1.0, 0.0);
}

// 货物在 cargoMove 处的局部姿态（叠在实例矩阵之上的刚性旋转）。
mat3 cargoPose(float m) {
    vec3 up = cargoUpAt(m);
    vec3 tangent = cargoPathTangent(m);
    vec3 fwd = tangent - up * dot(tangent, up);
    float fwdLen = length(fwd);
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
// 层可见性：aCargoPath.w 是堆叠层数，aCargoLayer 是当前顶点所属层。
// 这里只算一个 0/1 标志，实际丢弃在片元着色器里做 —— 顶点着色器不能 discard。
// 注意：step(aCargoLayer, stack - 1.0) 在 stack = 1 时只让第 0 层可见。
vCargoLayerVisible = step(aCargoLayer, aCargoPath.w - 1.0);

// 端点「生成 / 消失」：只在**该端确实断链**时缩放。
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
transformed = pose * localPos + cargoPathPosition(cargoMove, pose[1]);
`
            );

        parameters.fragmentShader = parameters.fragmentShader
            .replace(
                "#include <common>",
                `#include <common>
varying float vCargoLayerVisible;`
            )
            .replace(
                "#include <clipping_planes_fragment>",
                `#include <clipping_planes_fragment>
// 层可见性裁切：放在 main 最前面，被裁掉的层不会进入后续光照计算。
// 用 discard 而不是 discard + 透明混合，是为了保留 early-Z，避免
// 多层堆叠在远处重叠时的 overdraw。
if (vCargoLayerVisible < 0.5) {
    discard;
}`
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
 * 外观（图标 / 颜色 / 箭头 / 堆叠 / 材质）通过 `appearance` 传入；
 * 不传时使用默认外观，与旧版行为完全一致。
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
     */
    startForward?: Vector3;
    /** 条带：终点的运输切线（世界）；省略 = start→end 弦向 */
    endForward?: Vector3;
    /**
     * 条带：该段是否为「竖直堆叠段」（同格仅 z 变化）。
     */
    vertical?: boolean;
    /** 分拣器：已算好的姿态矩阵，与 `start`/`end` 二选一 */
    matrix?: Matrix4;
    /** 滑行距离：条带 = 段长，分拣器 = 臂长 */
    distance: number;
    /**
     * 逐实例颜色；省略 = 外观配置中的颜色（默认 CARGO_COLOR）。
     *
     * 保留这个字段是为了兼容旧调用方：旧代码里 `color: new Color(...)`
     * 的写法仍然有效，且优先级高于 appearance.color。
     */
    color?: Color;
    /**
     * 起点淡入宽度（`cargoMove` 单位）；省略 = 0。
     */
    fadeIn?: number;
    /**
     * 终点淡出宽度（`cargoMove` 单位）；省略 = 0。
     */
    fadeOut?: number;
    /** 垂直抬升（沿当前承托面法线）；省略 = 0 */
    lift?: number;
    /**
     * 货物外观配置。不传时使用默认外观（米白 / 单层 / 无图标 / 无箭头 / solid）。
     *
     * 非法字段逐项回退；整体非法时回退到完整默认配置。
     */
    appearance?: CargoAppearanceConfig;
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

        // 顶点位置由顶点着色器根据 aCargoPath 决定，Three.js 的默认视锥剔除
        // 只认几何 boundingSphere，会误判。整批货物要么全画要么全不画，
        // 场景规模由调用方控制（容量按建筑数预留），这里统一关掉剔除。
        this.frustumCulled = false;
    }

    /** 逐实例标量在 `aCargoPath`（vec4）里的分量下标 */
    private static readonly PATH_DISTANCE = 0;
    private static readonly PATH_LIFT = 1;
    private static readonly PATH_CURVE = 2;
    private static readonly PATH_STACK = 3;

    /** aCargoPath 现在是 vec4：stride = 4 */
    private pathArray(): Float32Array {
        return this.geometry.cargoPath.array as Float32Array;
    }

    setCargoDistanceAt(i: number, d: number) {
        this.pathArray()[i * 4 + Cargos.PATH_DISTANCE] = d;
    }

    /** 第 i 个货物的段长 / 臂长（供测试与调试读取） */
    getCargoDistanceAt(i: number): number {
        return this.pathArray()[i * 4 + Cargos.PATH_DISTANCE];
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
     */
    setCargoFadeAt(i: number, fadeIn: number, fadeOut: number) {
        const a = this.geometry.cargoFade.array as Float32Array;
        a[i * 2] = fadeIn;
        a[i * 2 + 1] = fadeOut;
    }

    /**
     * 写第 i 个货物的垂直抬升（沿当前姿态的法线，世界单位；0 = 不抬升）。
     */
    setCargoLiftAt(i: number, lift: number) {
        this.pathArray()[i * 4 + Cargos.PATH_LIFT] = lift;
    }

    /** 第 i 个货物的抬升（供测试与调试读取） */
    getCargoLiftAt(i: number): number {
        return this.pathArray()[i * 4 + Cargos.PATH_LIFT];
    }

    /**
     * 写第 i 个货物的堆叠层数（1..MAX_CARGO_STACK）。
     *
     * 只改逐实例数据，不改几何：几何始终是 MAX_CARGO_STACK 层，
     * 片元着色器按 `aCargoLayer < stack` 丢弃多余层。
     */
    setCargoStackAt(i: number, stack: number) {
        this.geometry.setStackAt(i, stack);
    }

    /** 第 i 个货物的堆叠层数（供测试与调试读取） */
    getCargoStackAt(i: number): number {
        return this.geometry.getStackAt(i);
    }

    /**
     * 写第 i 个货物的三次 Bézier 轨迹（实例局部空间）并打开曲线分支。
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
        this.pathArray()[i * 4 + Cargos.PATH_CURVE] = 1;
    }

    /** 第 i 个货物是否走 Bézier 分支 */
    isCargoCurveEnabledAt(i: number): boolean {
        return this.pathArray()[i * 4 + Cargos.PATH_CURVE] > 0.5;
    }

    /** 第 i 个货物是否为竖直堆叠段（up 在段内翻面过渡，供测试与调试读取） */
    isCargoVerticalAt(i: number): boolean {
        return this.pathArray()[i * 4 + Cargos.PATH_CURVE] > 1.5;
    }

    /** 分拣器（matrix 分支）显式关闭曲线，避免复用实例时残留旧轨迹 */
    private disableCargoCurveAt(i: number) {
        this.pathArray()[i * 4 + Cargos.PATH_CURVE] = 0;
    }

    /**
     * 采样曲线相对弦线的最大垂直偏离（沿承托面法线，世界单位）。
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
     * 外观通过 `track.appearance` 传入；不传时使用默认外观，
     * 旧的 `addTrack({ start, end, distance })` 调用完全兼容。
     */
    addTrack(track: CargoTrack): void {
        if (this.trackCount >= this.capacity) {
            throw new Error(
                `Cargos 容量不足：capacity=${this.capacity}，` +
                    "容量必须按「可能产生货物的建筑数」预留"
            );
        }

        const i = this.trackCount;

        // 外观解析：轨迹自带 > 全局覆盖 > 完整默认
        const appearance = track.appearance
            ? resolveCargoAppearance(track.appearance)
            : globalResolvedAppearance ?? DEFAULT_APPEARANCE;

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
                this.pathArray()[i * 4 + Cargos.PATH_CURVE] = 2;
            }
        } else {
            throw new Error(
                "addTrack 需要 matrix，或同时给 start + end（可选 up）"
            );
        }

        // 颜色：track.color（旧接口）优先，否则用 appearance.color（已解析）
        this.setColorAt(i, track.color ?? appearance.color);

        // 堆叠：写入 aCargoPath.w，由片元着色器逐层丢弃
        this.setCargoStackAt(i, appearance.stack);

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

    /**
     * 把所有货物重新应用全局外观（覆盖现有堆叠 / 颜色）。
     *
     * 用于在运行时切换体验效果：已经 `finish()` 的 Cargos 实例也可以通过它
     * 一次性重写所有货物的堆叠层数和颜色，不需要重建实例、不需要重新
     * `addTrack`。
     *
     * 未设置全局外观时直接返回，不产生任何写操作。
     *
     * 作用范围：
     *   - 只改堆叠层数、颜色；
     *   - 不改材质（材质在构造时已经挂到 InstancedMesh 上）；
     *   - 不改图标 / 箭头（当前阶段尚未接入对应 Renderer，接入后在那侧同步）。
     */
    applyGlobalAppearanceToAll(): void {
        if (!globalResolvedAppearance) return;

        const color = globalResolvedAppearance.color;
        const stack = globalResolvedAppearance.stack;

        for (let i = 0; i < this.trackCount; i++) {
            this.setColorAt(i, color);
            this.setCargoStackAt(i, stack);
        }

        if (this.instanceColor !== null) {
            this.instanceColor.needsUpdate = true;
        }
        this.geometry.cargoPath.needsUpdate = true;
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