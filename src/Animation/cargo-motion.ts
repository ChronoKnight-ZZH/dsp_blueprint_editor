import type { BufferGeometry } from "three";

/**
 * 竖直堆叠段两端的「翻面」过渡占比（`cargoMove` 单位，0..0.5）。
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
attribute vec3 aCargoUpStart; // 带身顶面起点法线（实例局部空间）
attribute vec3 aCargoUpEnd;   // 带身顶面终点法线（实例局部空间）
attribute vec3 aCargoCurveControl1; // 三次 Bézier 控制点 1（实例局部空间）
attribute vec3 aCargoCurveControl2; // 三次 Bézier 控制点 2
attribute vec3 aCargoCurveEnd;      // 三次 Bézier 终点
attribute vec2 aCargoFade;  // (fadeIn, fadeOut)：两端各自的淡出宽度，0 = 该端不淡出
uniform float cargoMove;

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
}

// 端点「生成 / 消失」缩放：只在**该端确实断链**时缩放。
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
