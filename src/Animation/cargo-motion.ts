import {
    ClampToEdgeWrapping,
    DataTexture,
    FloatType,
    InstancedBufferAttribute,
    NearestFilter,
    RGBAFormat,
    Vector2,
    Vector3,
} from "three";
import type {
    BufferGeometry,
    WebGLProgramParametersWithUniforms,
    WebGLRenderer,
} from "three";

/**
 * 单格竖直段两端「翻面」的交接点（`cargoMove` 单位，0..1）。
 *
 * 只在「两端都接水平段」的单格竖直段使用：前半段从水平法线转到墙面法线，
 * 后半段再转回来。多格竖直段会整段铺开单次 90° 过渡，不需要这个交接点。
 *
 * 定义放在这里而不是 cargos.ts：货物本体与图标 / 箭头装饰共用同一段
 * 运动 GLSL，如果常量留在 cargos.ts 会形成循环依赖。
 */
export const CARGO_VERTICAL_TIP = 0.5;

/** 在现有轨迹模式上叠加分拣器标志，避免增加逐实例属性。 */
export const CARGO_INSERTER_MODE = 4;
export const CARGO_NATIVE_INSERTER_MODE = 8;
const PICKUP_END = 0.08;
const DELIVERY_END = 0.55;
const RETURN_START = 0.65;
const RETURN_END = 0.96;

const smoothPhase = (start: number, end: number, phase: number) => {
    const t = Math.max(0, Math.min(1, (phase - start) / (end - start)));
    return t * t * (3 - 2 * t);
};

/** 一个完整周期包含抓取、载货前进、释放和空载回程。 */
export function inserterCycle(phase: number) {
    const load = smoothPhase(0, PICKUP_END, phase) -
        smoothPhase(DELIVERY_END, RETURN_START, phase);
    const travel = smoothPhase(PICKUP_END, DELIVERY_END, phase) -
        smoothPhase(RETURN_START, RETURN_END, phase);
    return { travel, load };
}

/**
 * 曲线弧长采样段数。GLSL 与下方的 CPU 烘焙必须严格一致，
 * 否则 LUT 与逐顶点解析两条路径会给出不同的轨迹。
 */
const CARGO_ARC_STEPS = 24;

/** 运输标架采样段数。GLSL 与 CPU 烘焙必须一致。 */
const CARGO_FRAME_STEPS = 12;

/**
 * 每条轨迹烘焙的采样区间数；采样点 = 区间数 + 1。
 *
 * 采样点越密，LUT 与逐顶点解析的差异越小；16 段足以让插值误差远低于
 * 一个像素，同时把纹理显存控制在可接受范围。
 */
export const CARGO_LUT_SAMPLES = 16;

/** 每个采样点占用的 RGBA texel 数：side / up / pathOffset 各一个。 */
const CARGO_LUT_TEXELS_PER_SAMPLE = 3;

/**
 * LUT 纹理宽度上限。
 *
 * 总 texel 数 = 轨迹数 × 51，按 512 宽折行；高度上限 2048 覆盖 WebGL2
 * 的保底纹理尺寸，避免在低端设备上创建失败。
 */
const CARGO_LUT_WIDTH = 512;

/** LUT 元素上限（512 × 2048）。超过后退回逐顶点解析，不冒险申请超大纹理。 */
const CARGO_LUT_MAX_TEXELS = CARGO_LUT_WIDTH * 2048;

/**
 * 货物运动 GLSL：轨迹属性 + 位置 / 切线 / 姿态函数。
 *
 * `cargos.ts` 的货物本体、`cargo-decor.ts` 的图标与箭头都必须使用这一份，
 * 保证三者的位置、朝向、淡入淡出严格同步。使用方只需把它插到
 * `#include <common>` 之后，再按各自的几何偏移调用统一入口
 * `cargoMotionFrame()`：一次采样同时拿到姿态矩阵与路径偏移，避免上层
 * 各自重复反解曲线参数 / 运输法线。
 *
 * WebGL2 下可以由 `enableCargoMotionLut()` 打开 `USE_CARGO_LUT`：此时
 * 姿态 / 路径偏移从 `Cargos` 构建期烘焙好的纹理里取，逐顶点不再跑
 * 弧长反解与运输标架循环；纹理不可用（WebGL1 / 轨迹过多）时自动回退到
 * 原来的逐顶点解析，两条路径的公式完全同源。
 */
