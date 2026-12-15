/**
 * 游戏 manifest 大气材质（`environment.atmosphere`）的参数契约。
 *
 * 这里刻意不依赖 three / 后处理模块：单测可以直接校验“缺项、非有限值、半径非法
 * 必须抛错”，不需要 WebGL 或 ESM 版 postprocessing 栈。
 * `planetRenderPass` 只负责把这些参数搬进 uniforms。
 */

/** 游戏 manifest 中 atmosphere 材质的 float 参数（`material.floats` 的键）。 */
export type AtmosphereFloatKey =
    | "_Intensity" | "_AtmoDensity" | "_FogDensity" | "_FarFogDensity"
    | "_FogSaturate" | "_RimFogExp" | "_RimFogPower" | "_SunColorAdd"
    | "_SunColorUse" | "_SunColorSkyUse" | "_SkyAtmosPower";

/** 游戏 manifest 中 atmosphere 材质的 vec4 参数（`material.colors` 的键）。 */
export type AtmosphereColorKey =
    | "_PlanetRadius"
    | "_Color0" | "_Color1" | "_Color2" | "_Color3" | "_Color4"
    | "_Color5" | "_Color6" | "_Color7" | "_Color8"
    | "_ColorF"
    | "_Sky0" | "_Sky1" | "_Sky2" | "_Sky3" | "_Sky4";

/**
 * `manifest.environment.atmosphere` 指向的材质。这里只描述移植用到的两张表：
 * 11 个 float + 16 个 vec4；材质其余字段（textures/blend…）与大气 Pass 无关。
 */
export interface AtmosphereManifest {
    floats: Record<AtmosphereFloatKey, number>;
    colors: Record<AtmosphereColorKey, readonly number[]>;
}

export const ATMOSPHERE_FLOAT_KEYS: readonly AtmosphereFloatKey[] = [
    "_Intensity", "_AtmoDensity", "_FogDensity", "_FarFogDensity",
    "_FogSaturate", "_RimFogExp", "_RimFogPower", "_SunColorAdd",
    "_SunColorUse", "_SunColorSkyUse", "_SkyAtmosPower",
];

/** `_PlanetRadius` 走 Vector3（xyz = 地面/地表/大气外半径），其余 15 个进 vec4。 */
export const ATMOSPHERE_VEC4_KEYS: readonly Exclude<
    AtmosphereColorKey,
    "_PlanetRadius"
>[] = [
    "_Color0", "_Color1", "_Color2", "_Color3", "_Color4",
    "_Color5", "_Color6", "_Color7", "_Color8",
    "_ColorF",
    "_Sky0", "_Sky1", "_Sky2", "_Sky3", "_Sky4",
];

/**
 * 完整校验 manifest 的大气参数：缺项、非有限值、半径非法都直接抛错，
 * 不允许用默认值顶替真实参数（与游戏 `new Ku(...)` 的校验一致）。
 *
 * 半径语义按 Shader 的实际访问方式：
 * - `.x` 地面半径（大气厚度与归一化高度的基准）；
 * - `.y` 行星实体遮挡半径；
 * - `.z` 大气外半径；
 * - `.w` 本 Pass 未使用。
 */
export function validateAtmosphereManifest(manifest: AtmosphereManifest): void {
    if (!manifest || !manifest.floats || !manifest.colors) {
        throw new Error(
            "缺少大气 manifest：请在 options.atmosphereManifest 传入 manifest.environment.atmosphere"
        );
    }
    for (const key of ATMOSPHERE_FLOAT_KEYS) {
        if (!Number.isFinite(manifest.floats[key])) {
            throw new Error(`大气 manifest 的 float 参数 ${key} 缺失或非有限值`);
        }
    }

    const radius = manifest.colors._PlanetRadius;
    if (!Array.isArray(radius) || radius.length !== 4 || !radius.every(Number.isFinite)) {
        throw new Error("大气 manifest 的 _PlanetRadius 必须是长度为 4 的有限数组");
    }
    if (!(radius[0] > 0) || !(radius[1] > 0) || !(radius[2] > radius[0])) {
        throw new Error(
            "大气 manifest 的 _PlanetRadius 非法：需要 0 < 地面/地表半径，且外半径 > 地面半径"
        );
    }

    for (const key of ATMOSPHERE_VEC4_KEYS) {
        const value = manifest.colors[key];
        if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) {
            throw new Error(`大气 manifest 的 ${key} 必须是长度为 4 的有限数组`);
        }
    }
}
