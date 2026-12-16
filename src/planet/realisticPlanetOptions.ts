/**
 * 真实星球模式的无框架配置。
 *
 * 该配置由编辑器与 BlueprintViewer 共用，并在进入 Shader 前补默认值、拒绝非法数值；
 * 首版只负责可选散射大气和程序化云层，旧 Manifest 路径仍是默认行为。
 */

export type RealisticAtmosphereMode = "manifest" | "scattering";
export type RealisticPlanetQuality = "low" | "medium" | "high";
export type RealisticPlanetSurfaceMode = "legacy" | "realistic";

/** 可直接交给后处理 Pass 的完整配置。 */
export interface RealisticPlanetOptions {
    enabled: boolean;
    atmosphere: {
        enabled: boolean;
        mode: RealisticAtmosphereMode;
        height: number;
        rayleighStrength: number;
        mieStrength: number;
        mieAnisotropy: number;
        rimIntensity: number;
        exposure: number;
    };
    clouds: {
        enabled: boolean;
        bottomHeight: number;
        topHeight: number;
        density: number;
        coverage: number;
        opacity: number;
        rotationSpeed: number;
        nearFadeStart: number;
        nearFadeEnd: number;
    };
    quality: {
        preset: RealisticPlanetQuality;
        atmosphereSteps: number;
        cloudSteps: number;
    };
    surface: {
        enabled: boolean;
        mode: RealisticPlanetSurfaceMode;
    };
}

/** 用户可按需覆盖的配置；省略字段使用 {@link DEFAULT_REALISTIC_PLANET_OPTIONS}。 */
export type RealisticPlanetOptionsInput = {
    enabled?: boolean;
    atmosphere?: Partial<RealisticPlanetOptions["atmosphere"]>;
    clouds?: Partial<RealisticPlanetOptions["clouds"]>;
    quality?: Partial<RealisticPlanetOptions["quality"]>;
    surface?: Partial<RealisticPlanetOptions["surface"]>;
};

/** 新效果默认关闭，避免升级时改变既有 Manifest 外观和嵌入端截图。 */
export const DEFAULT_REALISTIC_PLANET_OPTIONS: RealisticPlanetOptions = {
    enabled: false,
    atmosphere: {
        enabled: true,
        mode: "scattering",
        height: 6,
        rayleighStrength: 0.9,
        mieStrength: 0.25,
        mieAnisotropy: 0.76,
        rimIntensity: 0.28,
        exposure: 1,
    },
    clouds: {
        enabled: true,
        bottomHeight: 0.8,
        topHeight: 3.6,
        density: 0.8,
        coverage: 0.48,
        opacity: 0.9,
        rotationSpeed: 0.0007,
        nearFadeStart: 1.5,
        nearFadeEnd: 12,
    },
    quality: {
        preset: "medium",
        atmosphereSteps: 10,
        cloudSteps: 8,
    },
    surface: {
        enabled: true,
        mode: "realistic",
    },
};

function finiteInRange(
    name: string,
    value: number,
    minimum: number,
    maximum: number
): void {
    if (!Number.isFinite(value) || value < minimum || value > maximum) {
        throw new RangeError(
            `真实星球参数 ${name} 必须是 ${minimum} 到 ${maximum} 之间的有限数值`
        );
    }
}