export const CARGO_MOTION_GLSL = `
attribute vec4 aCargoPath;   // (段长, 抬升, 曲线模式 + 分拣器标志, 堆叠层数)
attribute vec3 aCargoUpStart;
attribute vec3 aCargoUpEnd;
attribute vec3 aCargoCurveControl1;
attribute vec3 aCargoCurveControl2;
attribute vec3 aCargoCurveEnd;
attribute vec2 aCargoFade;
uniform float cargoMove;

float cargoCurveMode() {
    return mod(aCargoPath.z, ${CARGO_INSERTER_MODE.toFixed(1)});
}

bool cargoIsInserter() {
    return aCargoPath.z >= ${CARGO_INSERTER_MODE.toFixed(1)};
}

float inserterTravelProgress(float phase) {
    return smoothstep(${PICKUP_END.toFixed(2)}, ${DELIVERY_END.toFixed(2)}, phase)
        - smoothstep(${RETURN_START.toFixed(2)}, ${RETURN_END.toFixed(2)}, phase);
}

float inserterLoadScale(float phase) {
    return smoothstep(0.0, ${PICKUP_END.toFixed(2)}, phase)
        - smoothstep(${DELIVERY_END.toFixed(2)}, ${RETURN_START.toFixed(2)}, phase);
}

float cargoTravelProgress() {
    return cargoIsInserter() ? inserterTravelProgress(cargoMove) : cargoMove;
}

#ifdef USE_CARGO_LUT
uniform sampler2D uCargoLut;
uniform vec2 uCargoLutSize;   // (width, height)
uniform float uCargoLutReady; // 1 = 纹理可用
#define CARGO_LUT_SAMPLES ${CARGO_LUT_SAMPLES.toFixed(1)}
#define CARGO_LUT_SAMPLES_PER_TRACK ${(CARGO_LUT_SAMPLES + 1).toFixed(1)}
#define CARGO_LUT_TEXELS_PER_SAMPLE ${CARGO_LUT_TEXELS_PER_SAMPLE.toFixed(1)}
#endif

// 不增加逐实例 Attribute：在着色器中采样弧长并反解 Bézier 参数。
#define CARGO_ARC_STEPS ${CARGO_ARC_STEPS}
#define CARGO_FRAME_STEPS ${CARGO_FRAME_STEPS}

vec3 cargoCurvePositionAt(float t) {
    float u = 1.0 - t;
    return 3.0 * u * u * t * aCargoCurveControl1
        + 3.0 * u * t * t * aCargoCurveControl2
        + t * t * t * aCargoCurveEnd;
}

vec3 cargoCurveDerivativeAt(float t) {
    float u = 1.0 - t;
    return 3.0 * u * u * aCargoCurveControl1
        + 6.0 * u * t * (aCargoCurveControl2 - aCargoCurveControl1)
        + 3.0 * t * t * (aCargoCurveEnd - aCargoCurveControl2);
}

float cargoCurveArcLength() {
    vec3 previous = cargoCurvePositionAt(0.0);
    float total = 0.0;
    for (int i = 1; i <= CARGO_ARC_STEPS; i++) {
        vec3 current = cargoCurvePositionAt(float(i) / float(CARGO_ARC_STEPS));
        total += length(current - previous);
        previous = current;
    }
    return total;
}

// cargoMove 是归一化真实弧长；分段线性反解让曲线速度接近恒定。
float cargoCurveParameter(float distanceProgress) {
    float targetLength = clamp(distanceProgress, 0.0, 1.0) * cargoCurveArcLength();
    vec3 previous = cargoCurvePositionAt(0.0);
    float travelled = 0.0;
    float result = 1.0;
    bool found = false;
    for (int i = 1; i <= CARGO_ARC_STEPS; i++) {
        float t1 = float(i) / float(CARGO_ARC_STEPS);
        vec3 current = cargoCurvePositionAt(t1);
        float segmentLength = length(current - previous);
        if (!found && travelled + segmentLength >= targetLength) {
            float localT = (targetLength - travelled) / max(segmentLength, 1e-6);
            result = mix(float(i - 1) / float(CARGO_ARC_STEPS), t1, clamp(localT, 0.0, 1.0));
            found = true;
        }
        travelled += segmentLength;
        previous = current;
    }
    return result;
}

float cargoPathParameter(float distanceProgress) {
    return cargoCurveMode() < 0.5 ? distanceProgress : cargoCurveParameter(distanceProgress);
}

// 由已反解出的 Bézier 参数求单位切线，供统一入口复用，避免重复反解。
vec3 cargoTangentAtParameter(float parameter) {
    vec3 tangent = cargoCurveDerivativeAt(parameter);
    float tangentLength = length(tangent);
    return tangentLength > 1e-5 ? tangent / tangentLength : normalize(aCargoCurveEnd);
}

vec3 cargoPathTangent(float distanceProgress) {
    if (cargoCurveMode() < 0.5) return vec3(0.0, 0.0, -1.0);
    return cargoTangentAtParameter(cargoPathParameter(distanceProgress));
}

// 曲线中心位置；只保留小幅单侧补偿，修正轻微穿面误差。
// 参数版本供统一入口复用，避免再次反解弧长。
vec3 cargoCurvePathPositionAt(float parameter, vec3 up) {
    vec3 p = cargoCurvePositionAt(parameter);
    vec3 chord = aCargoCurveEnd;
    float chordLen2 = max(dot(chord, chord), 1e-8);
    vec3 offset = p - chord * (dot(p, chord) / chordLen2);
    return p + up * max(0.0, -dot(offset, up));
}

vec3 cargoPathPosition(float distanceProgress, vec3 up) {
    if (cargoCurveMode() < 0.5) return vec3(0.0, 0.0, -distanceProgress * aCargoPath.x);
    return cargoCurvePathPositionAt(cargoPathParameter(distanceProgress), up);
}

float cargoPathAlong(float distanceProgress) {
    return clamp(distanceProgress, 0.0, 1.0);
}

vec3 cargoSlerp(vec3 a, vec3 b, float t) {
    a = normalize(a);
    b = normalize(b);
    float d = clamp(dot(a, b), -1.0, 1.0);
    float angle = acos(d);
    float s = sin(angle);
    if (s < 1e-5) return normalize(mix(a, b, t));
    return normalize((sin((1.0 - t) * angle) * a + sin(t * angle) * b) / s);
}

vec3 cargoRotateAroundAxis(vec3 v, vec3 axis, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

// 沿曲线切线逐步施加最小旋转，得到平行运输法线，减少不必要的空间扭转。
vec3 cargoTransportUp(float targetT) {
    vec3 tangent = normalize(cargoCurveDerivativeAt(0.0));
    vec3 up = normalize(aCargoUpStart);
    up -= tangent * dot(up, tangent);
    if (length(up) < 1e-5) {
        vec3 fallback = abs(tangent.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        up = fallback - tangent * dot(fallback, tangent);
    }
    up = normalize(up);
    vec3 previousTangent = tangent;
    for (int i = 1; i <= CARGO_FRAME_STEPS; i++) {
        float stepT = targetT * float(i) / float(CARGO_FRAME_STEPS);
        vec3 currentTangent = normalize(cargoCurveDerivativeAt(stepT));
        vec3 axis = cross(previousTangent, currentTangent);
        float axisLength = length(axis);
        float cosine = clamp(dot(previousTangent, currentTangent), -1.0, 1.0);
        if (axisLength > 1e-5) {
            axis /= axisLength;
            up = cargoRotateAroundAxis(up, axis, atan(axisLength, cosine));
        }
        up -= currentTangent * dot(up, currentTangent);
        up = normalize(up);
        previousTangent = currentTangent;
    }
    return up;
}

// 把终点运输法线校准到输入 endUp，并将 roll 修正沿真实弧长均匀分配。
vec3 cargoTransportFrameUp(float distanceProgress, float parameter) {
    vec3 currentTangent = normalize(cargoCurveDerivativeAt(parameter));
    vec3 transported = cargoTransportUp(parameter);
    vec3 endTangent = normalize(cargoCurveDerivativeAt(1.0));
    vec3 transportedEnd = cargoTransportUp(1.0);
    vec3 targetEnd = normalize(aCargoUpEnd);
    targetEnd -= endTangent * dot(targetEnd, endTangent);
    targetEnd = normalize(targetEnd);
    float roll = atan(
        dot(cross(transportedEnd, targetEnd), endTangent),
        clamp(dot(transportedEnd, targetEnd), -1.0, 1.0)
    );
    vec3 corrected = cargoRotateAroundAxis(transported, currentTangent, roll * distanceProgress);
    corrected -= currentTangent * dot(corrected, currentTangent);
    return normalize(corrected);
}

// 普通坡段使用平行运输标架；竖直堆叠段保留原有翻面语义。
// parameter 由调用方一次反解后传入，避免上层重复计算弧长。
vec3 cargoUpAtParameter(float progress, float parameter) {
    // 单一返回路径：先给直线分支的默认值，避免部分驱动把多 return 误报为
    // 「可能未初始化」，同时保持与旧实现完全相同的分支结果。
    vec3 up = normalize(aCargoUpStart);
    if (cargoCurveMode() > 1.5) {
        vec3 wall = vec3(0.0, 1.0, 0.0);
        vec3 start = normalize(aCargoUpStart);
        vec3 end = normalize(aCargoUpEnd);
        if (dot(start, end) > 0.9999) {
            up = dot(start, wall) > 0.9999
                ? wall
                : (progress < ${CARGO_VERTICAL_TIP.toFixed(2)}
                    ? cargoSlerp(start, wall, progress / ${CARGO_VERTICAL_TIP.toFixed(2)})
                    : cargoSlerp(wall, end, (progress - ${CARGO_VERTICAL_TIP.toFixed(2)}) / ${(1 - CARGO_VERTICAL_TIP).toFixed(2)}));
        } else {
            up = cargoSlerp(start, end, progress);
        }
    } else if (cargoCurveMode() >= 0.5) {
        up = cargoTransportFrameUp(progress, parameter);
    }
    return up;
}

vec3 cargoUpAt(float distanceProgress) {
    float progress = cargoPathAlong(distanceProgress);
    return cargoUpAtParameter(progress, cargoPathParameter(progress));
}

// 逐顶点解析版本：公式与改造前完全一致，作为 LUT 不可用时的兜底。
void cargoMotionFrameAnalytic(
    float distanceProgress,
    out mat3 pose,
    out vec3 pathOffset
) {
    float progress = cargoPathAlong(distanceProgress);
    bool curve = cargoCurveMode() >= 0.5;
    // 直线分支不参与弧长反解；曲线 / 竖直段共用同一次参数计算。
    float parameter = curve ? cargoPathParameter(distanceProgress) : 0.0;

    vec3 tangent = curve
        ? cargoTangentAtParameter(parameter)
        : vec3(0.0, 0.0, -1.0);
    vec3 up = cargoUpAtParameter(progress, parameter);

    vec3 fwd = tangent - up * dot(tangent, up);
    float fwdLen = length(fwd);
    fwd = fwdLen > 1e-4 ? fwd / fwdLen : vec3(0.0, 0.0, -1.0);
    vec3 side = normalize(cross(fwd, up));
    up = normalize(cross(side, fwd));
    pose = mat3(side, up, -fwd);

    // 路径位置使用与姿态相同的 up，保持与旧实现逐顶点一致。
    pathOffset = curve
        ? cargoCurvePathPositionAt(parameter, up)
        : vec3(0.0, 0.0, -distanceProgress * aCargoPath.x);
}

#ifdef USE_CARGO_LUT
// 线性索引 → 纹素。采样点按 track-major 连续排列，允许跨纹理行。
vec4 cargoLutTexel(float index) {
    float u = (mod(index, uCargoLutSize.x) + 0.5) / uCargoLutSize.x;
    float v = (floor(index / uCargoLutSize.x) + 0.5) / uCargoLutSize.y;
    return texture2D(uCargoLut, vec2(u, v));
}

// 纹理版本：两个相邻采样点插值，再正交化，得到与逐顶点解析同源的姿态。
void cargoMotionFrameLut(
    float distanceProgress,
    float lutRow,
    out mat3 pose,
    out vec3 pathOffset
) {
    // sample 是 GLSL ES 3.00 保留字，不能做变量名。
    float sampleAt = clamp(distanceProgress, 0.0, 1.0) * CARGO_LUT_SAMPLES;
    float sample0 = floor(sampleAt);
    float blend = sampleAt - sample0;
    float sample1 = min(sample0 + 1.0, CARGO_LUT_SAMPLES);

    float base0 = (lutRow * CARGO_LUT_SAMPLES_PER_TRACK + sample0)
        * CARGO_LUT_TEXELS_PER_SAMPLE;
    float base1 = (lutRow * CARGO_LUT_SAMPLES_PER_TRACK + sample1)
        * CARGO_LUT_TEXELS_PER_SAMPLE;

    vec3 side0 = cargoLutTexel(base0).xyz;
    vec3 up0 = cargoLutTexel(base0 + 1.0).xyz;
    vec3 offset0 = cargoLutTexel(base0 + 2.0).xyz;
    vec3 side1 = cargoLutTexel(base1).xyz;
    vec3 up1 = cargoLutTexel(base1 + 1.0).xyz;
    vec3 offset1 = cargoLutTexel(base1 + 2.0).xyz;

    vec3 side = normalize(mix(side0, side1, blend));
    vec3 up = mix(up0, up1, blend);
    up -= side * dot(up, side);
    up = normalize(up);
    vec3 forward = cross(up, side);
    pose = mat3(side, up, -forward);
    pathOffset = mix(offset0, offset1, blend);
}
#endif

// 统一运动采样：一次求出曲线参数、切线、运输法线与姿态矩阵，
// 并用同一姿态法线计算路径位置补偿。主体 / 图标 / 箭头都只调用这一个入口。
// lutRow 只在 LUT 路径使用（主体 = gl_InstanceID，装饰 = aCargoTrack）。
void cargoMotionFrame(
    float distanceProgress,
    float lutRow,
    out mat3 pose,
    out vec3 pathOffset
) {
    // 真实分拣器货物的世界矩阵由模型抓手逐帧写入，装饰也使用对应的实例矩阵。
    if (aCargoPath.z >= ${CARGO_NATIVE_INSERTER_MODE.toFixed(1)}) {
        pose = mat3(1.0);
        pathOffset = vec3(0.0);
        return;
    }
#ifdef USE_CARGO_LUT
    if (uCargoLutReady > 0.5) {
        cargoMotionFrameLut(distanceProgress, lutRow, pose, pathOffset);
        return;
    }
#endif
    cargoMotionFrameAnalytic(distanceProgress, pose, pathOffset);
}

// 兼容旧调用：只取姿态矩阵时可直接复用统一入口。
mat3 cargoPose(float distanceProgress) {
    mat3 pose;
    vec3 pathOffset;
#ifdef USE_CARGO_LUT
    cargoMotionFrame(distanceProgress, float(gl_InstanceID), pose, pathOffset);
#else
    cargoMotionFrame(distanceProgress, 0.0, pose, pathOffset);
#endif
    return pose;
}

float cargoSizeScale() {
    if (cargoIsInserter()) return inserterLoadScale(cargoMove);
    float scaleIn = aCargoFade.x > 0.0
        ? smoothstep(0.0, aCargoFade.x, cargoMove)
        : 1.0;
    float scaleOut = aCargoFade.y > 0.0
        ? 1.0 - smoothstep(1.0 - aCargoFade.y, 1.0, cargoMove)
        : 1.0;
    return scaleIn * scaleOut;
}`;

