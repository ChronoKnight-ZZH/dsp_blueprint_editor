import { Group, PerspectiveCamera, Scene } from "three";
import {
    canPrecompile,
    precompileScene,
} from "@/render/precompile";

/** 只需要 compileAsync / extensions 的最小 stub（真实 WebGLRenderer 结构上满足） */
function rendererStub(options: {
    parallel?: boolean;
    compileAsync?: (
        scene: unknown,
        camera: unknown,
        targetScene?: unknown
    ) => Promise<unknown>;
}) {
    const extensions =
        options.parallel === false
            ? { has: () => false }
            : { has: () => true };
    return {
        extensions,
        compileAsync: options.compileAsync,
    } as unknown as Parameters<typeof precompileScene>[0];
}

describe("precompile", () => {
    const root = new Group();
    const camera = new PerspectiveCamera(50);
    const scene = new Scene();

    it("没有 compileAsync 时不可预编译", () => {
        expect(canPrecompile(rendererStub({}))).toBe(false);
    });

    it("缺少 KHR_parallel_shader_compile 时不可预编译（compileAsync 会立即 resolve）", () => {
        expect(
            canPrecompile(
                rendererStub({ parallel: false, compileAsync: async () => {} })
            )
        ).toBe(false);
    });

    it("能力齐全时把真实场景作为 targetScene 传入", async () => {
        const calls: unknown[][] = [];
        const renderer = rendererStub({
            compileAsync: async (...args: unknown[]) => {
                calls.push(args);
            },
        });

        await expect(
            precompileScene(renderer, root, camera, scene)
        ).resolves.toBe(true);
        expect(calls).toEqual([[root, camera, scene]]);
    });

    it("不支持时直接返回 false 且不调用 compileAsync", async () => {
        const compileAsync = jest.fn(async () => {});
        const renderer = rendererStub({ parallel: false, compileAsync });

        await expect(
            precompileScene(renderer, root, camera, scene)
        ).resolves.toBe(false);
        expect(compileAsync).not.toHaveBeenCalled();
    });

    it("编译抛错时返回 false（调用方照常换场）", async () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        const renderer = rendererStub({
            compileAsync: async () => {
                throw new Error("boom");
            },
        });

        await expect(
            precompileScene(renderer, root, camera, scene)
        ).resolves.toBe(false);
        warn.mockRestore();
    });

    it("编译永不返回时按超时放行（返回 false，调用方照常换场）", async () => {
        const renderer = rendererStub({
            compileAsync: () => new Promise(() => {}),
        });

        await expect(
            precompileScene(renderer, root, camera, scene, 10)
        ).resolves.toBe(false);
    });
});