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
 *
 * UV 采用 three `SphereGeometry` 自带的球面 UV + `repeat`：一个贴图重复覆盖
 * 5×5 个蓝图格（赤道处约 6.3 m），板纹尺度与游戏格子一致；极区会有轻微
 * 收束，但金属板风格下可接受（不采用按纬度带重算 UV，避免带边界板宽跳变）。
 */

import {
    CanvasTexture,
    LinearFilter,
    LinearMipmapLinearFilter,
    RepeatWrapping,
    SRGBColorSpace,
    Texture,
    TextureLoader,
} from "three";
import type { MeshStandardMaterial } from "three";
import { assetResolver } from "@lib/asset-resolver";
import { generateSurfaceTexture } from "./surface/SurfaceTextureComposer";
import type { GenerateSurfaceOptions } from "./surface/SurfaceTextureComposer";
import type { PlanetSurfaceTextureUrls } from "@/lib/assets/types";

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
}

export interface PlanetSurfaceHandle {
    /** 取消尚未完成的加载并释放已上传的贴图 */
    dispose(): void;
}

/** 程序化地表的可配置资源；未传纹理时使用构建内置的三张图片。 */
export interface ProceduralPlanetSurfaceOptions extends GenerateSurfaceOptions {
    textures?: PlanetSurfaceTextureUrls;
}

/** 程序化地表句柄；ready 在成功、失败或取消后都会完成。 */
export interface ProceduralPlanetSurfaceHandle extends PlanetSurfaceHandle {
    ready: Promise<void>;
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
    if (url === null || url.length === 0) {
        return { dispose() {} };
    }

    const maxSize = options.maxSize ?? PLANET_SURFACE_MAX_SIZE;
    const [repeatX, repeatY] = options.repeat ?? PLANET_SURFACE_REPEAT;
    const anisotropy = options.anisotropy ?? PLANET_SURFACE_ANISOTROPY;

    let disposed = false;
    let texture: Texture | null = null;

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

            texture = next;
            material.map = next;
            material.needsUpdate = true;
        },
        undefined,
        () => {
            if (!disposed)
                console.warn(
                    `[planet] 地表贴图加载失败，保留纯色地表：${url}`
                );
        }
    );

    return {
        dispose() {
            disposed = true;
            if (texture === null) return;
            if (material.map === texture) {
                material.map = null;
                material.needsUpdate = true;
            }
            texture.dispose();
            texture = null;
        },
    };
}

/**
 * 异步生成海洋、沙地和森林混合地表，并绑定到共享的星球材质。
 * 句柄仅拥有生成的纹理；释放会取消尚未完成的工作并恢复之前的 map，不释放材质。
 */
export function applyProceduralPlanetSurface(
    material: MeshStandardMaterial,
    options: ProceduralPlanetSurfaceOptions = {}
): ProceduralPlanetSurfaceHandle {
    const textures = options.textures ?? assetResolver.planetSurfaceTextureUrls();
    const controller = new AbortController();
    const previousMap = material.map;
    let disposed = false;
    let generatedTexture: CanvasTexture | null = null;

    const ready = generateSurfaceTexture(textures, {
        map: options.map,
        composer: options.composer,
        signal: controller.signal,
    }).then((texture) => {
        if (disposed) {
            texture.dispose();
            return;
        }

        generatedTexture = texture;
        material.map = texture;
        material.needsUpdate = true;
    }).catch((error: unknown) => {
        const isAbort =
            error instanceof Error && error.name === "AbortError";
        if (!disposed && !isAbort) {
            // eslint-disable-next-line no-console
            console.warn(
                "[planet] 程序化地表生成失败，保留星球纯色材质：",
                error
            );
        }
    });

    return {
        ready,
        dispose() {
            if (disposed) return;
            disposed = true;
            controller.abort();

            if (generatedTexture === null) return;
            if (material.map === generatedTexture) {
                material.map = previousMap;
                material.needsUpdate = true;
            }
            generatedTexture.dispose();
            generatedTexture = null;
        },
    };
}
