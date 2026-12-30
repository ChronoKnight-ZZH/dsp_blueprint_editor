import {
    DataTexture,
    FloatType,
    NearestFilter,
    RGBAFormat,
    Vector4,
} from "three";
import type {
    InstancedMesh,
    Material,
    Mesh,
    Texture,
    WebGLProgramParametersWithUniforms,
} from "three";

/**
 * 分拣器局部裁剪平面（Shader 注入）。
 *
 * 建筑端检测出的裁剪平面按「分拣器实例」传入：真实模型的抓手/夹爪/导轨是
 * InstancedMesh，使用逐实例 DataTexture 采样；顶梁/箭头是合并顶点的普通 Mesh，
 * 使用逐顶点属性。两边都只需在片元里丢弃平面外侧（建筑内部）的片元，不改
 * 几何、拾取盒或蓝图数据。
 *
 * 平面方程为 `n · P + w >= 0`，其中 P 为世界坐标，n 指向建筑外侧。
 * 每个分拣器两端各有一张平面；未连接建筑的一端使用恒为真的默认平面。
 */

export interface InserterClipPair {
    /** 0 号端裁剪平面 */
    a: Vector4;
    /** 1 号端裁剪平面 */
    b: Vector4;
}

export const NO_CLIP_PAIR: InserterClipPair = {
    a: new Vector4(0, 0, 0, 1),
    b: new Vector4(0, 0, 0, 1),
};

/** 由两端的可选世界裁剪平面构造一对平面（缺失端使用恒真平面） */
export function makeInserterClipPair(
    planes: readonly (Vector4 | null | undefined)[]
): InserterClipPair {
    return {
        a: planes[0]?.clone() ?? NO_CLIP_PAIR.a.clone(),
        b: planes[1]?.clone() ?? NO_CLIP_PAIR.b.clone(),
    };
}

interface ClipUniforms {
    uInserterClipTexture: { value: Texture | null };
    uInserterClipWidth: { value: number };
}

const CLIP_PROGRAM_KEY = "dsp-inserter-clip-v1";

const VERTEX_PARS = `
uniform sampler2D uInserterClipTexture;
uniform int uInserterClipWidth;
varying vec2 vInserterClip;
#ifndef USE_INSTANCING
attribute vec4 aInserterClipA;
attribute vec4 aInserterClipB;
#endif
`;

const VERTEX_BODY = `
vec4 dspClipWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
dspClipWorld = instanceMatrix * dspClipWorld;
#endif
dspClipWorld = modelMatrix * dspClipWorld;
vec4 dspClipA;
vec4 dspClipB;
#ifdef USE_INSTANCING
int dspClipIndex = gl_InstanceID;
int dspClipCol = dspClipIndex % uInserterClipWidth;
int dspClipRow = (dspClipIndex / uInserterClipWidth) * 2;
dspClipA = texelFetch(uInserterClipTexture, ivec2(dspClipCol, dspClipRow), 0);
dspClipB = texelFetch(uInserterClipTexture, ivec2(dspClipCol, dspClipRow + 1), 0);
#else
dspClipA = aInserterClipA;
dspClipB = aInserterClipB;
#endif
vInserterClip = vec2(
    dot(dspClipA.xyz, dspClipWorld.xyz) + dspClipA.w,
    dot(dspClipB.xyz, dspClipWorld.xyz) + dspClipB.w
);
`;

const FRAGMENT_PARS = `
varying vec2 vInserterClip;
`;

const FRAGMENT_BODY = `
if (min(vInserterClip.x, vInserterClip.y) < 0.0) discard;
`;

interface ClipMaterial extends Material {
    userData: {
        inserterClipUniforms?: ClipUniforms;
        [key: string]: unknown;
    };
}

/**
 * 直接在源材质上追加裁剪注入（不克隆）。
 *
 * 分拣器 GLB 的通道贴图是异步原地挂到共享材质上的；若用克隆材质，后到达的
 * 贴图不会同步过去。这里只追加 onBeforeCompile，同一材质跨分组共享。
 */
const clippedMaterials = new WeakSet<Material>();

