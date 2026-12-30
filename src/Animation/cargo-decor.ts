import {
    BufferGeometry,
    DoubleSide,
    Float32BufferAttribute,
    InstancedBufferAttribute,
    InstancedMesh,
    LinearMipmapLinearFilter,
    MeshBasicMaterial,
    PlaneGeometry,
    SRGBColorSpace,
    Texture,
    TextureLoader,
    Vector2,
    WebGLProgramParametersWithUniforms,
    WebGLRenderer,
} from "three";

import { cargoArrowUrl } from "@/data/icons";

import { MAX_CARGO_STACK } from "./cargo-config";
import {
    addCargoMotionAttributes,
    CARGO_MOTION_GLSL,
    CARGO_TRACK_ATTRIBUTE,
    copyCargoMotionAttributes,
    enableCargoMotionLut,
    markCargoMotionAttributesDirty,
} from "./cargo-motion";

import type { BufferAttribute } from "three";
import type { CargoLutUniforms } from "./cargo-motion";

/** 箭头着色：贴图是白色字形，颜色在这里相乘得到暖色箭头 */
export const CARGO_ARROW_COLOR = 0xffa34a;

/** 箭头贴图相对货物侧面的外偏移，避免与箱体 z-fighting */
const CARGO_ARROW_OFFSET = 0.002;

/** 图标相对堆叠顶面的外偏移（世界单位）；太小会与顶面 z-fight */
const CARGO_ICON_OFFSET = 0.01;

/** 图标占顶面边长的比例 */
const CARGO_ICON_SCALE = 0.9;

interface CargoDecorOptions {
    /** 每层立方体的高度（世界单位） */
    layerHeight: number;
    /** 货物立方体边长 */
    size: number;
    /** 与货物本体共享的 cargoMove uniform */
    cargoMoveUniform: { value: number };
    /** 与货物本体共享的轨迹 LUT uniform */
    cargoLutUniforms: CargoLutUniforms;
}

/**
 * 空纹理占位：加载完成前 / 没有图标图集时 map 不能是 null，
 * 否则材质会在「无贴图 → 有贴图」之间切换、触发额外的 shader 编译。
 */
