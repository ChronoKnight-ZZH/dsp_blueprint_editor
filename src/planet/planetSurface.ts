/**
 * 星球地表贴图（albedo）。
 *
 * 设计目标：
 * - **可替换**：默认资源固定为 `texture-3522.png`；SPA 构建输出固定文件名
 *   `img/texture-3522.png`，库构建复制到 `dist-lib/img/texture-3522.png`，
 *   部署后直接换文件即可（无需重新构建）；也支持构造时传 `url` 覆盖。
 * - **不阻塞首帧**：异步加载，加载完成前保留纯色球体；失败只打日志。
 * - **成本可控**：默认把超过 1024² 的图在 CPU 侧降采样（2048² 的 22 MB 显存
 *   降到约 5.6 MB），并开启 mipmap + 4× 各向异性过滤。
 * - **真实模式**：无外部地图资源时生成无缝海陆反照率与粗糙度图；该图是风格化兜底，
 *   不能替代经过授权的真实地球地图。
 *
 * UV 采用 three `SphereGeometry` 自带的球面 UV + `repeat`：一个贴图重复覆盖
 * 5×5 个蓝图格（赤道处约 6.3 m），板纹尺度与游戏格子一致；极区会有轻微
 * 收束，但金属板风格下可接受（不采用按纬度带重算 UV，避免带边界板宽跳变）。
 */

import {
    ClampToEdgeWrapping,
    DataTexture,
    LinearFilter,
    LinearMipmapLinearFilter,
    NoColorSpace,
    RGBAFormat,
    RepeatWrapping,
    SRGBColorSpace,
    Texture,
    TextureLoader,
} from "three";
import type { MeshStandardMaterial } from "three";
import { assetResolver } from "@lib/asset-resolver";

/** 地表贴图的最长边上限（超过则 CPU 降采样）；2048 → 1024 可省约 16 MB 显存 */
export const PLANET_SURFACE_MAX_SIZE = 1024;

/** 贴图重复次数：`200 × 100` 在球面 UV 上等于每 5×5 格重复一次 */
export const PLANET_SURFACE_REPEAT: readonly [number, number] = [200, 100];

/** 各向异性过滤：4 档足够，带宽比 8/16 档低一半 */
const PLANET_SURFACE_ANISOTROPY = 4;

export interface PlanetSurfaceOptions {
    /**
     * 覆盖默认资源 URL（运行换图）。
     * - 省略：使用 `assetResolver.planetSurfaceUrl()`；
     * - `null` / 空串：不加载贴图，保留纯色地表。
     */
    url?: string | null;
    /** 最长边上限；0 表示不降采样 */
    maxSize?: number;
    /** 贴图重复次数 */
    repeat?: readonly [number, number];
    /** 各向异性过滤档位 */
    anisotropy?: number;
    /** 初始贴图模式；真实模式使用本地生成的无缝海陆图与海陆粗糙度图。 */
    mode?: PlanetSurfaceMode;
}

/** 默认板纹贴图与程序化海陆贴图之间的切换方式。 */
export type PlanetSurfaceMode = "legacy" | "realistic";

export interface PlanetSurfaceHandle {
    /** 切换贴图模式；异步贴图尚未加载时真实模式仍可立即显示。 */
    setMode(mode: PlanetSurfaceMode): void;
    /** 取消尚未完成的加载并释放已上传的贴图 */
    dispose(): void;
}

const EARTH_MAP_WIDTH = 512;
const EARTH_MAP_HEIGHT = 256;

