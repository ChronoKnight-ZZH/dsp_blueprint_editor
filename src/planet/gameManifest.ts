/**
 * 游戏内置资源 manifest（`src/data/manifest.json`，v14）的大气材质入口。
 *
 * 清单里材质都以 `materials[<index>]` 存放，`environment.atmosphere` 只是一个
 * 材质索引字符串；本文件负责把它解析成材质对象，供 `createPlanetRenderPass`
 * 读取真实的 floats / colors。模型、贴图、图标等其余分区当前未使用。
 */
import rawManifest from "@/data/manifest.json";
import type { AtmosphereManifest } from "./planetRenderPass";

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

const manifest = rawManifest as unknown as GameManifest;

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
