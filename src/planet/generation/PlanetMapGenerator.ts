import { Noise3D } from "./Noise3D";

/** 全球地表权重图的生成参数；陆地覆盖率按球面面积计算。 */
export interface PlanetMapConfig {
    seed: number;
    width: number;
    height: number;
    landCoverage: number;
    continentScale: number;
    biomeScale: number;
    coastWidth: number;
    transitionWidth: number;
    desertCoverage: number;
}

/** 每个像素按 Ocean、Desert、Forest 顺序保存归一化权重。 */
export interface PlanetMapResult {
    width: number;
    height: number;
    weights: Float32Array;
    seaLevel: number;
}

/** 默认生成固定种子的 65% 陆地星球，低分辨率权重稍后插值到最终贴图。 */
export const DEFAULT_PLANET_MAP_CONFIG: PlanetMapConfig = {
    seed: 3522,
    width: 512,
    height: 256,
    landCoverage: 65,
    continentScale: 1.8,
    biomeScale: 3.2,
    coastWidth: 0.035,
    transitionWidth: 0.12,
    desertCoverage: 35,
};

const ROWS_PER_SLICE = 8;
const SEA_LEVEL_SEARCH_STEPS = 20;

function clamp01(value: number): number {
    return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
    const t = clamp01((value - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
}

function abortError(): Error {
    const error = new Error("星球地表生成已取消");
    error.name = "AbortError";
    return error;
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw abortError();
}

async function yieldToMainThread(signal?: AbortSignal): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    throwIfAborted(signal);
}

/**
 * 按经纬度采样全球高度、陆海与气候权重。
 * 噪声用单位球面坐标，海平面按纬度面积权重搜索；分块让出主线程供 SPA 与库共用。
 */
export class PlanetMapGenerator {
    private readonly config: PlanetMapConfig;
    private readonly continentNoise: Noise3D;
    private readonly detailNoise: Noise3D;
    private readonly moistureNoise: Noise3D;

    constructor(config: Partial<PlanetMapConfig> = {}) {
        this.config = { ...DEFAULT_PLANET_MAP_CONFIG, ...config };
        this.continentNoise = new Noise3D(this.config.seed);
        this.detailNoise = new Noise3D(this.config.seed + 1013);
        this.moistureNoise = new Noise3D(this.config.seed + 7919);
    }

    async generate(signal?: AbortSignal): Promise<PlanetMapResult> {
        const {
            width,
            height,
            continentScale,
            biomeScale,
            landCoverage,
            coastWidth,
            transitionWidth,
            desertCoverage,
        } = this.config;
        if (width < 2 || height < 2) {
            throw new RangeError("星球地表权重图宽高都必须至少为 2");
        }

        const latitudeCos = new Float32Array(height);
        const latitudeSin = new Float32Array(height);
        const rowArea = new Float32Array(height);
        let totalAreaWeight = 0;
        for (let py = 0; py < height; py++) {
            const latitude = (0.5 - py / (height - 1)) * Math.PI;
            latitudeCos[py] = Math.cos(latitude);
            latitudeSin[py] = Math.sin(latitude);
            rowArea[py] = Math.max(0, latitudeCos[py]);
            totalAreaWeight += rowArea[py] * width;
        }

        const longitudeCos = new Float32Array(width);
        const longitudeSin = new Float32Array(width);
        for (let px = 0; px < width; px++) {
            const longitude = (px / width - 0.5) * Math.PI * 2;
            longitudeCos[px] = Math.cos(longitude);
            longitudeSin[px] = Math.sin(longitude);
        }

        const heights = new Float32Array(width * height);
        let minimumHeight = Infinity;
        let maximumHeight = -Infinity;

        for (let py = 0; py < height; py++) {
            const cosLatitude = latitudeCos[py];
            const sinLatitude = latitudeSin[py];
            for (let px = 0; px < width; px++) {
                const x = cosLatitude * longitudeCos[px];
                const y = sinLatitude;
                const z = cosLatitude * longitudeSin[px];
                const continent = this.continentNoise.fbm(
                    x * continentScale,
                    y * continentScale,
                    z * continentScale,
                    3,
                    0.52,
                    2
                );
                const detail = this.detailNoise.fbm(
                    x * continentScale * 2.1,
                    y * continentScale * 2.1,
                    z * continentScale * 2.1,
                    3,
                    0.5,
                    2
                );
                const value = continent * 0.84 + detail * 0.16;
                const index = py * width + px;
                heights[index] = value;
                minimumHeight = Math.min(minimumHeight, value);
                maximumHeight = Math.max(maximumHeight, value);
            }
            if ((py + 1) % ROWS_PER_SLICE === 0) await yieldToMainThread(signal);
        }

        const targetLand = clamp01(landCoverage / 100);
        const coast = Math.max(0.0001, coastWidth);
        let lowerSeaLevel = minimumHeight - coast;
        let upperSeaLevel = maximumHeight + coast;

        // 搜索软海岸权重的球面面积平均值，避免等经纬像素把极区算得过重。
        for (let step = 0; step < SEA_LEVEL_SEARCH_STEPS; step++) {
            throwIfAborted(signal);
            const seaLevel = (lowerSeaLevel + upperSeaLevel) * 0.5;
            let weightedLand = 0;
            for (let py = 0; py < height; py++) {
                const rowOffset = py * width;
                const area = rowArea[py];
                for (let px = 0; px < width; px++) {
                    weightedLand += smoothstep(
                        seaLevel - coast,
                        seaLevel + coast,
                        heights[rowOffset + px]
                    ) * area;
                }
            }
            if (weightedLand / totalAreaWeight > targetLand) {
                lowerSeaLevel = seaLevel;
            } else {
                upperSeaLevel = seaLevel;
            }
            await yieldToMainThread(signal);
        }
        const seaLevel = (lowerSeaLevel + upperSeaLevel) * 0.5;

        const weights = new Float32Array(width * height * 3);
        const desertThreshold = 0.5 + (50 - desertCoverage) * 0.002;
        const coastWidthSafe = coast;
        const transition = Math.max(0.0001, transitionWidth);

        for (let py = 0; py < height; py++) {
            const cosLatitude = latitudeCos[py];
            const sinLatitude = latitudeSin[py];
            for (let px = 0; px < width; px++) {
                const x = cosLatitude * longitudeCos[px];
                const y = sinLatitude;
                const z = cosLatitude * longitudeSin[px];
                const index = py * width + px;
                const land = smoothstep(
                    seaLevel - coastWidthSafe,
                    seaLevel + coastWidthSafe,
                    heights[index]
                );
                const temperature = Math.pow(
                    Math.max(0, 1 - Math.abs(y)),
                    0.8
                );
                const moistureRaw = this.moistureNoise.fbm(
                    x * biomeScale,
                    y * biomeScale,
                    z * biomeScale,
                    3,
                    0.5,
                    2
                );
                const moisture = clamp01((moistureRaw + 1) * 0.5);
                const dryness = (1 - moisture) * 0.58 + temperature * 0.42;
                const desert = smoothstep(
                    desertThreshold - transition,
                    desertThreshold + transition,
                    dryness
                );
                const offset = index * 3;
                weights[offset] = 1 - land;
                weights[offset + 1] = land * desert;
                weights[offset + 2] = land * (1 - desert);
            }
            if ((py + 1) % ROWS_PER_SLICE === 0) await yieldToMainThread(signal);
        }

        return { width, height, weights, seaLevel };
    }
}