function createEmptyTexture(): Texture {
    let image: TexImageSource | undefined;
    if (typeof document !== "undefined") {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        image = canvas;
    }
    const texture = new Texture(image);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** 图标装饰几何：顶面四边形 + 逐实例槽位 / 运动属性 */
function createIconGeometry(count: number): BufferGeometry {
    const geometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    geometry.setAttribute(
        "aCargoIconSlot",
        new InstancedBufferAttribute(new Float32Array(count), 1)
    );
    addCargoMotionAttributes(geometry, count);
    return geometry;
}

/** 箭头装饰几何：左右两侧各一个四边形 + 逐实例数量 / 运动属性 */
function createArrowGeometry(count: number, size: number): BufferGeometry {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    // 左右两侧各一个四边形。u 沿 -Z（运输方向），v 沿 +Y。
    // 两侧只改 X 符号，不做旋转 / 负缩放，否则箭头会指反。
    for (const side of [-1, 1]) {
        const x = side * (size / 2 + CARGO_ARROW_OFFSET);
        const base = positions.length / 3;
        positions.push(
            x, -0.5, 0.5,
            x, -0.5, -0.5,
            x, 0.5, 0.5,
            x, 0.5, -0.5
        );
        uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
        indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }

    const geometry = new BufferGeometry();
    geometry.setIndex(indices);
    geometry.setAttribute(
        "position",
        new Float32BufferAttribute(positions, 3)
    );
    geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    geometry.setAttribute(
        "aCargoArrows",
        new InstancedBufferAttribute(new Float32Array(count), 1)
    );
    addCargoMotionAttributes(geometry, count);
    return geometry;
}

/**
 * 把第 d 个可见装饰实例对齐到原始轨迹 `tracks[d]`。
 *
 * Stage 4 的压缩点：只有真正会显示的图标 / 箭头才进入装饰 InstancedMesh，
 * 隐藏实例不再占用顶点着色器；同时把该轨迹的运动属性、实例矩阵复制过来，
 * 装饰仍与货物本体逐帧完全一致（`cargoMove` 是共享 uniform）。
 */
function syncDecorInstances(
    mesh: InstancedMesh,
    sourceGeometry: BufferGeometry,
    sourceMatrix: BufferAttribute,
    tracks: readonly number[],
    values: ArrayLike<number>,
    valueAttribute: string
): void {
    mesh.count = tracks.length;

    const targetMatrix = mesh.instanceMatrix.array as Float32Array;
    const sourceArray = sourceMatrix.array as Float32Array;
    const trackAttribute = mesh.geometry.getAttribute(
        CARGO_TRACK_ATTRIBUTE
    ) as InstancedBufferAttribute;
    const trackArray = trackAttribute.array as Float32Array;
    const valueAttributeRef = mesh.geometry.getAttribute(
        valueAttribute
    ) as InstancedBufferAttribute;
    const valueArray = valueAttributeRef.array as Float32Array;

    for (let d = 0; d < tracks.length; d++) {
        const source = tracks[d];
        const targetMatrixOffset = d * 16;
        const sourceMatrixOffset = source * 16;
        for (let k = 0; k < 16; k++) {
            targetMatrix[targetMatrixOffset + k] =
                sourceArray[sourceMatrixOffset + k];
        }
        trackArray[d] = source;
        valueArray[d] = values[source];
        copyCargoMotionAttributes(sourceGeometry, mesh.geometry, d, source);
    }

    mesh.instanceMatrix.needsUpdate = true;
    trackAttribute.needsUpdate = true;
    valueAttributeRef.needsUpdate = true;
    markCargoMotionAttributesDirty(mesh.geometry);
}

/** 图标材质：MeshBasicMaterial + 共享运动 GLSL + 图集 UV 偏移 */
class CargoIconMaterial extends MeshBasicMaterial {
    onBeforeCompile(
        parameters: WebGLProgramParametersWithUniforms,
        renderer: WebGLRenderer
    ) {
        const { layerHeight } = this.options;
        enableCargoMotionLut(parameters, renderer);

        parameters.vertexShader = parameters.vertexShader
            .replace(
                "#include <common>",
                `#include <common>
${CARGO_MOTION_GLSL}
attribute float aCargoIconSlot;
attribute float aCargoTrack;
uniform vec2 iCargoMapSize;
varying float vCargoDecorVisible;`
            )
            .replace(
                "#include <uv_vertex>",
                `#include <uv_vertex>
// 图集槽位 → UV 偏移。与 IconsMaterial 使用同一套换算，避免两处图标错位。
float cargoIconSlot = max(aCargoIconSlot, 0.0);
vec2 cargoIconCell = vec2(
    mod(cargoIconSlot, iCargoMapSize.x),
    floor(cargoIconSlot / iCargoMapSize.x)
);
vMapUv = (vMapUv + cargoIconCell) / iCargoMapSize;`
            )
            .replace(
                "#include <skinning_vertex>",
                `#include <skinning_vertex>
vCargoDecorVisible = step(0.5, aCargoIconSlot);

// 堆叠层数归一化：与主体顶点着色器保持一致，异常输入（0 / 负数 /
// 超过上限 / 非整数）在这里同样被夹到 [1, MAX_CARGO_STACK]，
// 避免「主体已 clamp、装饰未 clamp」造成图标漂浮。
float cargoStack = clamp(aCargoPath.w, 1.0, ${MAX_CARGO_STACK.toFixed(1)});

mat3 cargoDecorPose;
vec3 cargoDecorOffset;
cargoMotionFrame(cargoTravelProgress(), aCargoTrack, cargoDecorPose, cargoDecorOffset);

vec3 cargoDecorLocal = position * ${this.iconSize.toFixed(6)};
// 顶面高度 = (stack - 0.5) × 层高。
// 这是旧四层几何的顶面公式；新单几何的顶面 = stack × L - L/2，
// 两者代数上完全相等，所以这里不需要改动，只把裸 aCargoPath.w 换成
// clamp 后的 cargoStack。
cargoDecorLocal.y +=
    (cargoStack - 0.5) * ${layerHeight.toFixed(6)} + ${CARGO_ICON_OFFSET};
// 端点淡出时与货物本体同步缩小
cargoDecorLocal *= cargoSizeScale();
// 与货物本体一致：沿当前承托面法线的垂直抬升
cargoDecorLocal.y += aCargoPath.y;

transformed = cargoDecorPose * cargoDecorLocal + cargoDecorOffset;`
            );

        parameters.fragmentShader = parameters.fragmentShader
            .replace(
                "#include <common>",
                `#include <common>
varying float vCargoDecorVisible;`
            )
            .replace(
                "#include <clipping_planes_fragment>",
                `#include <clipping_planes_fragment>
if (vCargoDecorVisible < 0.5) discard;`
            );

        parameters.uniforms.cargoMove = this.cargoMoveUniform;
        parameters.uniforms.iCargoMapSize = this.mapSizeUniform;
        parameters.uniforms.uCargoLut = this.cargoLutUniforms.texture;
        parameters.uniforms.uCargoLutSize = this.cargoLutUniforms.size;
        parameters.uniforms.uCargoLutReady = this.cargoLutUniforms.ready;
    }

    private readonly iconSize: number;
    private readonly mapSizeUniform = {
        value: new Vector2(24, 24),
    };

    constructor(options: CargoDecorOptions) {
        super({
            map: createEmptyTexture(),
            alphaTest: 0.5,
            transparent: false,
            depthWrite: true,
            side: DoubleSide,
            toneMapped: false,
        });
        this.options = options;
        this.cargoMoveUniform = options.cargoMoveUniform;
        this.cargoLutUniforms = options.cargoLutUniforms;
        this.iconSize =
            options.size * CARGO_ICON_SCALE;
    }

    private readonly options: CargoDecorOptions;
    private readonly cargoMoveUniform: { value: number };
    private readonly cargoLutUniforms: CargoLutUniforms;

    setIconMap(texture: Texture, width: number, height: number) {
        this.map = texture;
        this.mapSizeUniform.value.set(width, height);
        this.needsUpdate = true;
    }
}

/** 箭头材质：三张 inc-N 贴图按每侧数量选择，共用一次绘制 */
class CargoArrowMaterial extends MeshBasicMaterial {
    onBeforeCompile(
        parameters: WebGLProgramParametersWithUniforms,
        renderer: WebGLRenderer
    ) {
        const { layerHeight } = this.options;
        enableCargoMotionLut(parameters, renderer);

        parameters.vertexShader = parameters.vertexShader
            .replace(
                "#include <common>",
                `#include <common>
${CARGO_MOTION_GLSL}
attribute float aCargoArrows;
attribute float aCargoTrack;
varying float vCargoArrowCount;
varying float vCargoDecorVisible;`
            )
            .replace(
                "#include <skinning_vertex>",
                `#include <skinning_vertex>
vCargoArrowCount = aCargoArrows;
vCargoDecorVisible = step(0.5, aCargoArrows);

// 堆叠层数归一化：与主体顶点着色器保持一致。
float cargoStack = clamp(aCargoPath.w, 1.0, ${MAX_CARGO_STACK.toFixed(1)});

// 侧面可见高度 = 堆叠层数 × 层高。
// 旧四层几何的侧面覆盖 y ∈ [-L/2, stack·L - L/2]；
// 新单几何底面固定 -L/2、顶面 stack·L - L/2，两者完全相同，
// 所以下面「yz 缩放 + 中心平移」的公式保持不变，只把裸 aCargoPath.w
// 换成 clamp 后的 cargoStack。
float cargoSide = cargoStack * ${layerHeight.toFixed(6)};
mat3 cargoDecorPose;
vec3 cargoDecorOffset;
cargoMotionFrame(cargoTravelProgress(), aCargoTrack, cargoDecorPose, cargoDecorOffset);

vec3 cargoDecorLocal = position;
cargoDecorLocal.yz *= cargoSide;
cargoDecorLocal.y += (cargoStack - 1.0) * ${layerHeight.toFixed(6)} * 0.5;
cargoDecorLocal *= cargoSizeScale();
// 与货物本体一致：沿当前承托面法线的垂直抬升
cargoDecorLocal.y += aCargoPath.y;

transformed = cargoDecorPose * cargoDecorLocal + cargoDecorOffset;`
            );

        parameters.fragmentShader = parameters.fragmentShader
            .replace(
                "#include <common>",
                `#include <common>
uniform sampler2D uCargoArrow2;
uniform sampler2D uCargoArrow3;
varying float vCargoArrowCount;
varying float vCargoDecorVisible;`
            )
            .replace(
                "#include <clipping_planes_fragment>",
                `#include <clipping_planes_fragment>
if (vCargoDecorVisible < 0.5) discard;`
            )
            .replace(
                "#include <map_fragment>",
                `vec4 cargoArrowSample;
if (vCargoArrowCount < 1.5) {
    cargoArrowSample = texture2D(map, vMapUv);
} else if (vCargoArrowCount < 2.5) {
    cargoArrowSample = texture2D(uCargoArrow2, vMapUv);
} else {
    cargoArrowSample = texture2D(uCargoArrow3, vMapUv);
}
diffuseColor *= cargoArrowSample;`
            );

        parameters.uniforms.cargoMove = this.cargoMoveUniform;
        parameters.uniforms.uCargoArrow2 = { value: this.textures[1] };
        parameters.uniforms.uCargoArrow3 = { value: this.textures[2] };
        parameters.uniforms.uCargoLut = this.cargoLutUniforms.texture;
        parameters.uniforms.uCargoLutSize = this.cargoLutUniforms.size;
        parameters.uniforms.uCargoLutReady = this.cargoLutUniforms.ready;
    }

    constructor(
        private readonly textures: Texture[],
        options: CargoDecorOptions
    ) {
        super({
            map: textures[0],
            color: CARGO_ARROW_COLOR,
            alphaTest: 0.5,
            transparent: false,
            depthWrite: true,
            side: DoubleSide,
            toneMapped: false,
        });
        this.options = options;
        this.cargoMoveUniform = options.cargoMoveUniform;
        this.cargoLutUniforms = options.cargoLutUniforms;
    }

    private readonly options: CargoDecorOptions;
    private readonly cargoMoveUniform: { value: number };
    private readonly cargoLutUniforms: CargoLutUniforms;
}

/** 三张 inc-N 箭头贴图；全场景共享，避免每次重建蓝图都重新下载 */
export class CargoArrowTextures {
    readonly textures: Texture[];
    private disposed = false;

    constructor() {
        const placeholder = createEmptyTexture();
        this.textures = [0, 1, 2].map(() => {
            const texture = new Texture(placeholder.image);
            texture.colorSpace = SRGBColorSpace;
            texture.generateMipmaps = true;
            texture.minFilter = LinearMipmapLinearFilter;
            return texture;
        });
        void this.load();
    }

    private async load() {
        // 单测环境没有真实的 DOM 图片加载能力：保留占位纹理即可。
        if (
            typeof document === "undefined" ||
            typeof document.createElementNS !== "function"
        )
            return;

        const loader = new TextureLoader();
        await Promise.all(
            this.textures.map(async (target, i) => {
                try {
                    const loaded = await loader.loadAsync(
                        await cargoArrowUrl(i + 1)
                    );
                    if (this.disposed) {
                        loaded.dispose();
                        return;
                    }
                    target.image = loaded.image;
                    target.needsUpdate = true;
                    loaded.dispose();
                } catch {
                    // 加载失败保留透明占位：箭头不显示，不影响货物本体
                }
            })
        );
    }

    dispose() {
        this.disposed = true;
        for (const texture of this.textures) texture.dispose();
    }
}

let sharedArrowTextures: CargoArrowTextures | undefined;

/** 全局共享的箭头贴图（模块级单例） */
export function getCargoArrowTextures(): CargoArrowTextures {
    sharedArrowTextures ??= new CargoArrowTextures();
    return sharedArrowTextures;
}

/** 释放共享箭头贴图（测试 / 场景彻底销毁时使用） */
export function disposeCargoArrowTextures(): void {
    sharedArrowTextures?.dispose();
    sharedArrowTextures = undefined;
}

/** 图标装饰网格：顶面贴图集图标，跟随货物姿态与堆叠高度 */
export class CargoIconMesh extends InstancedMesh {
    readonly material: CargoIconMaterial;

    constructor(count: number, options: CargoDecorOptions) {
        const geometry = createIconGeometry(count);
        const material = new CargoIconMaterial(options);
        super(geometry, material, count);

        this.material = material;
        this.frustumCulled = false;
        this.count = 0;
    }

    setIconMap(texture: Texture, width: number, height: number) {
        this.material.setIconMap(texture, width, height);
    }

    /** 按「仅可见图标」压缩后的顺序，同步运动属性 / 实例矩阵 / 图集槽位。 */
    syncInstances(
        sourceGeometry: BufferGeometry,
        sourceMatrix: BufferAttribute,
        tracks: readonly number[],
        slots: ArrayLike<number>
    ) {
        syncDecorInstances(
            this,
            sourceGeometry,
            sourceMatrix,
            tracks,
            slots,
            "aCargoIconSlot"
        );
    }
}

/** 箭头装饰网格：左右两侧各一张 inc-N 图片 */
export class CargoArrowMesh extends InstancedMesh {
    readonly material: CargoArrowMaterial;

    constructor(count: number, options: CargoDecorOptions) {
        const geometry = createArrowGeometry(count, options.size);
        const material = new CargoArrowMaterial(
            getCargoArrowTextures().textures,
            options
        );
        super(geometry, material, count);

        this.material = material;
        this.frustumCulled = false;
        this.count = 0;
    }

    /** 按「仅可见箭头」压缩后的顺序，同步运动属性 / 实例矩阵 / 每侧数量。 */
    syncInstances(
        sourceGeometry: BufferGeometry,
        sourceMatrix: BufferAttribute,
        tracks: readonly number[],
        arrows: ArrayLike<number>
    ) {
        syncDecorInstances(
            this,
            sourceGeometry,
            sourceMatrix,
            tracks,
            arrows,
            "aCargoArrows"
        );
    }
}