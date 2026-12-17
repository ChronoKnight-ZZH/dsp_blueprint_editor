/**
 * 星球大气 / 云层 / 天空效果的构建期统一开关解析。
 *
 * 唯一配置源是 `config/persistence.config.js` 的 `monochromeThemes`：
 * 编辑器构建注入 `.web`，发布库构建注入 `.lib`（同一个 DefinePlugin 常量）。
 * 网页端与 lib 端在 `false` 时的目标不同，所以这里把「构建开关 + 目标产物」
 * 收敛成同一份效果决策，调用方不再各自拼条件。
 */

export type PlanetEffectsTarget = "web" | "lib";

export interface PlanetEffectsConfig {
    /** 是否启用 Manifest 大气（来自游戏 manifest 的旧大气 Pass 路径）。 */
    manifestAtmosphere: boolean;
    /** 是否启用真实散射大气与程序化云层（走 realisticPlanet 路径）。 */
    realisticPlanet: boolean;
    /** 是否启用 skyGradient 里的星球边缘光（ring / halo）。 */
    skyRim: boolean;
    /** 是否启用 skyGradient 里的大气雾带 / 地平线辉光（星空保留）。 */
    skyAtmosphere: boolean;
}

export function resolvePlanetEffectsConfig(
    legacyEnabled: boolean,
    target: PlanetEffectsTarget
): PlanetEffectsConfig {
    if (legacyEnabled) {
        return {
            manifestAtmosphere: true,
            realisticPlanet: false,
            skyRim: true,
            skyAtmosphere: true,
        };
    }
    if (target === "web") {
        return {
            manifestAtmosphere: false,
            realisticPlanet: true,
            skyRim: false,
            skyAtmosphere: true,
        };
    }
    // lib 端关闭全部大气层 / 云层 / skyGradient 大气效果，仅保留星空背景。
    return {
        manifestAtmosphere: false,
        realisticPlanet: false,
        skyRim: false,
        skyAtmosphere: false,
    };
}

declare const __DSP_MONOCHROME_THEMES_ENABLED__: boolean | null | undefined;

/** 读取当前构建注入的全局开关；未注入时与 theme.ts 一致回落到开启。 */
export function isLegacyAtmosphereEnabled(): boolean {
    return typeof __DSP_MONOCHROME_THEMES_ENABLED__ === "undefined" ||
        __DSP_MONOCHROME_THEMES_ENABLED__ === null
        ? true
        : __DSP_MONOCHROME_THEMES_ENABLED__ === true;
}

export function getPlanetEffectsConfig(
    target: PlanetEffectsTarget
): PlanetEffectsConfig {
    return resolvePlanetEffectsConfig(isLegacyAtmosphereEnabled(), target);
}