/**
 * 货物运动相关的逐实例属性名。
 *
 * 图标 / 箭头使用独立 InstancedMesh，`finish()` 时把可见实例对应的
 * 运动属性复制到装饰几何上：装饰不再共享整条 BufferAttribute，
 * 不可见实例（无图标 / 无箭头）也不会再跑顶点着色器。
 */
export const CARGO_MOTION_ATTRIBUTES = [
    "aCargoPath",
    "aCargoUpStart",
    "aCargoUpEnd",
    "aCargoCurveControl1",
    "aCargoCurveControl2",
    "aCargoCurveEnd",
    "aCargoFade",
] as const;

type CargoMotionAttributeName = (typeof CARGO_MOTION_ATTRIBUTES)[number];

/** 每个运动属性的分量数（与 `CargoGeometry` 的构造保持一致）。 */
const CARGO_MOTION_ATTRIBUTE_SIZES: Record<
    CargoMotionAttributeName,
    number
> = {
    aCargoPath: 4,
    aCargoUpStart: 3,
    aCargoUpEnd: 3,
    aCargoCurveControl1: 3,
    aCargoCurveControl2: 3,
    aCargoCurveEnd: 3,
    aCargoFade: 2,
};

/** 装饰实例 → 原始货物轨迹下标的映射属性（LUT 行号也复用它）。 */
export const CARGO_TRACK_ATTRIBUTE = "aCargoTrack";