/** 合并默认值并验证所有 Shader 参数；非法配置在创建 GPU 资源前失败。 */
export function resolveRealisticPlanetOptions(
    input: RealisticPlanetOptionsInput = {}
): RealisticPlanetOptions {
    const qualityPreset = input.quality?.preset ??
        DEFAULT_REALISTIC_PLANET_OPTIONS.quality.preset;
    const presetSteps: Record<RealisticPlanetQuality, { atmosphere: number; clouds: number }> = {
        low: { atmosphere: 8, clouds: 4 },
        medium: { atmosphere: 10, clouds: 8 },
        high: { atmosphere: 16, clouds: 12 },
    };
    const result: RealisticPlanetOptions = {
        enabled: input.enabled ?? DEFAULT_REALISTIC_PLANET_OPTIONS.enabled,
        atmosphere: {
            ...DEFAULT_REALISTIC_PLANET_OPTIONS.atmosphere,
            ...input.atmosphere,
        },
        clouds: {
            ...DEFAULT_REALISTIC_PLANET_OPTIONS.clouds,
            ...input.clouds,
        },
        quality: {
            ...DEFAULT_REALISTIC_PLANET_OPTIONS.quality,
            ...input.quality,
            preset: qualityPreset,
            atmosphereSteps: input.quality?.atmosphereSteps ??
                presetSteps[qualityPreset]?.atmosphere ??
                DEFAULT_REALISTIC_PLANET_OPTIONS.quality.atmosphereSteps,
            cloudSteps: input.quality?.cloudSteps ??
                presetSteps[qualityPreset]?.clouds ??
                DEFAULT_REALISTIC_PLANET_OPTIONS.quality.cloudSteps,
        },
        surface: {
            ...DEFAULT_REALISTIC_PLANET_OPTIONS.surface,
            ...input.surface,
        },
    };
    if (typeof result.enabled !== "boolean" ||
        typeof result.atmosphere.enabled !== "boolean" ||
        typeof result.clouds.enabled !== "boolean" ||
        typeof result.surface.enabled !== "boolean") {
        throw new TypeError("真实星球开关必须是布尔值");
    }
    if (result.atmosphere.mode !== "manifest" &&
        result.atmosphere.mode !== "scattering") {
        throw new TypeError("真实星球 atmosphere.mode 仅支持 manifest 或 scattering");
    }
    if (!["low", "medium", "high"].includes(result.quality.preset)) {
        throw new TypeError("真实星球 quality.preset 仅支持 low、medium 或 high");
    }
    if (result.surface.mode !== "legacy" && result.surface.mode !== "realistic") {
        throw new TypeError("真实星球 surface.mode 仅支持 legacy 或 realistic");
    }

    const atmosphere = result.atmosphere;
    finiteInRange("atmosphere.height", atmosphere.height, 0.1, 40);
    finiteInRange("atmosphere.rayleighStrength", atmosphere.rayleighStrength, 0, 4);
    finiteInRange("atmosphere.mieStrength", atmosphere.mieStrength, 0, 4);
    finiteInRange("atmosphere.mieAnisotropy", atmosphere.mieAnisotropy, 0, 0.95);
    finiteInRange("atmosphere.rimIntensity", atmosphere.rimIntensity, 0, 4);
    finiteInRange("atmosphere.exposure", atmosphere.exposure, 0, 4);

    const clouds = result.clouds;
    finiteInRange("clouds.bottomHeight", clouds.bottomHeight, 0, 20);
    finiteInRange("clouds.topHeight", clouds.topHeight, 0.1, 30);
    if (clouds.topHeight <= clouds.bottomHeight) {
        throw new RangeError("真实星球参数 clouds.topHeight 必须大于 bottomHeight");
    }
    finiteInRange("clouds.density", clouds.density, 0, 4);
    finiteInRange("clouds.coverage", clouds.coverage, 0, 1);
    finiteInRange("clouds.opacity", clouds.opacity, 0, 1);
    finiteInRange("clouds.rotationSpeed", clouds.rotationSpeed, -0.02, 0.02);
    finiteInRange("clouds.nearFadeStart", clouds.nearFadeStart, 0, 100);
    finiteInRange("clouds.nearFadeEnd", clouds.nearFadeEnd, 0, 200);
    if (clouds.nearFadeEnd <= clouds.nearFadeStart) {
        throw new RangeError("真实星球参数 clouds.nearFadeEnd 必须大于 nearFadeStart");
    }

    finiteInRange("quality.atmosphereSteps", result.quality.atmosphereSteps, 4, 16);
    finiteInRange("quality.cloudSteps", result.quality.cloudSteps, 2, 16);
    if (!Number.isInteger(result.quality.atmosphereSteps) ||
        !Number.isInteger(result.quality.cloudSteps)) {
        throw new RangeError("真实星球采样步数必须是整数");
    }
    return result;
}
