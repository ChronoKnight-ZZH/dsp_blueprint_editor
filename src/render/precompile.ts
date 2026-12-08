/**
 * 场景换场前的 shader 预编译。
 *
 * 背景（实测）：GLB 模型首次显现时，`renderer.render()` 内部会为每个新 program 拉一次
 * `getProgramInfoLog`（`WebGLProgram.onFirstUse`），这是强制 link 完成的同步屏障；
 * 冷启动单个 program 可达数百毫秒，表现为「模型出来的瞬间整页卡一下」。
 *
 * 做法：构建完成后先 `compileAsync`，就绪后再把新场景挂上去；等待期间旧场景继续渲染。
 *
 * 两个关键约束：
 * - `liveScene` 必须传**真实场景**：`WebGLRenderer.compile(scene, camera, targetScene)`
 *   从 `targetScene` 读灯光 / `scene.environment` / fog，它们参与 program cacheKey。
 *   少传会编译出用不上的变体，预热等于白做（还会在首绘再编译一次）。
 * - 不支持 `KHR_parallel_shader_compile` 时直接返回 false，保持现状（同步首绘），
 *   绝不假装编译完成 —— 那条路径上 `compileAsync` 会立即 resolve，没有意义。
 */

import type { Camera, Object3D, Scene, Texture } from "three";

/** 渲染器最小接口：真实 `WebGLRenderer` 结构上满足，单测/库模式 stub 也满足 */
export interface PrecompileRenderer {
    compileAsync?(
        scene: Object3D,
        camera: Camera,
        targetScene?: Scene
    ): Promise<unknown>;
    extensions?: { has(name: string): boolean };
}

/** 贴图预热只需要这一个方法（`WebGLRenderer.initTexture`） */
export interface TextureWarmRenderer {
    initTexture?: (texture: Texture) => void;
}

export interface TextureWarmOptions {
    /** 每批上传张数；每批之后让出主线程一次，避免再造一个大长任务 */
    perBatch?: number;
    /** 总预算；超出后剩余贴图交给首帧上传，避免把换场无限拖后 */
    timeoutMs?: number;
}

/** 需要预热的贴图槽位（可枚举；ShaderMaterial 走 uniforms 扫描） */
const TEXTURE_SLOTS = [
    "map",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "emissiveMap",
    "aoMap",
    "alphaMap",
    "lightMap",
    "bumpMap",
    "displacementMap",
    "specularMap",
    "envMap",
    "clearcoatMap",
    "clearcoatNormalMap",
    "clearcoatRoughnessMap",
    "sheenColorMap",
    "sheenRoughnessMap",
    "transmissionMap",
    "thicknessMap",
    "iridescenceMap",
    "iridescenceThicknessMap",
    "anisotropyMap",
] as const;

/**
 * 收集 `root` 下材质引用的全部唯一贴图。
 *
 * 只认 `isTexture === true`，材质/贴图对象都是共享的（GLB 缓存、图标图集、
 * 货物外观表），所以去重后数量远小于「建筑数 × 槽位数」。
 */
function collectTextures(root: Object3D): Texture[] {
    const seen = new Set<Texture>();
    const out: Texture[] = [];
    const add = (value: unknown): void => {
        if (value === null || typeof value !== "object") return;
        const texture = value as Texture;
        if (texture.isTexture !== true) return;
        if (seen.has(texture)) return;
        seen.add(texture);
        out.push(texture);
    };

    root.traverse((object) => {
        const mesh = object as unknown as {
            isMesh?: boolean;
            material?: unknown;
        };
        if (mesh.isMesh !== true || mesh.material === undefined) return;
        const materials = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
        for (const raw of materials) {
            if (raw === null || typeof raw !== "object") continue;
            const material = raw as Record<string, unknown>;
            for (const slot of TEXTURE_SLOTS) add(material[slot]);
            // 货物 / 图标 / 下标用的是自定义 Shader，贴图在 uniforms 里
            const uniforms = material.uniforms;
            if (uniforms !== null && typeof uniforms === "object") {
                for (const name of Object.keys(uniforms)) {
                    add(
                        (uniforms as Record<string, { value?: unknown }>)[name]
                            ?.value
                    );
                }
            }
        }
    });

    return out;
}

function yieldMainThread(): Promise<void> {
    // 用 setTimeout 而不是 rAF：后台标签页 rAF 会被节流到 1Hz，会让换场卡住
    return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * 换场前把新场景用到的贴图上传到 GPU。
 *
 * 背景（实测）：`compileAsync` 只建 program，KTX2 贴图的上传仍堆在换场后第一帧，
 * 在 468 栋的样本里就是 369–781 ms 中的主要部分。这里按批上传并让出主线程，
 * 把尖峰摊成若干小任务；等待期间旧场景继续渲染。
 *
 * @returns 实际上传的张数（不支持 `initTexture` 或没有贴图时为 0）
 */
export async function warmupTextures(
    renderer: TextureWarmRenderer,
    root: Object3D,
    options: TextureWarmOptions = {}
): Promise<number> {
    const initTexture = renderer.initTexture;
    if (typeof initTexture !== "function") return 0;

    const perBatch = Math.max(1, options.perBatch ?? 2);
    const timeoutMs = options.timeoutMs ?? 2000;
    const textures = collectTextures(root);
    if (textures.length === 0) return 0;

    const started = Date.now();
    let uploaded = 0;
    for (const texture of textures) {
        try {
            initTexture.call(renderer, texture);
            uploaded++;
        } catch (e) {
            // 贴图源还没就绪（例如外置 PNG 仍在加载）时忽略，首帧会再试
            console.warn("[render] 贴图预热失败（交给首帧）", e);
        }
        if (uploaded % perBatch === 0) await yieldMainThread();
        if (Date.now() - started > timeoutMs) break;
    }

    if (process.env.NODE_ENV !== "production" && Date.now() - started > 16) {
        console.debug(
            `[render] 贴图预热 ${uploaded}/${textures.length} 张，${Date.now() - started}ms`
        );
    }
    return uploaded;
}

/** 等待上限：驱动卡死或扩展不完整时不能把换场永远挂起，超时后按现状退回首绘编译 */
export const PRECOMPILE_TIMEOUT_MS = 1500;

/** 是否具备「非阻塞预编译」能力（缺扩展时 compileAsync 会立即 resolve，没有收益） */
export function canPrecompile(renderer: PrecompileRenderer): boolean {
    return (
        typeof renderer.compileAsync === "function" &&
        renderer.extensions?.has?.("KHR_parallel_shader_compile") === true
    );
}

/**
 * 预编译 `root` 里将要使用的 program。
 *
 * @returns true = 编译已就绪（或无新增 program）；false = 不支持 / 失败 / 超时，
 *          调用方照常换场，行为退化为改造前。
 */
export async function precompileScene(
    renderer: PrecompileRenderer,
    root: Object3D,
    camera: Camera,
    liveScene: Scene,
    timeoutMs: number = PRECOMPILE_TIMEOUT_MS
): Promise<boolean> {
    if (!canPrecompile(renderer)) return false;
    const compileAsync = renderer.compileAsync;
    if (compileAsync === undefined) return false;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let compiled = false;
    try {
        await Promise.race([
            compileAsync.call(renderer, root, camera, liveScene).then(() => {
                compiled = true;
            }),
            new Promise<void>((resolve) => {
                timer = setTimeout(resolve, timeoutMs);
            }),
        ]);
        return compiled;
    } catch (e) {
        console.warn("[render] 预编译失败，退回首绘编译", e);
        return false;
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}