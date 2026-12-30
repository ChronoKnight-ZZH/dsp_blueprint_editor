import {
    BoxGeometry,
    Color,
    InstancedMesh,
    MeshLambertMaterial,
} from "three";
import type { WebGLProgramParametersWithUniforms } from "three";

/**
 * 分拣器横梁（Inserter beam）。
 *
 * 职责：为分拣器提供「加宽 + 半透明 + 顶面流动箭头」的横梁几何，箭头图案随
 * `cargoMove` 滚动，与传送带条带的箭头同一套视觉语言。机械结构（外框、
 * A/B 两端门形支架与底座）由 `buildInserters` 在同一个局部空间里追加，支架
 * 几何见 `InserterSupports.ts`。
 *
 * 使用：只被 `lib/core/buildBuildings.ts` 的 `buildInserters` 构造；横梁 mesh 随
 * `AllBuildings` 一起挂进场景，渲染循环每帧只写一个 uniform（`cargoMove`）。
 *
 * 边界（方案 v3.1 §3）：
 *   - 几何深度恒为 1.0，臂长由实例矩阵 `scale(1,1,len)` 提供；因此箭头相位必须从
 *     `instanceMatrix[2]`（z 轴缩放）反推臂长，**不能**假设 `len` 恒定，否则长臂/短臂
 *     箭头密度不一致、跨实例相位跳变（S17）。
 *   - 宽度只改几何 `x`，实例矩阵没有 `x` 缩放，箭头 `across` 归一化才正确（S21）。
 *   - 透明用 `depthWrite: false`：同一 InstancedMesh 内实例不按距离排序，密集分拣器
 *     场景可能出现远近叠序瑕疵，`opacity` 较低时不显著（S18）。
 *   - 臂的端点语义、拾取盒（`inserterTrans` / `INSERTER_HEIGHT`）不受影响（S19）；
 *     机械结构只增加视觉网格，不参与 `modelRef` / BVH。
 *   - 含 GLSL 注入，Jest/CI 无 WebGL 无法验证编译，只能人工冒烟。
 */

/** 横梁宽度（世界单位）：0.15 的 3.3 倍，顶面才容得下可辨识箭头（G12 / Q16） */
export const INSERTER_BEAM_WIDTH = 0.5;

/** 横梁厚度（世界单位）：半透明梁侧面保留可辨识的高度，又不会压到货物 */
export const INSERTER_BEAM_THICKNESS = 0.08;

/** 横梁不透明度：0.5 太淡、0.75 太实（G13 / Q17） */
export const INSERTER_OPACITY = 0.62;

/** 机械框架（横梁外侧轮廓）颜色 */
export const INSERTER_FRAME_COLOR = 0x263746;

/** 外侧轮廓宽度（世界单位） */
export const INSERTER_FRAME_WIDTH = 0.02;

/** 外侧轮廓截面高度（世界单位）：贴梁顶面竖起的窄条，长度随臂长缩放 */
export const INSERTER_FRAME_HEIGHT = 0.04;

/** 支柱宽度（世界单位） */
export const INSERTER_SUPPORT_WIDTH = 0.06;

/**
 * 臂端外延（世界单位）：横梁 / 侧框 / 门形支架相对两端中心再向外补出的距离。
 *
 * `len` 是两端中心距，带面宽约 0.7（中心到外缘 0.35）；补出这一截后最外侧结构
 * 正好压在带面外缘，而不是停在带子中心。
 *
 * 正式模型（`buildInserters`）与编辑器的实体幽灵预览（`@/editor/sorterGhost`）
 * 共用这个常量——两边都改才算改，只改一边会让预览和落位造型对不上。
 */
export const INSERTER_ARM_END_EXTEND = 0.35;

/** 门形支架顶梁沿臂轴相对臂端的内缩（世界单位） */
export const INSERTER_ARM_END_INSET = 0.04;

/**
 * 横梁相对 `inserterTrans` 姿态原点的额外抬高（世界单位）。
 *
 * 梁厚 0.08 时抬到 0.41（较原 0.11 整体上移 0.3），梁底在径向 0.67，
 * 4 层堆叠货物顶面（约 0.59）与梁底仍保持正间隙；门形支架立柱会按
 * 「顶面 → 地面」净空自动加高同样的 0.3。改梁厚时必须同步复核这个垂直预算。
 * 幽灵预览同样复用。
 */
export const INSERTER_BEAM_EXTRA_LIFT = 0.41;

/**
 * 支柱高度设计参考（世界单位）：门形支架的实际立柱高度由 `InserterSupports`
 * 按端点顶面到地面的净空计算，不再直接使用该值。
 */
export const INSERTER_SUPPORT_HEIGHT = 0.65;

/** 支柱底座宽度（世界单位） */
export const INSERTER_FOOT_WIDTH = 0.09;

/** 支柱底座高度（世界单位） */
export const INSERTER_FOOT_HEIGHT = 0.10;

/** 箭头滚动周期（世界单位）：1 格臂（约 1.2578）上约 2.5 个箭头（G14 / Q19） */
export const INSERTER_ARROW_PERIOD = 0.5;

/** 箭头颜色：与机械框架同色，在偏亮的半透明横梁上对比最稳（Q18）；只经 uniform 生效 */
export const INSERTER_ARROW_COLOR = new Color(0x263746);

/**
 * 注入版本号；改了注入逻辑必须同步改它，否则 three 会复用旧 program（S16）。
 *
 * 必须与 `CargoMaterial` 的默认 key 不同，否则两份注入会串味。
 */