/** 给装饰几何补一套独立的运动属性（容量 = 轨迹容量，实际绘制数由 count 裁）。 */
export function addCargoMotionAttributes(
    geometry: BufferGeometry,
    count: number
): void {
    for (const name of CARGO_MOTION_ATTRIBUTES) {
        const size = CARGO_MOTION_ATTRIBUTE_SIZES[name];
        geometry.setAttribute(
            name,
            new InstancedBufferAttribute(new Float32Array(count * size), size)
        );
    }
    geometry.setAttribute(
        CARGO_TRACK_ATTRIBUTE,
        new InstancedBufferAttribute(new Float32Array(count), 1)
    );
}

/** 把第 `sourceIndex` 条轨迹的运动属性复制到装饰几何的第 `targetIndex` 个实例。 */
export function copyCargoMotionAttributes(
    source: BufferGeometry,
    target: BufferGeometry,
    targetIndex: number,
    sourceIndex: number
): void {
    for (const name of CARGO_MOTION_ATTRIBUTES) {
        const from = source.getAttribute(name);
        const to = target.getAttribute(name);
        if (from === undefined || to === undefined) continue;
        const size = Math.min(from.itemSize, to.itemSize);
        const dst = targetIndex * to.itemSize;
        const src = sourceIndex * from.itemSize;
        for (let k = 0; k < size; k++) {
            to.array[dst + k] = from.array[src + k];
        }
    }
}

