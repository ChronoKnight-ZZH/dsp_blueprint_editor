import {
    BoxGeometry,
    Group,
    Mesh,
    MeshStandardMaterial,
    PerspectiveCamera,
    Scene,
    ShaderMaterial,
    Texture,
} from "three";
import {
    canPrecompile,
    precompileScene,
    warmupTextures,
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

describe("warmupTextures", () => {
    const geometry = new BoxGeometry(1, 1, 1);
    const makeRenderer = () => {
        const uploaded: unknown[] = [];
        return {
            uploaded,
            initTexture: (texture: unknown) => {
                uploaded.push(texture);
            },
        };
    };

    it("没有 initTexture 时直接返回 0", async () => {
        const group = new Group();
        const map = new Texture();
        group.add(
            new Mesh(geometry, new MeshStandardMaterial({ map }))
        );

        await expect(
            warmupTextures({ initTexture: undefined }, group)
        ).resolves.toBe(0);
    });

    it("跨网格/材质去重，每张只上传一次", async () => {
        const renderer = makeRenderer();
        const shared = new Texture();
        const onlyOne = new Texture();
        const group = new Group();
        group.add(
            new Mesh(
                geometry,
                new MeshStandardMaterial({ map: shared, normalMap: onlyOne })
            )
        );
        group.add(new Mesh(geometry, new MeshStandardMaterial({ map: shared })));

        await expect(
            warmupTextures(renderer, group, { perBatch: 100 })
        ).resolves.toBe(2);
        expect(renderer.uploaded).toHaveLength(2);
        expect(new Set(renderer.uploaded)).toEqual(new Set([shared, onlyOne]));
    });

    it("自定义 Shader 的 uniforms 贴图也会被收集", async () => {
        const renderer = makeRenderer();
        const uniformTexture = new Texture();
        const group = new Group();
        group.add(
            new Mesh(
                geometry,
                new ShaderMaterial({
                    uniforms: { icon: { value: uniformTexture } },
                })
            )
        );

        await expect(
            warmupTextures(renderer, group, { perBatch: 100 })
        ).resolves.toBe(1);
        expect(renderer.uploaded).toEqual([uniformTexture]);
    });

    it("单张贴图上传失败不影响其余贴图", async () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        const bad = new Texture();
        const good = new Texture();
        const uploaded: unknown[] = [];
        const renderer = {
            initTexture: (texture: unknown) => {
                if (texture === bad) throw new Error("not ready");
                uploaded.push(texture);
            },
        };
        const group = new Group();
        group.add(
            new Mesh(geometry, new MeshStandardMaterial({ map: bad, normalMap: good }))
        );

        await expect(
            warmupTextures(renderer, group, { perBatch: 100 })
        ).resolves.toBe(1);
        expect(uploaded).toEqual([good]);
        warn.mockRestore();
    });
});