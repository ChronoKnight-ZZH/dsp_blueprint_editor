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

import type { Camera, Object3D, Scene } from "three";

/** 渲染器最小接口：真实 `WebGLRenderer` 结构上满足，单测/库模式 stub 也满足 */
export interface PrecompileRenderer {
    compileAsync?(
        scene: Object3D,
        camera: Camera,
        targetScene?: Scene
    ): Promise<unknown>;
    extensions?: { has(name: string): boolean };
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