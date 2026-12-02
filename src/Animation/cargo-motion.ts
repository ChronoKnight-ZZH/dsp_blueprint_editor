import type { BufferGeometry } from "three";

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

/**
 * 货物运动 GLSL：轨迹属性 + 位置 / 切线 / 姿态函数。
 *
 * `cargos.ts` 的货物本体、`cargo-decor.ts` 的图标与箭头都必须使用这一份，
 * 保证三者的位置、朝向、淡入淡出严格同步。使用方只需把它插到
 * `#include <common>` 之后，再按各自的几何偏移调用 `cargoPose()` /
 * `cargoPathPosition()`。
 */
export const CARGO_MOTION_GLSL = `
attribute vec4 aCargoPath;   // (段长, 抬升, 曲线开关, 堆叠层数)
attribute vec3 aCargoUpStart;
attribute vec3 aCargoUpEnd;
attribute vec3 aCargoCurveControl1;
attribute vec3 aCargoCurveControl2;
attribute vec3 aCargoCurveEnd;
attribute vec2 aCargoFade;
uniform float cargoMove;

// 不增加逐实例 Attribute：在着色器中采样弧长并反解 Bézier 参数。
#define CARGO_ARC_STEPS 24
#define CARGO_FRAME_STEPS 12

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
    return aCargoPath.z < 0.5 ? distanceProgress : cargoCurveParameter(distanceProgress);
}

vec3 cargoPathTangent(float distanceProgress) {
    if (aCargoPath.z < 0.5) return vec3(0.0, 0.0, -1.0);
    vec3 tangent = cargoCurveDerivativeAt(cargoPathParameter(distanceProgress));
    float tangentLength = length(tangent);
    return tangentLength > 1e-5 ? tangent / tangentLength : normalize(aCargoCurveEnd);
}

// 曲线中心位置；只保留小幅单侧补偿，修正轻微穿面误差。
vec3 cargoPathPosition(float distanceProgress, vec3 up) {
    if (aCargoPath.z < 0.5) return vec3(0.0, 0.0, -distanceProgress * aCargoPath.x);
    vec3 p = cargoCurvePositionAt(cargoPathParameter(distanceProgress));
    vec3 chord = aCargoCurveEnd;
    float chordLen2 = max(dot(chord, chord), 1e-8);
    vec3 offset = p - chord * (dot(p, chord) / chordLen2);
    return p + up * max(0.0, -dot(offset, up));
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
vec3 cargoUpAt(float distanceProgress) {
    float progress = cargoPathAlong(distanceProgress);
    if (aCargoPath.z > 1.5) {
        vec3 wall = vec3(0.0, 1.0, 0.0);
        vec3 start = normalize(aCargoUpStart);
        vec3 end = normalize(aCargoUpEnd);
        if (dot(start, end) > 0.9999) {
            if (dot(start, wall) > 0.9999) return wall;
            return progress < ${CARGO_VERTICAL_TIP.toFixed(2)}
                ? cargoSlerp(start, wall, progress / ${CARGO_VERTICAL_TIP.toFixed(2)})
                : cargoSlerp(wall, end, (progress - ${CARGO_VERTICAL_TIP.toFixed(2)}) / ${(1 - CARGO_VERTICAL_TIP).toFixed(2)});
        }
        return cargoSlerp(start, end, progress);
    }
    if (aCargoPath.z < 0.5) return normalize(aCargoUpStart);
    float parameter = cargoPathParameter(progress);
    return cargoTransportFrameUp(progress, parameter);
}

mat3 cargoPose(float distanceProgress) {
    vec3 up = cargoUpAt(distanceProgress);
    vec3 tangent = cargoPathTangent(distanceProgress);
    vec3 fwd = tangent - up * dot(tangent, up);
    float fwdLen = length(fwd);
    fwd = fwdLen > 1e-4 ? fwd / fwdLen : vec3(0.0, 0.0, -1.0);
    vec3 side = normalize(cross(fwd, up));
    up = normalize(cross(side, fwd));
    return mat3(side, up, -fwd);
}

float cargoSizeScale() {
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
 * 图标 / 箭头使用独立 InstancedMesh，但直接**共享**货物本体的属性对象：
 * 同一条 BufferAttribute 只上传一次 GPU，`finish()` / 运行时写入也只需改
 * 一处，装饰物不会出现「慢一帧」的同步问题。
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

/**
 * 把货物本体的运动属性挂到装饰几何上（共享同一个 BufferAttribute）。
 *
 * `instanceMatrix` 不在几何上：InstancedMesh 把它挂在**对象**上，
 * 装饰网格创建后由 `Cargos` 直接指向同一个 `instanceMatrix` 属性。
 */

/** 把货物本体的运动属性挂到装饰几何上（共享同一个 BufferAttribute）。 */
export function shareCargoMotionAttributes(
    source: BufferGeometry,
    target: BufferGeometry
): void {
    for (const name of CARGO_MOTION_ATTRIBUTES) {
        const attribute = source.getAttribute(name);
        if (attribute !== undefined) target.setAttribute(name, attribute);
    }
}