/** 标记装饰几何上的运动属性需要重传。 */
export function markCargoMotionAttributesDirty(
    geometry: BufferGeometry
): void {
    for (const name of CARGO_MOTION_ATTRIBUTES) {
        const attribute = geometry.getAttribute(name);
        if (attribute !== undefined) attribute.needsUpdate = true;
    }
}

/**
 * 轨迹 LUT 的共享 uniform。
 *
 * 主体、图标、箭头三个材质都指向同一组 uniform 对象，`Cargos.finish()`
 * 只重建一次纹理，三者天然同步。
 */
export interface CargoLutUniforms {
    texture: { value: DataTexture | null };
    size: { value: Vector2 };
    ready: { value: number };
}

export function createCargoLutUniforms(): CargoLutUniforms {
    return {
        texture: { value: null },
        size: { value: new Vector2(1, 1) },
        ready: { value: 0 },
    };
}

/**
 * 只有 WebGL2 才启用 LUT：`gl_InstanceID` 是 GLSL 3.00 的内置变量，
 * WebGL1 下没有等价物；`vertexTextures` 为 0 的设备也直接走解析路径。
 */
export function enableCargoMotionLut(
    parameters: WebGLProgramParametersWithUniforms,
    renderer: WebGLRenderer
): void {
    if (!renderer.capabilities.isWebGL2) return;
    if (!renderer.capabilities.vertexTextures) return;
    parameters.defines = {
        ...parameters.defines,
        USE_CARGO_LUT: "",
    };
}

/** `updateCargoLutTexture()` 读取的轨迹源数据（全部是 `CargoGeometry` 的数组）。 */
export interface CargoLutSource {
    count: number;
    /** stride 4：(段长, 抬升, 曲线模式, 堆叠层数) */
    path: Float32Array;
    upStart: Float32Array;
    upEnd: Float32Array;
    control1: Float32Array;
    control2: Float32Array;
    end: Float32Array;
}