const INSERTER_PROGRAM_KEY = "dsp-inserter-arrow-v3";

/**
 * 箭头图案：横梁顶面的人字形斜纹，随 `cargoMove` 向局部 -z（臂尖方向）滚动。
 *
 * 相位符号必须是 `+ cargoMove`：货物着色器是 `transformed.z -= cargoMove * d`，
 * 写 `-` 会让箭头逆流向滚动（G14）。
 *
 * `INSERTER_BEAM_WIDTH` 由模板字符串插值写入，改宽度时箭头不会按旧宽度计算（GL8 / S21）。
 *
 * `smoothstep` 一律用升序参数：GLSL 规范规定 `edge0 ≥ edge1` 时结果未定义，
 * 这里改写为等价且良定义的形式。
 */
const ARROW_FRAGMENT = `
    float topMask = step(0.5, vArmNY);
    float phase = fract(vArmPhase + cargoMove);

    float across = abs(vArmX) / (${INSERTER_BEAM_WIDTH} * 0.5);
    float slant = 0.10 + across * 0.26;

    float band = 1.0 - smoothstep(
        0.0,
        0.06,
        abs(phase - slant)
    );

    float edgeFade = 1.0 - smoothstep(0.62, 0.92, across);
    float mask = topMask * band * edgeFade;

    diffuseColor.rgb = mix(
        diffuseColor.rgb,
        uArrowColor,
        mask * 0.88
    );

    diffuseColor.a = mix(diffuseColor.a, 0.95, mask);
`;

/**
 * 横梁材质：半透明 `MeshLambertMaterial` + 顶面箭头注入。
 *
 * 边界：
 *   - 透明由 `diffuseColor.a`（`opacity`）与逐实例元数据色相乘自然得到，颜色变淡；
 *   - 箭头色走独立 `uArrowColor`，且在 `color_fragment` 之后 mix，不会被元数据色染色（S20）；
 *   - 箭头更实：mask 区域把 alpha 提到 0.95，0.62 透明梁上仍清晰。
 */
class InserterMaterial extends MeshLambertMaterial {
    /** 0..1 相位；每帧由渲染循环写入，GPU 侧据此滚动箭头 */
    readonly cargoMoveUniform = { value: 0 };
    /** 箭头色；独立 uniform，避免被逐实例横梁色影响 */
    readonly arrowColorUniform = { value: INSERTER_ARROW_COLOR };

    constructor() {
        super({
            transparent: true,
            opacity: INSERTER_OPACITY,
            depthWrite: false,
        });
    }

    // 覆写基类方法；只需第一个参数（注入点全部在 shader 里）
    onBeforeCompile(parameters: WebGLProgramParametersWithUniforms): void {
        parameters.vertexShader = parameters.vertexShader
            .replace(
                "#include <common>",
                `uniform float cargoMove;
varying float vArmPhase;
varying float vArmX;
varying float vArmNY;

#include <common>`
            )
            .replace(
                "#include <begin_vertex>",
                `#include <begin_vertex>
// 臂长 = 实例矩阵 z 轴缩放（零额外 attribute，S17）
float armLen = 1.0;
#ifdef USE_INSTANCING
armLen = length(instanceMatrix[2].xyz);
#endif
// 0 = 臂根，1 = 臂尖；乘臂长后才是世界距离，保证跨实例箭头密度一致
vArmPhase = (position.z + 0.5) * armLen / ${INSERTER_ARROW_PERIOD};
vArmX = position.x;
vArmNY = normal.y;
`
            );
        // 片元同样必须声明 uniform 与全部 varying
        parameters.fragmentShader = parameters.fragmentShader
            .replace(
                "#include <common>",
                `uniform float cargoMove;
uniform vec3 uArrowColor;
varying float vArmPhase;
varying float vArmX;
varying float vArmNY;

#include <common>`
            )
            .replace(
                "#include <normal_fragment_begin>",
                `#include <normal_fragment_begin>
${ARROW_FRAGMENT}`
            );
        parameters.uniforms.cargoMove = this.cargoMoveUniform;
        parameters.uniforms.uArrowColor = this.arrowColorUniform;
    }

    customProgramCacheKey(): string {
        return INSERTER_PROGRAM_KEY;
    }
}

/**
 * 分拣器横梁实例化网格。
 *
 * 职责：承载加宽后的实体横梁几何与每实例颜色（元数据色），对外暴露 `cargoMove`
 * 存取器供帧循环驱动箭头。
 *
 * 使用：由 `buildInserters` 构造，数量 = 分拣器数；每实例矩阵由调用方写入，
 * 矩阵里带 `scale(1,1,len)` 与 `T(0,0,-0.5)` 端点偏移（与 v3 一致）。
 *
 * 边界：几何局部 z ∈ [-0.5, +0.5]（乘实例 z 缩放后即臂长），箭头相位的归一化前提。
 * 释放责任归 `AllBuildings.dispose()`。
 */
export class Inserters extends InstancedMesh {
    declare geometry: BoxGeometry;
    declare material: InserterMaterial;
    modelAnimation?: (phase: number) => void;

    constructor(count: number) {
        super(
            new BoxGeometry(INSERTER_BEAM_WIDTH, INSERTER_BEAM_THICKNESS, 1.0),
            new InserterMaterial(),
            count
        );
    }

    public get cargoMove(): number {
        return this.material.cargoMoveUniform.value;
    }
    public set cargoMove(v: number) {
        this.material.cargoMoveUniform.value = v;
        this.modelAnimation?.(v);
    }
}