function hash3(x: number, y: number, z: number): number {
    let value = Math.imul(x, 374761393) ^
        Math.imul(y, 668265263) ^
        Math.imul(z, 1442695041);
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise3(x: number, y: number, z: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fy = y - iy;
    const fz = z - iz;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const sz = fz * fz * (3 - 2 * fz);
    const x00 = hash3(ix, iy, iz) * (1 - sx) + hash3(ix + 1, iy, iz) * sx;
    const x10 = hash3(ix, iy + 1, iz) * (1 - sx) + hash3(ix + 1, iy + 1, iz) * sx;
    const x01 = hash3(ix, iy, iz + 1) * (1 - sx) + hash3(ix + 1, iy, iz + 1) * sx;
    const x11 = hash3(ix, iy + 1, iz + 1) * (1 - sx) + hash3(ix + 1, iy + 1, iz + 1) * sx;
    const y0 = x00 * (1 - sy) + x10 * sy;
    const y1 = x01 * (1 - sy) + x11 * sy;
    return y0 * (1 - sz) + y1 * sz;
}

function sphereFbm(x: number, y: number, z: number, scale: number): number {
    let sum = 0;
    let amplitude = 0.5;
    let total = 0;
    for (let octave = 0; octave < 4; octave++) {
        sum += smoothNoise3(x * scale, y * scale, z * scale) * amplitude;
        total += amplitude;
        x = x * 2.03 + 13.1;
        y = y * 2.03 + 7.7;
        z = z * 2.03 + 11.3;
        amplitude *= 0.5;
    }
    return sum / total;
}

function smoothRange(minimum: number, maximum: number, value: number): number {
    const t = Math.min(Math.max((value - minimum) / (maximum - minimum), 0), 1);
    return t * t * (3 - 2 * t);
}

/** 生成低内存占用的无缝海陆反照率和粗糙度图，作为没有外部地球贴图时的兜底。 */
function createEarthTextures(): { albedo: DataTexture; roughness: DataTexture } {
    const pixelCount = EARTH_MAP_WIDTH * EARTH_MAP_HEIGHT;
    const albedoData = new Uint8Array(pixelCount * 4);
    const roughnessData = new Uint8Array(pixelCount * 4);
    for (let y = 0; y < EARTH_MAP_HEIGHT; y++) {
        const latitude = ((y + 0.5) / EARTH_MAP_HEIGHT - 0.5) * Math.PI;
        const cosLatitude = Math.cos(latitude);
        const sinLatitude = Math.sin(latitude);
        for (let x = 0; x < EARTH_MAP_WIDTH; x++) {
            const longitude = ((x + 0.5) / EARTH_MAP_WIDTH - 0.5) * Math.PI * 2;
            const directionX = cosLatitude * Math.sin(longitude);
            const directionY = sinLatitude;
            const directionZ = cosLatitude * Math.cos(longitude);
            const warp = sphereFbm(directionX, directionY, directionZ, 2.5);
            const broad = sphereFbm(
                directionX + (warp - 0.5) * 0.34,
                directionY + (warp - 0.5) * 0.19,
                directionZ - (warp - 0.5) * 0.27,
                3.1
            );
            const detail = sphereFbm(directionX, directionY, directionZ, 12.5);
            const landAmount = smoothRange(0.49, 0.535, broad + (detail - 0.5) * 0.12);
            const biome = sphereFbm(directionX, directionY, directionZ, 7.4);
            const snow = Math.max(
                smoothRange(0.79, 0.94, Math.abs(sinLatitude)),
                smoothRange(0.69, 0.83, detail)
            );

            const oceanShade = 0.76 + detail * 0.38;
            const landGreen = biome > 0.43 && Math.abs(sinLatitude) < 0.82;
            const baseLand = landGreen
                ? [49 + biome * 18, 91 + biome * 32, 45 + biome * 13]
                : [124 + biome * 35, 102 + biome * 29, 61 + biome * 22];
            const index = (y * EARTH_MAP_WIDTH + x) * 4;
            const landColor = baseLand.map((channel) => channel * (1 - snow) + 224 * snow);
            albedoData[index] = Math.round(
                (16 * oceanShade) * (1 - landAmount) + landColor[0] * landAmount
            );
            albedoData[index + 1] = Math.round(
                (55 * oceanShade) * (1 - landAmount) + landColor[1] * landAmount
            );
            albedoData[index + 2] = Math.round(
                (105 * oceanShade) * (1 - landAmount) + landColor[2] * landAmount
            );
            albedoData[index + 3] = 255;
            const roughness = Math.round((78 * (1 - landAmount) + 224 * landAmount));
            roughnessData[index] = 255;
            roughnessData[index + 1] = roughness;
            roughnessData[index + 2] = 255;
            roughnessData[index + 3] = 255;
        }
    }

    const albedo = new DataTexture(
        albedoData,
        EARTH_MAP_WIDTH,
        EARTH_MAP_HEIGHT,
        RGBAFormat
    );
    albedo.name = "planet-procedural-earth-albedo";
    albedo.colorSpace = SRGBColorSpace;
    albedo.wrapS = RepeatWrapping;
    albedo.wrapT = ClampToEdgeWrapping;
    albedo.minFilter = LinearMipmapLinearFilter;
    albedo.magFilter = LinearFilter;
    albedo.generateMipmaps = true;
    albedo.needsUpdate = true;

    const roughness = new DataTexture(
        roughnessData,
        EARTH_MAP_WIDTH,
        EARTH_MAP_HEIGHT,
        RGBAFormat
    );
    roughness.name = "planet-procedural-earth-roughness";
    roughness.colorSpace = NoColorSpace;
    roughness.wrapS = RepeatWrapping;
    roughness.wrapT = ClampToEdgeWrapping;
    roughness.minFilter = LinearMipmapLinearFilter;
    roughness.magFilter = LinearFilter;
    roughness.generateMipmaps = true;
    roughness.needsUpdate = true;
    return { albedo, roughness };
}

/** 把贴图源降到最长边 `maxSize`；无法读取尺寸时原样返回 */
function downscale(
    image: HTMLImageElement,
    maxSize: number
): HTMLImageElement | HTMLCanvasElement {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (maxSize <= 0 || width <= 0 || height <= 0) return image;
    if (Math.max(width, height) <= maxSize) return image;
    if (typeof document === "undefined") return image;

    const scale = maxSize / Math.max(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (context === null) return image;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
}

/**
 * 给星球球体材质挂上地表贴图。
 *
 * 返回句柄必须由调用方在销毁星球时调用；异步加载在 dispose 之后完成时，
 * 会直接丢弃结果，不会把贴图挂到已销毁的材质上。
 */
export function applyPlanetSurfaceTexture(
    material: MeshStandardMaterial,
    options: PlanetSurfaceOptions = {}
): PlanetSurfaceHandle {
    const url =
        options.url === undefined ? assetResolver.planetSurfaceUrl() : options.url;
    const maxSize = options.maxSize ?? PLANET_SURFACE_MAX_SIZE;
    const [repeatX, repeatY] = options.repeat ?? PLANET_SURFACE_REPEAT;
    const anisotropy = options.anisotropy ?? PLANET_SURFACE_ANISOTROPY;

    let disposed = false;
    let legacyTexture: Texture | null = null;
    let earthTextures: ReturnType<typeof createEarthTextures> | null = null;
    let mode = options.mode ?? "legacy";
    const originalMap = material.map;
    const originalRoughnessMap = material.roughnessMap;
    const originalRoughness = material.roughness;

    const applyMode = (nextMode: PlanetSurfaceMode): void => {
        if (disposed) return;
        mode = nextMode;
        if (mode === "realistic") {
            earthTextures ??= createEarthTextures();
            material.map = earthTextures.albedo;
            material.roughnessMap = earthTextures.roughness;
            material.roughness = 1;
        } else {
            material.map = legacyTexture ?? originalMap;
            material.roughnessMap = originalRoughnessMap;
            material.roughness = originalRoughness;
        }
        material.needsUpdate = true;
    };

    if (url !== null && url.length > 0) {
        const loader = new TextureLoader();
        loader.load(
            url,
            (loaded) => {
                if (disposed) {
                    // 加载期间场景已被销毁：只释放资源，不碰材质
                    loaded.dispose();
                    return;
                }
                const source = downscale(loaded.image as HTMLImageElement, maxSize);
                const next = new Texture(source);
                next.name = "planet-surface";
                next.colorSpace = SRGBColorSpace;
                next.wrapS = RepeatWrapping;
                next.wrapT = RepeatWrapping;
                next.repeat.set(repeatX, repeatY);
                next.anisotropy = anisotropy;
                next.minFilter = LinearMipmapLinearFilter;
                next.magFilter = LinearFilter;
                next.generateMipmaps = true;
                next.needsUpdate = true;
                // 原 Texture 仅作为解码载体，不再使用
                loaded.dispose();

                legacyTexture = next;
                if (mode === "legacy") {
                    material.map = next;
                    material.needsUpdate = true;
                }
            },
            undefined,
            () => {
                if (!disposed)
                    console.warn(
                        `[planet] 地表贴图加载失败，保留程序化默认地表：${url}`
                    );
            }
        );
    }
    if (mode === "realistic") applyMode(mode);

    return {
        setMode: applyMode,
        dispose() {
            disposed = true;
            if (material.map === legacyTexture || material.map === earthTextures?.albedo) {
                material.map = originalMap;
            }
            if (material.roughnessMap === earthTextures?.roughness) {
                material.roughnessMap = originalRoughnessMap;
            }
            material.roughness = originalRoughness;
            material.needsUpdate = true;
            legacyTexture?.dispose();
            earthTextures?.albedo.dispose();
            earthTextures?.roughness.dispose();
            legacyTexture = null;
            earthTextures = null;
        },
    };
}
