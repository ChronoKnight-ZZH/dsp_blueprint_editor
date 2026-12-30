import {
    BoxGeometry,
    BufferGeometry,
    Color,
    DynamicDrawUsage,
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
import {
    CARGO_MOTION_GLSL,
    CARGO_INSERTER_MODE,
    CARGO_NATIVE_INSERTER_MODE,
    CARGO_VERTICAL_TIP,
    createCargoLutUniforms,
    enableCargoMotionLut,
    updateCargoLutTexture,
} from "./cargo-motion";
import { CargoArrowMesh, CargoIconMesh } from "./cargo-decor";
import { INSERTER_BEAM_WIDTH } from "./inserter";

import type { CargoAppearanceConfig } from "./cargo-types";
import { IconTexture } from "@/icon/iconTexture";

/**
 * 货物立方体的边长（世界单位）。
 *
 * 公式：分拣器横梁宽度 × 0.9 —— 货物立在横梁上时两侧各留 5% 的边距，
 * 横梁加宽 / 收窄时货物自动跟随，不会顶到横梁边沿。
 *
 * 单点定义：`CargoGeometry` 用它构造几何，承托面一侧（条带 ribbon、分拣器横梁）
 * 的抬升预算由各自的常量从这里推导，必须一致，否则货物会压到承托面上。
 *
 * 堆叠时每层高度是 `CARGO_LAYER_HEIGHT`（= 边长的 1/4），宽度 / 进深仍是
 * 这个边长；4 层堆叠后的整体高度正好回到边长。
 */
export const CARGO_SIZE = INSERTER_BEAM_WIDTH * 0.9;

/** 单层堆叠立方体的高度（原货物高度的 1/4） */
export const CARGO_LAYER_HEIGHT = CARGO_SIZE / MAX_CARGO_STACK;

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
 * 视锥包围球的额外余量（世界单位）。
 *
 * 覆盖曲线弧度、垂直抬升、堆叠高度等零星外扩，避免球体算得过紧后
 * 在画面边缘把整批货物错误剔除。
 */
const CARGO_BOUNDS_MARGIN = CARGO_SIZE * 0.5;

/**
 * 货物中心相对「承托面顶面」的抬升（世界单位）= 单层半高 + 视觉间隙。
 *
 * 新版几何仍然是「底面固定在 -CARGO_LAYER_HEIGHT/2」，顶点着色器按堆叠
 * 层数向上生长；因此实例原点（几何中心）在 n 层时位于相对底面
 * (n-1)*CARGO_LAYER_HEIGHT/2 处，但底面始终贴住同一条基准线。
 * 与旧的「第 0 层中心在实例原点」等价，承托面预算无需改动。
 */
export const CARGO_LIFT_ABOVE_SURFACE =
    CARGO_LAYER_HEIGHT / 2 + CARGO_GAP;

/** 曲线在坡口处允许的最大法向补偿（世界单位） */
export const CARGO_CURVE_LIFT_BUDGET = CARGO_GAP * 2;

/**
 * 层间分割线：占单层高度的比例。
 *
 * 层底到 `CARGO_SEAM_DARK_EDGE` 保持最暗，再淡出到 `CARGO_SEAM_FADE_EDGE`，
 * 形成一条贴着层缝的水平暗线；数值按层高归一化，与货物尺寸 / 缩放无关。
 */
const CARGO_SEAM_DARK_EDGE = 0.08;
const CARGO_SEAM_FADE_EDGE = 0.2;

/** 分割线的最大压暗比例（0.5 = 最暗处亮度减半，只压暗不换色） */
const CARGO_SEAM_DARKEN = 0.5;

/** 竖直堆叠段两端的「翻面」过渡占比（`cargoMove` 单位，0..0.5） */
export { CARGO_VERTICAL_TIP };

/** 一个完整动画周期（毫秒） */
export const CARGO_PERIOD_MS = 1000;

/**
 * 未传 `appearance` 时的默认解析结果。
 *
 * 缓存成模块级常量，避免每条 `addTrack` 都 `new Color`：
 * 大场景（上万货物）重建时这是几万次不必要的分配。
 * `setColorAt` 会复制颜色分量，共享这个实例是安全的。
 */
const DEFAULT_APPEARANCE = resolveCargoAppearance();

/**
 * 货物几何：单个连续长方体。
 *
 * 与旧实现的区别：
 *   1. 旧版按 `MAX_CARGO_STACK` 循环合并多层 `BoxGeometry`，每层 36 顶点；
 *      新版只有一个 `BoxGeometry(CARGO_SIZE, CARGO_SIZE, CARGO_SIZE)`，
 *      顶点数从最多 144 降到 36。
 *   2. 删除逐顶点属性 `aCargoLayer` 和片元端的层可见性 discard。
 *   3. 堆叠层数仍写入 `aCargoPath.w`：顶点着色器按它缩放高度并把底面
 *      固定回旧版的 `-CARGO_LAYER_HEIGHT/2`，片元着色器按层坐标画分割线。
 *
 * 属性槽位账（MAX_VERTEX_ATTRIBS = 16）：
 *   顶点属性：position / normal / uv                       = 3
 *   实例属性：instanceMatrix(占 4 槽) / instanceColor(1)
 *             / aCargoPath(1) / aCargoUpStart(1) / aCargoUpEnd(1)
 *             / aCargoCurveControl1(1) / aCargoCurveControl2(1)
 *             / aCargoCurveEnd(1) / aCargoFade(1)            = 12
 *   合计 15，留出 1 槽余量。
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

        // 单个完整高度的长方体：宽度 / 进深 = CARGO_SIZE，高度 = CARGO_SIZE。
        // 顶点着色器按 aCargoPath.w 在 y 方向缩放，并把底面固定在
        // -CARGO_LAYER_HEIGHT/2（旧版四层几何的底面位置）。
        const box = new BoxGeometry(
            CARGO_SIZE,
            CARGO_SIZE,
            CARGO_SIZE
        ).toNonIndexed();

        this.setAttribute(
            "position",
            box.getAttribute("position")
        );
        this.setAttribute(
            "normal",
            box.getAttribute("normal")
        );
        this.setAttribute(
            "uv",
            box.getAttribute("uv")
        );

        box.dispose();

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

        // 顶点着色器会在 y 方向把顶点推到 [-CARGO_LAYER_HEIGHT/2, 7*L/2]
        // 之外，但几何包围盒只需覆盖基础盒体；`finish()` 会在
        // `boundingSphere.radius` 上追加 `maxTrackLength + CARGO_SIZE + 余量`
        // 覆盖所有外扩。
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
    readonly cargoLutUniforms = createCargoLutUniforms();

    // this overrides base class method
    onBeforeCompile(
        parameters: WebGLProgramParametersWithUniforms,
        renderer: WebGLRenderer
    ) {
        enableCargoMotionLut(parameters, renderer);

        parameters.vertexShader = parameters.vertexShader
            .replace(
                "#include <common>",
                `#include <common>
${CARGO_MOTION_GLSL}
varying float vCargoLayerCoord; // 0 = 货物底面，cargoStack = 顶面
varying float vCargoStackV;     // 堆叠层数（用于排除顶层边界）
varying float vCargoSide;       // 1 = 侧面，0 = 顶面 / 底面`
            )
            .replace(
                "#include <beginnormal_vertex>",
                `#include <beginnormal_vertex>
// 统一运动采样：法线与顶点位置共用同一份姿态 / 路径偏移，
// 每个主体顶点只执行一次曲线参数、切线与运输法线计算。
// LUT 路径用实例下标取烘焙行；解析兜底用不到这个行号。
#ifdef USE_CARGO_LUT
float cargoLutRow = float(gl_InstanceID);
#else
float cargoLutRow = 0.0;
#endif
mat3 cargoPoseMatrix;
vec3 cargoPathOffset;
cargoMotionFrame(cargoTravelProgress(), cargoLutRow, cargoPoseMatrix, cargoPathOffset);

// 姿态旋转也要作用到法线：否则立方体倾斜了、光照还停在弦向上。
// 高度缩放是非均匀 y 缩放，但盒体法线全部轴对齐（±X / ±Y / ±Z），
// 非均匀缩放不改变其归一化方向，因此这里只做姿态旋转即可。
objectNormal = cargoPoseMatrix * objectNormal;`
            )
            .replace(
                "#include <skinning_vertex>",
                `#include <skinning_vertex>
// 堆叠：aCargoPath.w 是堆叠层数（1..MAX_CARGO_STACK），用于高度缩放与分割线。
// clamp 归一化异常输入（0 / 负数 / 超过上限 / 非整数），避免零高度或负高度几何。
float cargoStack = clamp(aCargoPath.w, 1.0, ${MAX_CARGO_STACK.toFixed(1)});
float cargoHeightScale = cargoStack / ${MAX_CARGO_STACK.toFixed(1)};

// 层坐标：0 = 货物底面，cargoStack = 顶面；侧面每跨过 1 就是一条层缝。
// position.y 是未缩放的几何坐标，底面在 -CARGO_SIZE/2，顶面在 +CARGO_SIZE/2。
vCargoLayerCoord =
    (position.y + ${(CARGO_SIZE * 0.5).toFixed(6)}) * cargoHeightScale
        / ${CARGO_LAYER_HEIGHT.toFixed(6)};
vCargoStackV = cargoStack;
// 侧面判定：用几何面法线的 y 分量（旋转前），避免顶面 / 底面误画层缝。
// normal 是原始 attribute，objectNormal 已在 beginnormal 里被姿态旋转，不能复用。
vCargoSide = 1.0 - step(0.5, abs(normal.y));

// 端点淡入淡出缩放与图标 / 箭头共用同一个函数。
float sizeScale = cargoSizeScale();

// 高度缩放 + 底面固定：
// 基础几何中心在原点，y ∈ [-S/2, +S/2]。
// 缩放后底面会随 heightScale 上下浮动；加一个偏移把底面钉回旧版
// 四层几何的底面位置 -CARGO_LAYER_HEIGHT/2，保证实例位置不变时
// 货物仍贴在承托面上（CARGO_LIFT_ABOVE_SURFACE 与调用方均不用改）。
//   offset = S/2 * heightScale - L/2
//   bottom = -S/2 * heightScale + offset = -L/2
//   top    = +S/2 * heightScale + offset = S*heightScale - L/2 = stack*L - L/2
vec3 localPos = position;
localPos.y = position.y * cargoHeightScale
    + (${(CARGO_SIZE * 0.5).toFixed(6)} * cargoHeightScale
        - ${(CARGO_LAYER_HEIGHT * 0.5).toFixed(6)});
localPos *= sizeScale;
localPos.y += aCargoPath.y;

// 位置：曲线（+ 法向补偿）；姿态：同一条曲线在 cargoMove 处的切线。
transformed = cargoPoseMatrix * localPos + cargoPathOffset;
`
            );

        parameters.fragmentShader = parameters.fragmentShader
            .replace(
                "#include <common>",
                `#include <common>
varying float vCargoLayerCoord;
varying float vCargoStackV;
varying float vCargoSide;`
            )
            .replace(
                "#include <color_fragment>",
                `#include <color_fragment>
// 层间分割线：基于「层坐标的小数部分」在每层底部画一条水平暗线，
// 不再依赖 aCargoLayer / 独立层几何。
// - fract 在层缝处为 0，向上淡出，与旧版层底线方向一致；
// - vCargoSide 排除顶面 / 底面；
// - floor 排除最底层底面（layer 0）和最顶层顶面（layer stack）。
float cargoLayerIndex = floor(vCargoLayerCoord);
float cargoLayerFrac = vCargoLayerCoord - cargoLayerIndex;
float cargoSeamMask = vCargoSide
    * step(0.5, cargoLayerIndex)
    * (1.0 - step(vCargoStackV - 0.5, cargoLayerIndex));
float cargoSeam = cargoSeamMask
    * (1.0 - smoothstep(${CARGO_SEAM_DARK_EDGE.toFixed(3)}, ${CARGO_SEAM_FADE_EDGE.toFixed(3)}, cargoLayerFrac));
diffuseColor.rgb *= 1.0 - ${CARGO_SEAM_DARKEN.toFixed(3)} * cargoSeam;`
            );

        parameters.uniforms.cargoMove = this.cargoMoveUniform;
        parameters.uniforms.uCargoLut = this.cargoLutUniforms.texture;
        parameters.uniforms.uCargoLutSize = this.cargoLutUniforms.size;
        parameters.uniforms.uCargoLutReady = this.cargoLutUniforms.ready;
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
    /** 分拣器的载货/空载往返周期，带段保持原有连续运输。 */
    inserter?: boolean;
    /** 真实分拣器货物的姿态由模型爪部驱动。 */
    nativeInserter?: boolean;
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
     * 货物外观配置。不传时使用默认外观（米白 / 全局层叠与箭头 / 无图标 / solid）。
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

    /** 所有轨迹里最长的滑行距离（`addTrack.distance` 的最大值），`finish()` 用它扩包围球 */
    private maxTrackLength = 0;

    /** 已写入的轨迹数（`finish()` 用它裁 `count`） */
    private trackCount = 0;

    /** 图标图集（由调用方注入；未注入时图标不显示） */
    private iconTexture: IconTexture | undefined;

    /** 逐实例图标 ID（`finish()` 时统一换成图集槽位） */
    private readonly iconIds: Int32Array;

    /** 逐实例图集槽位（0 = 不显示）；按**轨迹下标**保存，供测试 / 调试读取 */
    private readonly iconSlots: Int32Array;

    /** 逐实例每侧箭头数量（0 = 不显示）；按**轨迹下标**保存 */
    private readonly arrows: Uint8Array;
    /** 压缩后的装饰实例反查，用于随真实抓手同步矩阵。 */
    private readonly iconInstanceByTrack: Int32Array;
    private readonly arrowInstanceByTrack: Int32Array;

    /**
     * 顶面图标 / 左右箭头。`finish()` 会把不可见实例压缩掉，
     * 因此装饰拥有自己的实例矩阵与运动属性，不再和本体共享整条缓冲。
     */
    private readonly iconMesh: CargoIconMesh;
    private readonly arrowMesh: CargoArrowMesh;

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
        this.iconIds = new Int32Array(count);
        this.iconSlots = new Int32Array(count);
        this.arrows = new Uint8Array(count);
        this.iconInstanceByTrack = new Int32Array(count).fill(-1);
        this.arrowInstanceByTrack = new Int32Array(count).fill(-1);

        const decorOptions = {
            layerHeight: CARGO_LAYER_HEIGHT,
            size: CARGO_SIZE,
            cargoMoveUniform: this.material.cargoMoveUniform,
            cargoLutUniforms: this.material.cargoLutUniforms,
        };
        this.iconMesh = new CargoIconMesh(count, decorOptions);
        this.arrowMesh = new CargoArrowMesh(count, decorOptions);
        for (const mesh of [this, this.iconMesh, this.arrowMesh])
            mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        // 装饰实例在 `finish()` 里按「只保留可见项」压缩，
        // 实例矩阵与运动属性由各自动拷贝，不再整条共享。
        this.add(this.iconMesh, this.arrowMesh);

        // 顶点位置由顶点着色器根据 aCargoPath 决定，几何自带的 boundingSphere
        // 只覆盖实例原点附近的静态盒体。这里保持剔除开启，由 `finish()`
        // 按「所有实例的静态包围球 + 最大运动范围」手动算一个 per-mesh 包围球。
        this.frustumCulled = true;
    }

    /**
     * 注入图标图集：`addTrack` 只记录图标 ID，`finish()` 时统一请求槽位。
     *
     * 图集由 RenderCore / 编辑器复用，不归 Cargos 释放。
     */
    setIconTexture(iconTexture: IconTexture) {
        this.iconTexture = iconTexture;
        this.iconMesh.setIconMap(
            iconTexture.texture,
            IconTexture.WIDTH,
            IconTexture.HEIGHT
        );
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
     * 只改逐实例数据，不改几何：几何是单个连续长方体，
     * 顶点着色器按 `aCargoPath.w` 缩放高度并把底面固定在旧版位置，
     * 片元着色器据此画层间分割线。
     */
    setCargoStackAt(i: number, stack: number) {
        this.geometry.setStackAt(i, stack);
    }

    /** 第 i 个货物的堆叠层数（供测试与调试读取） */
    getCargoStackAt(i: number): number {
        return this.geometry.getStackAt(i);
    }

    /** 第 i 个货物在图集中的图标槽位（0 = 不显示；`finish()` 后有效） */
    getCargoIconSlotAt(i: number): number {
        return this.iconSlots[i];
    }

    /** 第 i 个货物每侧的箭头数量（0..MAX_CARGO_ARROWS_PER_SIDE） */
    getCargoArrowsAt(i: number): number {
        return this.arrows[i];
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
        return this.pathArray()[i * 4 + Cargos.PATH_CURVE] % CARGO_INSERTER_MODE > 0.5;
    }

    /** 第 i 个货物是否为竖直堆叠段（up 在段内翻面过渡，供测试与调试读取） */
    isCargoVerticalAt(i: number): boolean {
        return this.pathArray()[i * 4 + Cargos.PATH_CURVE] % CARGO_INSERTER_MODE > 1.5;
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

        // 外观解析：轨迹自带 > 完整默认（默认结果缓存，避免逐条 new Color）
        const appearance = track.appearance
            ? resolveCargoAppearance(track.appearance)
            : DEFAULT_APPEARANCE;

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

            // 曲线偏离预算随段长与货物尺寸动态放宽：旧版固定使用极小的
            // CARGO_CURVE_LIFT_BUDGET，会在大坡度 / 大转角处把控制柄压短，
            // 使 Bézier 退化成接近直线。短段仍严格限制，长段允许更自然的弧度。
            const sagBudget = Math.max(
                CARGO_CURVE_LIFT_BUDGET,
                Math.min(CARGO_SIZE * 0.35, chordLength * 0.18)
            );
            const sag = this.measureCurveSag(c1, c2, endLocal);
            if (sag > sagBudget) {
                const scale = sagBudget / sag;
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

        if (track.inserter) this.pathArray()[i * 4 + Cargos.PATH_CURVE] += CARGO_INSERTER_MODE;
        if (track.nativeInserter) this.pathArray()[i * 4 + Cargos.PATH_CURVE] += CARGO_NATIVE_INSERTER_MODE;

        // 颜色：track.color（旧接口）优先，否则用 appearance.color（已解析）
        this.setColorAt(i, track.color ?? appearance.color);

        // 堆叠：写入 aCargoPath.w，由顶点 / 片元着色器共同使用
        this.setCargoStackAt(i, appearance.stack);

        // 图标只在 finish() 时统一换成图集槽位（此时图集已确定）
        this.iconIds[i] = appearance.icon;
        this.arrows[i] = appearance.arrows;

        this.setCargoDistanceAt(i, track.distance);
        this.setCargoFadeAt(i, track.fadeIn ?? 0, track.fadeOut ?? 0);
        this.setCargoLiftAt(i, track.lift ?? 0);
        if (track.distance > this.maxTrackLength) {
            this.maxTrackLength = track.distance;
        }

        this.trackCount += 1;
    }

    /**
     * 容量是否还能容纳 `count` 条轨迹。
     *
     * 增量重建传送带层时优先复用现有 `Cargos`（删除只会让轨迹数变少），
     * 避免每次删除都重新分配逐实例缓冲并重新上传。
     */
    canReuse(count: number): boolean {
        return count <= this.capacity;
    }

    /**
     * 增量重建开始：清空已写入轨迹，后续 `addTrack` 从头覆盖属性。
     *
     * 只重置计数，不释放 GPU 资源；`finish()` 会把 `count` 裁到新轨迹数，
     * 因此容量大于新数量的尾部实例不会被绘制。
     */
    beginBuild(): void {
        this.trackCount = 0;
        this.maxTrackLength = 0;
        this.iconInstanceByTrack.fill(-1);
        this.arrowInstanceByTrack.fill(-1);
    }

    /**
     * 模型抓手写入轨迹的真实世界姿态。图标与侧边箭头拥有压缩后的独立实例，
     * 因此必须同步三份矩阵。每帧只上传被分拣器修改过的范围。
     */
    setAttachedCargoMatrix(track: number, matrix: Matrix4, iconMatrix = matrix): void {
        const write = (mesh: InstancedMesh, index: number, pose: Matrix4) => {
            if (index < 0) return;
            mesh.setMatrixAt(index, pose);
            const attribute = mesh.instanceMatrix;
            const start = index * 16;
            const range = attribute.updateRanges[0];
            if (range) {
                const end = Math.max(range.start + range.count, start + 16);
                range.start = Math.min(range.start, start);
                range.count = end - range.start;
            } else attribute.addUpdateRange(start, 16);
            attribute.needsUpdate = true;
        };
        write(this, track, matrix);
        write(this.iconMesh, this.iconInstanceByTrack[track], iconMatrix);
        write(this.arrowMesh, this.arrowInstanceByTrack[track], matrix);
    }

    /**
     * 构建期收尾：裁到实际写入数，并标记所有逐实例属性需要上传。
     *
     * 没有货物时把 `count` 置 0（而不是保留容量），否则全零矩阵的实例会堆在原点。
     */
    finish(): void {
        this.count = this.trackCount;

        // 视锥剔除用的 per-mesh 包围球（不是 per-instance）：
        // 先并集所有实例的静态盒体（含实例矩阵给出的世界位置），
        // 再把半径扩到「最大轨迹长度 + 货物尺寸 + 余量」。
        // 货物位移发生在顶点着色器里，geometry.boundingSphere 感知不到，
        // 不扩就会在画面边缘把整批货物错误剔除。
        if (this.trackCount > 0) {
            this.computeBoundingSphere();
            if (this.boundingSphere !== null) {
                this.boundingSphere.radius +=
                    this.maxTrackLength + CARGO_SIZE + CARGO_BOUNDS_MARGIN;
            }
        }

        this.instanceMatrix.needsUpdate = true;
        if (this.instanceColor !== null) this.instanceColor.needsUpdate = true;
        this.geometry.cargoPath.needsUpdate = true;
        this.geometry.cargoFade.needsUpdate = true;
        this.geometry.cargoUpStart.needsUpdate = true;
        this.geometry.cargoUpEnd.needsUpdate = true;
        this.geometry.cargoCurveControl1.needsUpdate = true;
        this.geometry.cargoCurveControl2.needsUpdate = true;
        this.geometry.cargoCurveEnd.needsUpdate = true;

        // Stage 4：装饰实例压缩。先把每条轨迹的图集槽位 / 箭头数量算好，
        // 只把真正可见的轨迹收进装饰 InstancedMesh —— 隐藏实例不再进入
        // 顶点着色器，也就不会为它们跑运动采样。
        const iconTracks: number[] = [];
        const arrowTracks: number[] = [];
        for (let i = 0; i < this.trackCount; i++) {
            const iconId = this.iconIds[i];
            const slot =
                this.iconTexture !== undefined && iconId > 0
                    ? this.iconTexture.requestIcon(iconId)
                    : 0;
            this.iconSlots[i] = slot;
            if (slot > 0) {
                this.iconInstanceByTrack[i] = iconTracks.length;
                iconTracks.push(i);
            }
            if (this.arrows[i] > 0) {
                this.arrowInstanceByTrack[i] = arrowTracks.length;
                arrowTracks.push(i);
            }
        }
        this.iconMesh.syncInstances(
            this.geometry,
            this.instanceMatrix,
            iconTracks,
            this.iconSlots
        );
        this.arrowMesh.syncInstances(
            this.geometry,
            this.instanceMatrix,
            arrowTracks,
            this.arrows
        );

        // 增量重建后所有实例矩阵都可能变化，首次上传须覆盖整份数据；
        // 此后模型抓手只扩展其修改的局部范围。
        for (const mesh of [this, this.iconMesh, this.arrowMesh]) {
            const attribute = mesh.instanceMatrix;
            attribute.clearUpdateRanges();
            if (attribute.array.length > 0) attribute.addUpdateRange(0, attribute.array.length);
            attribute.needsUpdate = true;
        }

        // Stage 5：把逐顶点解析结果烘焙进纹理。WebGL2 下着色器改为查表，
        // 轨迹过多 / WebGL1 时 `ready = 0`，自动回退到解析路径。
        updateCargoLutTexture(this.material.cargoLutUniforms, {
            count: this.trackCount,
            path: this.geometry.cargoPath.array as Float32Array,
            upStart: this.geometry.cargoUpStart.array as Float32Array,
            upEnd: this.geometry.cargoUpEnd.array as Float32Array,
            control1: this.geometry.cargoCurveControl1
                .array as Float32Array,
            control2: this.geometry.cargoCurveControl2
                .array as Float32Array,
            end: this.geometry.cargoCurveEnd.array as Float32Array,
        });
    }

    /** 实际货物数量（`finish()` 之后的 `count` 同值，供 stats 使用） */
    public get cargoCount(): number {
        return this.trackCount;
    }

    /**
     * 释放装饰网格的几何 / 材质。
     *
     * `AllBuildings.dispose()` 遇到 InstancedMesh 会直接返回，不会继续遍历它的
     * 子节点，所以图标 / 箭头的资源必须在这里显式释放。共享的箭头贴图是
     * 模块级单例，不在这里释放。
     */
    dispose(): void {
        this.iconMesh.geometry.dispose();
        this.iconMesh.material.dispose();
        this.arrowMesh.geometry.dispose();
        this.arrowMesh.material.dispose();
        // LUT 纹理由 Cargos 自己构建，也必须由它释放。
        this.material.cargoLutUniforms.texture.value?.dispose();
        this.material.cargoLutUniforms.texture.value = null;
        super.dispose();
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