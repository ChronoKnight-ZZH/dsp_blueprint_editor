/**
 * 游戏内置资源 manifest（`src/data/manifest.json`，v14）的大气材质入口。
 *
 * 清单里材质都以 `materials[<index>]` 存放，`environment.atmosphere` 只是一个
 * 材质索引字符串；本文件负责把它解析成材质对象，供 `createPlanetRenderPass`
 * 读取真实的 floats / colors。模型、贴图、图标等其余分区当前未使用。
 */
import rawManifest from "@/data/manifest.json";
import type { AtmosphereManifest } from "./atmosphereManifest";

/** manifest 中单个材质的原始参数（只声明大气 Pass 用到的两张表）。 */
interface GameMaterial {
    shader: string;
    floats: Record<string, number>;
    colors: Record<string, number[]>;
}

interface GameManifest {
    version: number;
    materials: Record<string, GameMaterial>;
    environment: { atmosphere: string };
}

/**
 * 大气参数只按该版本的字段布局解析。游戏端同样要求清单版本为 14
 * （`index.js:24057`）；换成别的版本时字段名/含义可能变化，静默套用会得到
 * 错误的大气外观，所以这里和游戏一样直接拒绝。
 */
export const SUPPORTED_MANIFEST_VERSION = 14;

export function assertSupportedManifestVersion(version: number): void {
    if (version !== SUPPORTED_MANIFEST_VERSION) {
        throw new Error(
            `游戏 manifest 版本为 ${version}，大气参数按 ${SUPPORTED_MANIFEST_VERSION} 解析，拒绝混用`
        );
    }
}

const manifest = rawManifest as unknown as GameManifest;
assertSupportedManifestVersion(manifest.version);

/** 把 manifest 的材质索引解析成材质对象（等价于游戏里的 `l(ref)`）。 */
export function resolveGameMaterial(ref: string): GameMaterial {
    const material = manifest.materials[ref];
    if (!material) throw new Error(`游戏 manifest 中没有材质 ${ref}`);
    return material;
}

/** 大气材质：`manifest.environment.atmosphere` 指向的真实参数。 */
export const GAME_ATMOSPHERE_MANIFEST = resolveGameMaterial(
    manifest.environment.atmosphere
) as unknown as AtmosphereManifest;

/**
 * 大气厚度占星球半径的比例：`(外半径 − 地面半径) / 地面半径`。
 *
 * 与 `AtmospherePass` 的换算（`worldRadius / _PlanetRadius.x`）同源，v14 数据约为
 * `(270 − 200) / 200 = 0.35`。`skyGradient` 用它在真正的大气顶（约 1.35R）画边缘光，
 * 不能再用“贴着地表”的旧比例，否则天空光环会落在大气壳内部。
 */
export const GAME_ATMOSPHERE_HEIGHT_RATIO =
    (GAME_ATMOSPHERE_MANIFEST.colors._PlanetRadius[2] -
        GAME_ATMOSPHERE_MANIFEST.colors._PlanetRadius[0]) /
    GAME_ATMOSPHERE_MANIFEST.colors._PlanetRadius[0];