const clamp01 = (value: number): number =>
    value < 0 ? 0 : value > 1 ? 1 : value;

const WORLD_UP = new Vector3(0, 1, 0);
const WORLD_X = new Vector3(1, 0, 0);

function copyArray3(target: Vector3, source: Float32Array, offset: number) {
    target.set(source[offset], source[offset + 1], source[offset + 2]);
}

/**
 * 逐顶点解析 GLSL 的 CPU 版本，共用于构建期烘焙 LUT 和传送带截面扫掠。
 *
 * 这里的每个公式都必须与 `CARGO_MOTION_GLSL` 中的同名函数逐式对应：
 * 一旦 GLSL 侧调整轨迹算法，这里要同步，否则 LUT 与兜底路径会分叉。
 */
export class CargoTrackSampler {
    private readonly c1 = new Vector3();
    private readonly c2 = new Vector3();
    private readonly end = new Vector3();
    private readonly d1 = new Vector3();
    private readonly d2 = new Vector3();
    private readonly upStart = new Vector3();
    private readonly upEnd = new Vector3();

    private readonly endTangent = new Vector3();
    private readonly transportedEnd = new Vector3();
    private readonly targetEnd = new Vector3();
    private readonly tangent = new Vector3();
    private readonly deriv = new Vector3();
    private readonly prevTangent = new Vector3();
    private readonly curTangent = new Vector3();
    private readonly axis = new Vector3();
    private readonly axisRot = new Vector3();
    private readonly rollCross = new Vector3();
    private readonly slerpA = new Vector3();
    private readonly slerpB = new Vector3();
    private readonly curvePosition = new Vector3();
    private readonly chordPoint = new Vector3();
    private readonly offset = new Vector3();
    private readonly forward = new Vector3();
    private readonly side = new Vector3();
    private readonly up = new Vector3();

    private readonly arcPositions = new Float64Array(
        (CARGO_ARC_STEPS + 1) * 3
    );
    private readonly arcSegments = new Float64Array(CARGO_ARC_STEPS);
    private arcLength = 0;
    private cursorSegment = 1;
    private cursorTravelled = 0;

    private distance = 0;
    private curve = false;
    private vertical = false;

    setTrack(source: CargoLutSource, index: number) {
        copyArray3(this.c1, source.control1, index * 3);
        copyArray3(this.c2, source.control2, index * 3);
        copyArray3(this.end, source.end, index * 3);
        copyArray3(this.upStart, source.upStart, index * 3);
        copyArray3(this.upEnd, source.upEnd, index * 3);
        if (this.upStart.lengthSq() > 0) this.upStart.normalize();
        if (this.upEnd.lengthSq() > 0) this.upEnd.normalize();

        this.d1.subVectors(this.c2, this.c1);
        this.d2.subVectors(this.end, this.c2);

        const path = index * 4;
        this.distance = source.path[path];
        const mode = source.path[path + 2] % CARGO_INSERTER_MODE;
        this.curve = mode >= 0.5;
        this.vertical = mode > 1.5;

        this.cursorSegment = 1;
        this.cursorTravelled = 0;
        if (this.curve) {
            this.buildArc();
            if (!this.vertical) {
                this.curveDerivativeAt(1, this.endTangent).normalize();
                this.transportUp(1, this.transportedEnd);
            }
        }
    }

    sample(distanceProgress: number, out: Float32Array, offset: number) {
        const progress = clamp01(distanceProgress);
        const parameter = this.curve
            ? this.parameterAtCursor(distanceProgress)
            : 0;

        if (this.curve) {
            this.curveDerivativeAt(parameter, this.tangent).normalize();
        } else {
            this.tangent.set(0, 0, -1);
        }
        this.upAt(progress, parameter, this.up);

        this.forward
            .copy(this.tangent)
            .addScaledVector(this.up, -this.tangent.dot(this.up));
        if (this.forward.lengthSq() > 1e-8) this.forward.normalize();
        else this.forward.set(0, 0, -1);

        this.side.crossVectors(this.forward, this.up);
        if (this.side.lengthSq() > 0) this.side.normalize();
        this.up.crossVectors(this.side, this.forward);
        if (this.up.lengthSq() > 0) this.up.normalize();

        if (this.curve) {
            // p + up * max(0, -dot(p - chord * along, up))
            this.curvePositionAt(parameter, this.curvePosition);
            const chordLen2 = Math.max(this.end.lengthSq(), 1e-8);
            const along = this.curvePosition.dot(this.end) / chordLen2;
            this.chordPoint.copy(this.end).multiplyScalar(along);
            this.offset.copy(this.curvePosition).sub(this.chordPoint);
            this.curvePosition.addScaledVector(
                this.up,
                Math.max(0, -this.offset.dot(this.up))
            );
        } else {
            this.curvePosition.set(0, 0, -progress * this.distance);
        }

        out[offset] = this.side.x;
        out[offset + 1] = this.side.y;
        out[offset + 2] = this.side.z;
        out[offset + 3] = this.up.x;
        out[offset + 4] = this.up.y;
        out[offset + 5] = this.up.z;
        out[offset + 6] = this.curvePosition.x;
        out[offset + 7] = this.curvePosition.y;
        out[offset + 8] = this.curvePosition.z;
    }

