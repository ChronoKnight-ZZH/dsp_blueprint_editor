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
 * 一个完整动画周期（毫秒）：一条传送带格 / 一根分拣器横梁走完一次。
 *
 * 相位由 `Cargos.tick()` 自持，条带与横梁的箭头复用同一个返回值，
 * 因此「箭头与货物同向同速」不依赖调用方各自乘一遍时间。
 */
export const CARGO_PERIOD_MS = 1000;

class CargoGeometry extends BoxGeometry {
    /** 逐实例滑动距离（条带 = 段长，分拣器 = 臂长） */
    cargoDistance: InstancedBufferAttribute;

    /** 带身顶面两端的承托面法线（实例局部空间） */
    cargoUpStart: InstancedBufferAttribute;
    cargoUpEnd: InstancedBufferAttribute;

    /**
     * 逐实例两端淡入 / 淡出宽度 `(fadeIn, fadeOut)`（`cargoMove` 单位，0..0.5；0 = 该端不淡出）。
     *
     * **必须按端点给，不能两端同时给**：所有货物共用一个 `cargoMove`，若每段两端都缩到 0，
     * 整条线上的货物会每秒同时消失再长回来（闪烁）。条带只在「链条断掉」的端点淡出：
     * 线路起点（无入边）淡入、线路终点（无出边）淡出，中段两端都是 0 —— 相邻段的货物在
     * 节点处交接，本来就无缝。分拣器是单件抓放，两端都给 0.15。
     */
    cargoFade: InstancedBufferAttribute;

    /**
     * 逐实例垂直抬升（世界单位，沿**当前承托面法线** = `cargoPose` 的 up）。
     *
     * 条带给「ribbon 顶面 + `CARGO_LIFT_ABOVE_SURFACE`」，分拣器给 0 —— 它的
     * 高度预算已经写进实例矩阵，不能再抬一次。
     *
     * 抬升方向与底面法线同一个来源：节点处前后两段共用同一条法线，货物中心
     * 不会在接缝处沿两条不同法线各抬一次而跳变。
     */
    cargoLift: InstancedBufferAttribute;

    constructor(count: number) {
        super(CARGO_SIZE, CARGO_SIZE, CARGO_SIZE);
        this.cargoDistance = new InstancedBufferAttribute(
            new Float32Array(count),
            1
        );
        this.setAttribute("cargoDistance", this.cargoDistance);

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

        this.cargoFade = new InstancedBufferAttribute(
            new Float32Array(count * 2),
            2
        );
        this.setAttribute("aCargoFade", this.cargoFade);
        this.cargoLift = new InstancedBufferAttribute(
            new Float32Array(count),
            1
        );
        this.setAttribute("aCargoLift", this.cargoLift);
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
                `attribute float cargoDistance;
attribute vec3 aCargoUpStart; // 带身顶面起点法线（实例局部空间）
attribute vec3 aCargoUpEnd;   // 带身顶面终点法线（实例局部空间）
attribute vec2 aCargoFade;  // (fadeIn, fadeOut)：两端各自的淡出宽度，0 = 该端不淡出
attribute float aCargoLift; // 垂直抬升（沿当前承托面法线：条带贴承托面顶，分拣器 0）
uniform float cargoMove;

#include <common>

// 货物在 cargoMove 处的局部姿态（叠在实例矩阵之上的刚性旋转）。
// up 与带身顶面共用两端节点 frame 的法线，避免沿相邻路线平均方向掰弯姿态。
mat3 cargoPose(float m) {
    vec3 up = mix(aCargoUpStart, aCargoUpEnd, m);
    float upLen = length(up);
    // 退化兜底：退回实例自身的上方向（局部 +y）
    up = upLen > 1e-4 ? up / upLen : vec3(0.0, 1.0, 0.0);
    vec3 chord = vec3(0.0, 0.0, -1.0);
    vec3 fwd = chord - up * dot(chord, up);
    float fwdLen = length(fwd);
    // 法线几乎与弦向平行（异常数据）：退回局部 -z，避免 NaN
    fwd = fwdLen > 1e-4 ? fwd / fwdLen : chord;
    return mat3(cross(fwd, up), up, -fwd);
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
localPos.y += aCargoLift;

// 立方体整体刚性旋转（转角不逐顶点弯折），中心沿弦向滑行（局部 -z = 段方向）。
transformed = pose * localPos;
transformed.z -= cargoMove * cargoDistance;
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
  * 条带还可以给**两端承托面法线**（`startUp` / `endUp`）；它们描述节点处带面姿态，
  * 相邻段在同一节点上必须给同一组法线。省略时使用 `up`（平地直段）。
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

    constructor(count: number) {
        super(new CargoGeometry(count), new CargoMaterial(), count);
        this.capacity = count;
    }

    setCargoDistanceAt(i: number, d: number) {
        (this.geometry.cargoDistance.array as Float32Array)[i] = d;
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
        (this.geometry.cargoLift.array as Float32Array)[i] = lift;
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
     * - 条带：给 `start` / `end` / `up`，内部用 `lookAt` 求弦向姿态（局部 -z 指向终点，
     *   与着色器的 `transformed.z -= cargoMove * distance` 一致），并提供两端带面法线；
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
        this.geometry.cargoDistance.needsUpdate = true;
        this.geometry.cargoFade.needsUpdate = true;
        this.geometry.cargoLift.needsUpdate = true;
        this.geometry.cargoUpStart.needsUpdate = true;
        this.geometry.cargoUpEnd.needsUpdate = true;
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
