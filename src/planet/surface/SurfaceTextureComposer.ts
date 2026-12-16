import {
    CanvasTexture,
    ClampToEdgeWrapping,
    LinearFilter,
    LinearMipmapLinearFilter,
    RepeatWrapping,
    SRGBColorSpace,
} from "three";
import type { PlanetSurfaceTextureUrls } from "@/lib/assets/types";
import {
    DEFAULT_PLANET_MAP_CONFIG,
    PlanetMapGenerator,
} from "../generation/PlanetMapGenerator";
import type {
    PlanetMapConfig,
    PlanetMapResult,
} from "../generation/PlanetMapGenerator";

/** 三种可平铺的地表纹理在最终全球贴图中的重复次数。 */
export interface SurfaceTextureRepeat {
    ocean: readonly [number, number];
    desert: readonly [number, number];
    forest: readonly [number, number];
}

/** 合成贴图的输出尺寸及采样质量。 */
export interface SurfaceComposerOptions {
    width: number;
    height: number;
    repeat: SurfaceTextureRepeat;
    anisotropy: number;
}

/** 默认输出 2048×1024 全球贴图，并按地表类型控制纹理尺度。 */
export const DEFAULT_SURFACE_COMPOSER_OPTIONS: SurfaceComposerOptions = {
    width: 2048,
    height: 1024,
    repeat: {
        ocean: [6, 3],
        desert: [12, 6],
        forest: [16, 8],
    },
    anisotropy: 4,
};

/** 地表权重、输出尺寸或纹理质量的可选覆盖。 */
export interface GenerateSurfaceOptions {
    map?: Partial<PlanetMapConfig>;
    composer?: Partial<Omit<SurfaceComposerOptions, "repeat">> & {
        repeat?: Partial<SurfaceTextureRepeat>;
    };
    signal?: AbortSignal;
}

const ROWS_PER_SLICE = 4;

function createAbortError(): Error {
    const error = new Error("星球地表生成已取消");
    error.name = "AbortError";
    return error;
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw createAbortError();
}

async function yieldToMainThread(signal?: AbortSignal): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    throwIfAborted(signal);
}

function loadImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        let settled = false;

        const cleanup = () => {
            signal?.removeEventListener("abort", onAbort);
            image.onload = null;
            image.onerror = null;
        };
        const onAbort = () => {
            if (settled) return;
            settled = true;
            cleanup();
            image.src = "";
            reject(createAbortError());
        };

        image.crossOrigin = "anonymous";
        image.onload = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(image);
        };
        image.onerror = () => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(`[planet] 地表纹理加载失败：${url}`));
        };

        if (signal?.aborted) {
            onAbort();
            return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        image.src = url;
    });
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function getContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) {
        throw new Error("[planet] 无法创建地表合成用的 2D Canvas");
    }
    return context;
}

/** 将一张局部材质重复绘制到全球尺寸，读取后用于分块逐像素合成。 */
function createTiledLayer(
    image: HTMLImageElement,
    width: number,
    height: number,
    repeat: readonly [number, number]
): ImageData {
    const canvas = createCanvas(width, height);
    const context = getContext(canvas);
    const tileWidth = width / repeat[0];
    const tileHeight = height / repeat[1];
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";

    for (let y = 0; y < repeat[1]; y++) {
        for (let x = 0; x < repeat[0]; x++) {
            context.drawImage(
                image,
                x * tileWidth,
                y * tileHeight,
                tileWidth,
                tileHeight
            );
        }
    }

    return context.getImageData(0, 0, width, height);
}

function sampleWeight(
    map: PlanetMapResult,
    channel: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    fractionX: number,
    fractionY: number
): number {
    const { width, weights } = map;
    const topLeft = weights[(y0 * width + x0) * 3 + channel];
    const topRight = weights[(y0 * width + x1) * 3 + channel];
    const bottomLeft = weights[(y1 * width + x0) * 3 + channel];
    const bottomRight = weights[(y1 * width + x1) * 3 + channel];
    const top = topLeft + (topRight - topLeft) * fractionX;
    const bottom = bottomLeft + (bottomRight - bottomLeft) * fractionX;
    return top + (bottom - top) * fractionY;
}