    private buildArc() {
        const positions = this.arcPositions;
        this.curvePositionAt(0, this.curvePosition);
        positions[0] = this.curvePosition.x;
        positions[1] = this.curvePosition.y;
        positions[2] = this.curvePosition.z;

        let total = 0;
        for (let i = 1; i <= CARGO_ARC_STEPS; i++) {
            this.curvePositionAt(
                i / CARGO_ARC_STEPS,
                this.curvePosition
            );
            const current = i * 3;
            const previous = current - 3;
            const dx = this.curvePosition.x - positions[previous];
            const dy = this.curvePosition.y - positions[previous + 1];
            const dz = this.curvePosition.z - positions[previous + 2];
            const segment = Math.sqrt(dx * dx + dy * dy + dz * dz);
            this.arcSegments[i - 1] = segment;
            total += segment;
            positions[current] = this.curvePosition.x;
            positions[current + 1] = this.curvePosition.y;
            positions[current + 2] = this.curvePosition.z;
        }
        this.arcLength = total;
    }

    /**
     * 采样点按进度递增烘焙，游标只前进不后退：
     * 把「每点从头扫 24 段」压成整条轨迹一次 O(24 + K)。
     */
    private parameterAtCursor(distanceProgress: number): number {
        const target = clamp01(distanceProgress) * this.arcLength;
        while (this.cursorSegment < CARGO_ARC_STEPS) {
            const segment = this.arcSegments[this.cursorSegment - 1];
            if (this.cursorTravelled + segment >= target) break;
            this.cursorTravelled += segment;
            this.cursorSegment += 1;
        }
        const segment = this.arcSegments[this.cursorSegment - 1];
        const localT =
            (target - this.cursorTravelled) / Math.max(segment, 1e-6);
        const t0 = (this.cursorSegment - 1) / CARGO_ARC_STEPS;
        const t1 = this.cursorSegment / CARGO_ARC_STEPS;
        return t0 + (t1 - t0) * clamp01(localT);
    }

    private curvePositionAt(t: number, out: Vector3) {
        const u = 1 - t;
        return out
            .copy(this.c1)
            .multiplyScalar(3 * u * u * t)
            .addScaledVector(this.c2, 3 * u * t * t)
            .addScaledVector(this.end, t * t * t);
    }

    private curveDerivativeAt(t: number, out: Vector3) {
        const u = 1 - t;
        return out
            .copy(this.c1)
            .multiplyScalar(3 * u * u)
            .addScaledVector(this.d1, 6 * u * t)
            .addScaledVector(this.d2, 3 * t * t);
    }

    private upAt(progress: number, parameter: number, out: Vector3) {
        if (this.vertical) {
            const start = this.upStart;
            const end = this.upEnd;
            if (start.dot(end) > 0.9999) {
                if (start.dot(WORLD_UP) > 0.9999) {
                    out.copy(WORLD_UP);
                } else if (progress < CARGO_VERTICAL_TIP) {
                    this.slerp(
                        start,
                        WORLD_UP,
                        progress / CARGO_VERTICAL_TIP,
                        out
                    );
                } else {
                    this.slerp(
                        WORLD_UP,
                        end,
                        (progress - CARGO_VERTICAL_TIP) /
                            (1 - CARGO_VERTICAL_TIP),
                        out
                    );
                }
            } else {
                this.slerp(start, end, progress, out);
            }
        } else if (this.curve) {
            this.transportFrameUp(progress, parameter, out);
        } else {
            out.copy(this.upStart);
        }
    }

    private transportUp(targetT: number, out: Vector3) {
        this.curveDerivativeAt(0, this.deriv).normalize();
        this.prevTangent.copy(this.deriv);

        out.copy(this.upStart);
        out.addScaledVector(this.prevTangent, -out.dot(this.prevTangent));
        if (out.lengthSq() < 1e-10) {
            const fallback =
                Math.abs(this.prevTangent.y) < 0.9 ? WORLD_UP : WORLD_X;
            out.copy(fallback).addScaledVector(
                this.prevTangent,
                -fallback.dot(this.prevTangent)
            );
        }
        out.normalize();

        for (let i = 1; i <= CARGO_FRAME_STEPS; i++) {
            const stepT = (targetT * i) / CARGO_FRAME_STEPS;
            this.curveDerivativeAt(stepT, this.deriv).normalize();
            this.curTangent.copy(this.deriv);

            this.axis.crossVectors(this.prevTangent, this.curTangent);
            const axisLength = this.axis.length();
            const cosine = Math.min(
                1,
                Math.max(-1, this.prevTangent.dot(this.curTangent))
            );
            if (axisLength > 1e-5) {
                this.axis.multiplyScalar(1 / axisLength);
                this.rotateAroundAxis(
                    out,
                    this.axis,
                    Math.atan2(axisLength, cosine)
                );
            }
            out.addScaledVector(
                this.curTangent,
                -out.dot(this.curTangent)
            );
            out.normalize();
            this.prevTangent.copy(this.curTangent);
        }
    }