function clippedMaterial(source: Material): ClipMaterial {
    const material = source as ClipMaterial;
    if (clippedMaterials.has(material)) return material;
    clippedMaterials.add(material);

    const uniforms: ClipUniforms = {
        uInserterClipTexture: { value: null },
        uInserterClipWidth: { value: 1 },
    };
    material.userData.inserterClipUniforms = uniforms;
    const originalOnBeforeCompile = material.onBeforeCompile.bind(material);
    const originalProgramCacheKey = material.customProgramCacheKey();
    material.onBeforeCompile = (
        parameters: WebGLProgramParametersWithUniforms,
        renderer
    ): void => {
        originalOnBeforeCompile(parameters, renderer);
        parameters.vertexShader = parameters.vertexShader
            .replace("#include <common>", `${VERTEX_PARS}\n#include <common>`)
            .replace(
                "#include <begin_vertex>",
                `#include <begin_vertex>\n${VERTEX_BODY}`
            );
        parameters.fragmentShader = parameters.fragmentShader
            .replace(
                "#include <common>",
                `${FRAGMENT_PARS}\n#include <common>`
            )
            .replace(
                "#include <clipping_planes_fragment>",
                `#include <clipping_planes_fragment>\n${FRAGMENT_BODY}`
            );
        parameters.uniforms.uInserterClipTexture = uniforms.uInserterClipTexture;
        parameters.uniforms.uInserterClipWidth = uniforms.uInserterClipWidth;
    };
    material.customProgramCacheKey = () =>
        `${CLIP_PROGRAM_KEY}:${originalProgramCacheKey}`;
    return material;
}

/** 把源材质替换为带裁剪注入的克隆（数组材质逐项替换） */
export function clipMaterialOf(
    source: Material | Material[]
): Material | Material[] {
    if (Array.isArray(source)) return source.map(clippedMaterial);
    return clippedMaterial(source);
}

interface ClipTextureHandle {
    texture: DataTexture;
    width: number;
    dispose(): void;
}

function createClipTexture(pairs: readonly InserterClipPair[]): ClipTextureHandle {
    const count = Math.max(1, pairs.length);
    const width = Math.min(count, 1024);
    const rows = Math.ceil(count / width) * 2;
    const data = new Float32Array(width * rows * 4);
    // 未写入的槽位默认 (0,0,0,1)：恒为真，不裁剪
    for (let i = 0; i < width * rows; i++) data[i * 4 + 3] = 1;
    for (let i = 0; i < pairs.length; i++) {
        const col = i % width;
        const row = Math.floor(i / width) * 2;
        const pair = pairs[i];
        const offsetA = (row * width + col) * 4;
        data[offsetA] = pair.a.x;
        data[offsetA + 1] = pair.a.y;
        data[offsetA + 2] = pair.a.z;
        data[offsetA + 3] = pair.a.w;
        const offsetB = ((row + 1) * width + col) * 4;
        data[offsetB] = pair.b.x;
        data[offsetB + 1] = pair.b.y;
        data[offsetB + 2] = pair.b.z;
        data[offsetB + 3] = pair.b.w;
    }
    const texture = new DataTexture(data, width, rows, RGBAFormat, FloatType);
    texture.minFilter = NearestFilter;
    texture.magFilter = NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return {
        texture,
        width,
        dispose: () => texture.dispose(),
    };
}

/**
 * 给 InstancedMesh 绑定逐实例裁剪平面：
 * - 材质替换为共享的裁剪克隆；
 * - 每次绘制前通过 `onBeforeRender` 切换本批次的平面贴图与宽度；
 * - `dispose()` 时一并释放本批次贴图。
 */
export function applyInstancedClipPlanes(
    mesh: InstancedMesh,
    sourceMaterial: Material | Material[],
    pairs: readonly InserterClipPair[]
): void {
    const clipped = clipMaterialOf(sourceMaterial);
    mesh.material = clipped;
    const handle = createClipTexture(pairs);
    const materials = Array.isArray(clipped) ? clipped : [clipped];
    mesh.onBeforeRender = () => {
        for (const material of materials) {
            const uniforms = (material as ClipMaterial).userData
                .inserterClipUniforms;
            if (uniforms === undefined) continue;
            uniforms.uInserterClipTexture.value = handle.texture;
            uniforms.uInserterClipWidth.value = handle.width;
        }
    };
    const dispose = mesh.dispose.bind(mesh);
    mesh.dispose = () => {
        dispose();
        handle.dispose();
    };
}

/** 普通 Mesh（合并顶点的顶梁/箭头）使用逐顶点属性，只需替换裁剪材质 */
export function applyVertexClipMaterial(
    mesh: Mesh,
    sourceMaterial: Material | Material[]
): void {
    mesh.material = clipMaterialOf(sourceMaterial);
}
