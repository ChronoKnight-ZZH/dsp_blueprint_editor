import {
    BoxGeometry,
    InstancedMesh,
    MeshBasicMaterial,
    Vector4,
} from "three";
import {
    applyInstancedClipPlanes,
    clipMaterialOf,
    makeInserterClipPair,
    NO_CLIP_PAIR,
} from "@/render/inserterClipping";

describe("分拣器局部裁剪平面", () => {
    it("makeInserterClipPair 为缺失端补恒真平面", () => {
        const plane = new Vector4(1, 0, 0, -2);
        const pair = makeInserterClipPair([plane, null]);
        expect(pair.a.toArray()).toEqual([1, 0, 0, -2]);
        expect(pair.b.toArray()).toEqual(NO_CLIP_PAIR.b.toArray());
        expect(pair.a).not.toBe(plane);
    });

    it("裁剪材质原地注入逐实例/逐顶点平面判断，重复调用不重复包装", () => {
        const source = new MeshBasicMaterial();
        const clipped = clipMaterialOf(source) as MeshBasicMaterial;
        expect(clipped).toBe(source);
        const compile = clipped.onBeforeCompile;
        expect(clipMaterialOf(source)).toBe(clipped);
        expect(clipped.onBeforeCompile).toBe(compile);

        const parameters = {
            vertexShader: "#include <common>\n#include <begin_vertex>",
            fragmentShader:
                "#include <common>\n#include <clipping_planes_fragment>",
            uniforms: {} as Record<string, unknown>,
        };
        clipped.onBeforeCompile(parameters as never, null as never);
        expect(parameters.vertexShader).toContain("uInserterClipTexture");
        expect(parameters.vertexShader).toContain("gl_InstanceID");
        expect(parameters.vertexShader).toContain("aInserterClipA");
        expect(parameters.fragmentShader).toContain("vInserterClip");
        expect(parameters.fragmentShader).toContain("discard");
        expect(parameters.uniforms.uInserterClipTexture).toBeDefined();
        expect(parameters.uniforms.uInserterClipWidth).toBeDefined();

        source.dispose();
    });

    it("InstancedMesh 绑定逐实例贴图，绘制前写入对应纹理与宽度", () => {
        const geometry = new BoxGeometry(1, 1, 1);
        const source = new MeshBasicMaterial();
        const mesh = new InstancedMesh(geometry, source, 2);
        const pairA = makeInserterClipPair([new Vector4(1, 0, 0, -2), null]);
        const pairB = makeInserterClipPair([null, new Vector4(0, 1, 0, -3)]);

        applyInstancedClipPlanes(mesh, source, [pairA, pairB]);
        expect(mesh.material).toBe(source);
        mesh.onBeforeRender(
            null as never,
            null as never,
            null as never,
            null as never,
            null as never,
            null as never
        );
        const uniforms = (
            mesh.material as MeshBasicMaterial
        ).userData.inserterClipUniforms;
        expect(uniforms.uInserterClipTexture.value).not.toBeNull();
        expect(uniforms.uInserterClipWidth.value).toBe(2);
        expect(uniforms.uInserterClipTexture.value.image.width).toBe(2);
        expect(uniforms.uInserterClipTexture.value.image.height).toBe(2);

        mesh.dispose();
        geometry.dispose();
        source.dispose();
    });
});