    private transportFrameUp(
        progress: number,
        parameter: number,
        out: Vector3
    ) {
        // 这里复用的 tangent 必须在 transportUp 之前算好，后者会用其它临时向量。
        this.curveDerivativeAt(parameter, this.tangent).normalize();
        this.transportUp(parameter, out);

        this.targetEnd
            .copy(this.upEnd)
            .addScaledVector(this.endTangent, -this.upEnd.dot(this.endTangent));
        this.targetEnd.normalize();

        this.rollCross.crossVectors(this.transportedEnd, this.targetEnd);
        const roll = Math.atan2(
            this.rollCross.dot(this.endTangent),
            Math.min(
                1,
                Math.max(-1, this.transportedEnd.dot(this.targetEnd))
            )
        );
        this.rotateAroundAxis(out, this.tangent, roll * progress);
        out.addScaledVector(this.tangent, -out.dot(this.tangent));
        out.normalize();
    }

    private slerp(a: Vector3, b: Vector3, t: number, out: Vector3) {
        const dot = Math.min(1, Math.max(-1, a.dot(b)));
        const angle = Math.acos(dot);
        const sinAngle = Math.sin(angle);
        if (sinAngle < 1e-5) {
            out.copy(a).lerp(b, t);
            if (out.lengthSq() > 0) out.normalize();
            return;
        }
        this.slerpA.copy(a).multiplyScalar(Math.sin((1 - t) * angle));
        this.slerpB.copy(b).multiplyScalar(Math.sin(t * angle));
        out.copy(this.slerpA)
            .add(this.slerpB)
            .multiplyScalar(1 / sinAngle);
        if (out.lengthSq() > 0) out.normalize();
    }

    private rotateAroundAxis(v: Vector3, axis: Vector3, angle: number) {
        this.axisRot.crossVectors(axis, v);
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const dot = axis.dot(v);
        v.multiplyScalar(c)
            .addScaledVector(this.axisRot, s)
            .addScaledVector(axis, dot * (1 - c));
    }
}

/** 烘焙时的复用缓冲，避免逐采样点分配。 */
const LUT_SAMPLE = new Float32Array(9);
const LUT_BAKE = new CargoTrackSampler();

/**
 * 用当前轨迹属性重建 LUT 纹理。
 *
 * 轨迹数超过上限时把 `ready` 置 0：着色器会回退到逐顶点解析，
 * 旧的纹理立即释放，不会在编辑过程中留下显存泄漏。
 */
export function updateCargoLutTexture(
    uniforms: CargoLutUniforms,
    source: CargoLutSource
): void {
    const texelsPerTrack =
        (CARGO_LUT_SAMPLES + 1) * CARGO_LUT_TEXELS_PER_SAMPLE;
    const totalTexels = source.count * texelsPerTrack;
    const previous = uniforms.texture.value;

    if (source.count <= 0 || totalTexels > CARGO_LUT_MAX_TEXELS) {
        uniforms.ready.value = 0;
        if (previous !== null) {
            uniforms.texture.value = null;
            previous.dispose();
        }
        return;
    }

    const width = Math.min(CARGO_LUT_WIDTH, totalTexels);
    const height = Math.ceil(totalTexels / width);
    const data = new Float32Array(width * height * 4);

    for (let track = 0; track < source.count; track++) {
        LUT_BAKE.setTrack(source, track);
        let texel = track * texelsPerTrack;
        for (let sample = 0; sample <= CARGO_LUT_SAMPLES; sample++) {
            LUT_BAKE.sample(
                sample / CARGO_LUT_SAMPLES,
                LUT_SAMPLE,
                0
            );
            const base = texel * 4;
            data[base] = LUT_SAMPLE[0];
            data[base + 1] = LUT_SAMPLE[1];
            data[base + 2] = LUT_SAMPLE[2];
            data[base + 4] = LUT_SAMPLE[3];
            data[base + 5] = LUT_SAMPLE[4];
            data[base + 6] = LUT_SAMPLE[5];
            data[base + 8] = LUT_SAMPLE[6];
            data[base + 9] = LUT_SAMPLE[7];
            data[base + 10] = LUT_SAMPLE[8];
            texel += CARGO_LUT_TEXELS_PER_SAMPLE;
        }
    }

    const texture = new DataTexture(
        data,
        width,
        height,
        RGBAFormat,
        FloatType
    );
    texture.minFilter = NearestFilter;
    texture.magFilter = NearestFilter;
    texture.wrapS = ClampToEdgeWrapping;
    texture.wrapT = ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;

    uniforms.texture.value = texture;
    uniforms.size.value.set(width, height);
    uniforms.ready.value = 1;

    if (previous !== null) previous.dispose();
}