/** 对输出贴图按行分块混合；让出主线程，避免打开编辑器时长时间卡住输入。 */
async function composePixels(
    ocean: ImageData,
    desert: ImageData,
    forest: ImageData,
    map: PlanetMapResult,
    width: number,
    height: number,
    signal?: AbortSignal
): Promise<ImageData> {
    const result = new ImageData(width, height);
    const output = result.data;
    const oceanData = ocean.data;
    const desertData = desert.data;
    const forestData = forest.data;

    for (let py = 0; py < height; py++) {
        const sourceY = (py / (height - 1)) * (map.height - 1);
        const y0 = Math.floor(sourceY);
        const y1 = Math.min(map.height - 1, y0 + 1);
        const fractionY = sourceY - y0;
        const rowOffset = py * width * 4;

        for (let px = 0; px < width; px++) {
            // X 方向按周期采样，首尾不重复像素，球体 UV 接缝可无缝回绕。
            const sourceX = (px / width) * map.width;
            const floorX = Math.floor(sourceX);
            const x0 = floorX % map.width;
            const x1 = (x0 + 1) % map.width;
            const fractionX = sourceX - floorX;
            let oceanWeight = sampleWeight(
                map, 0, x0, x1, y0, y1, fractionX, fractionY
            );
            let desertWeight = sampleWeight(
                map, 1, x0, x1, y0, y1, fractionX, fractionY
            );
            let forestWeight = sampleWeight(
                map, 2, x0, x1, y0, y1, fractionX, fractionY
            );
            const totalWeight = oceanWeight + desertWeight + forestWeight;
            if (totalWeight > 0.00001) {
                oceanWeight /= totalWeight;
                desertWeight /= totalWeight;
                forestWeight /= totalWeight;
            } else {
                oceanWeight = 1;
                desertWeight = 0;
                forestWeight = 0;
            }

            const pixelOffset = rowOffset + px * 4;
            output[pixelOffset] = Math.round(
                oceanData[pixelOffset] * oceanWeight +
                desertData[pixelOffset] * desertWeight +
                forestData[pixelOffset] * forestWeight
            );
            output[pixelOffset + 1] = Math.round(
                oceanData[pixelOffset + 1] * oceanWeight +
                desertData[pixelOffset + 1] * desertWeight +
                forestData[pixelOffset + 1] * forestWeight
            );
            output[pixelOffset + 2] = Math.round(
                oceanData[pixelOffset + 2] * oceanWeight +
                desertData[pixelOffset + 2] * desertWeight +
                forestData[pixelOffset + 2] * forestWeight
            );
            output[pixelOffset + 3] = 255;
        }

        if ((py + 1) % ROWS_PER_SLICE === 0) await yieldToMainThread(signal);
    }

    return result;
}

/**
 * 异步加载地表图片并生成单张全球 CanvasTexture。
 * 贴图由调用方材质句柄持有和释放；失败时由调用方保持纯色地表。
 */
export async function generateSurfaceTexture(
    urls: PlanetSurfaceTextureUrls,
    options: GenerateSurfaceOptions = {}
): Promise<CanvasTexture> {
    const mapConfig = { ...DEFAULT_PLANET_MAP_CONFIG, ...options.map };
    const composerOptions: SurfaceComposerOptions = {
        ...DEFAULT_SURFACE_COMPOSER_OPTIONS,
        ...options.composer,
        repeat: {
            ...DEFAULT_SURFACE_COMPOSER_OPTIONS.repeat,
            ...options.composer?.repeat,
        },
    };
    const { width, height, repeat, anisotropy } = composerOptions;
    if (width < 2 || height < 2) {
        throw new RangeError("星球地表贴图宽高都必须至少为 2");
    }
    for (const [name, value] of Object.entries(repeat)) {
        if (value[0] < 1 || value[1] < 1) {
            throw new RangeError(`[planet] ${name} 地表纹理重复次数必须大于 0`);
        }
    }

    throwIfAborted(options.signal);
    const [oceanImage, desertImage, forestImage] = await Promise.all([
        loadImage(urls.ocean, options.signal),
        loadImage(urls.desert, options.signal),
        loadImage(urls.forest, options.signal),
    ]);
    throwIfAborted(options.signal);

    const map = await new PlanetMapGenerator(mapConfig).generate(options.signal);
    throwIfAborted(options.signal);

    const oceanLayer = createTiledLayer(
        oceanImage, width, height, repeat.ocean
    );
    const desertLayer = createTiledLayer(
        desertImage, width, height, repeat.desert
    );
    const forestLayer = createTiledLayer(
        forestImage, width, height, repeat.forest
    );
    const result = await composePixels(
        oceanLayer,
        desertLayer,
        forestLayer,
        map,
        width,
        height,
        options.signal
    );
    throwIfAborted(options.signal);

    const canvas = createCanvas(width, height);
    getContext(canvas).putImageData(result, 0, 0);

    const texture = new CanvasTexture(canvas);
    texture.name = "planet-procedural-surface";
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = ClampToEdgeWrapping;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    return texture;
}
