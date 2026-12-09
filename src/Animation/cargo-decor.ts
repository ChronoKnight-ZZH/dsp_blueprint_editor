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

import {
    CARGO_MOTION_GLSL,
    shareCargoMotionAttributes,
} from "./cargo-motion";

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

/** 逐实例装饰数据：图标槽位（0 = 不显示） */
function createIconGeometry(
    source: BufferGeometry,
    count: number
): BufferGeometry {
    const geometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    geometry.setAttribute(
        "aCargoIconSlot",
        new InstancedBufferAttribute(new Float32Array(count), 1)
    );
    shareCargoMotionAttributes(source, geometry);
    return geometry;
}

/** 逐实例装饰数据：每侧箭头数量（0..3，0 = 不显示） */
function createArrowGeometry(
    source: BufferGeometry,
    count: number,
    size: number
): BufferGeometry {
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
    shareCargoMotionAttributes(source, geometry);
    return geometry;
}

/** 图标材质：MeshBasicMaterial + 共享运动 GLSL + 图集 UV 偏移 */
class CargoIconMaterial extends MeshBasicMaterial {
    onBeforeCompile(
        parameters: WebGLProgramParametersWithUniforms,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        renderer: WebGLRenderer
    ) {
        const { layerHeight } = this.options;

        parameters.vertexShader = parameters.vertexShader
            .replace(
                "#include <common>",
                `#include <common>
${CARGO_MOTION_GLSL}
attribute float aCargoIconSlot;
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

mat3 cargoDecorPose;
vec3 cargoDecorOffset;
cargoMotionFrame(cargoMove, cargoDecorPose, cargoDecorOffset);

vec3 cargoDecorLocal = position * ${this.iconSize.toFixed(6)};
// 顶层顶面高度 =（层数 - 0.5）× 层高：第 0 层中心在 0，向上累加。
cargoDecorLocal.y +=
    (aCargoPath.w - 0.5) * ${layerHeight.toFixed(6)} + ${CARGO_ICON_OFFSET};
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
    }

    private readonly iconSize: number;
    private readonly mapSizeUniform = {
        value: new Vector2(24, 24),
    };

    constructor(
        options: CargoDecorOptions,
        private readonly cargoMoveUniform: { value: number }
    ) {
        super({
            map: createEmptyTexture(),
            alphaTest: 0.5,
            transparent: false,
            depthWrite: true,
            side: DoubleSide,
            toneMapped: false,
        });
        this.options = options;
        this.iconSize =
            options.size * CARGO_ICON_SCALE;
    }

    private readonly options: CargoDecorOptions;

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
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        renderer: WebGLRenderer
    ) {
        const { layerHeight } = this.options;

        parameters.vertexShader = parameters.vertexShader
            .replace(
                "#include <common>",
                `#include <common>
${CARGO_MOTION_GLSL}
attribute float aCargoArrows;
varying float vCargoArrowCount;
varying float vCargoDecorVisible;`
            )
            .replace(
                "#include <skinning_vertex>",
                `#include <skinning_vertex>
vCargoArrowCount = aCargoArrows;
vCargoDecorVisible = step(0.5, aCargoArrows);

// 侧面可见高度 = 堆叠层数 × 层高；四边形等比缩放后仍在侧面内。
float cargoSide = aCargoPath.w * ${layerHeight.toFixed(6)};
mat3 cargoDecorPose;
vec3 cargoDecorOffset;
cargoMotionFrame(cargoMove, cargoDecorPose, cargoDecorOffset);

vec3 cargoDecorLocal = position;
cargoDecorLocal.yz *= cargoSide;
cargoDecorLocal.y += (aCargoPath.w - 1.0) * ${layerHeight.toFixed(6)} * 0.5;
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
    }

    constructor(
        private readonly textures: Texture[],
        options: CargoDecorOptions,
        private readonly cargoMoveUniform: { value: number }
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
    }

    private readonly options: CargoDecorOptions;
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
    private readonly slots: InstancedBufferAttribute;

    constructor(
        count: number,
        source: BufferGeometry,
        options: CargoDecorOptions
    ) {
        const geometry = createIconGeometry(source, count);
        const material = new CargoIconMaterial(
            options,
            options.cargoMoveUniform
        );
        super(geometry, material, count);

        this.material = material;
        this.slots = geometry.getAttribute(
            "aCargoIconSlot"
        ) as InstancedBufferAttribute;
        this.frustumCulled = false;
        this.count = 0;
    }

    setIconMap(texture: Texture, width: number, height: number) {
        this.material.setIconMap(texture, width, height);
    }

    setIconSlotAt(index: number, slot: number) {
        (this.slots.array as Float32Array)[index] = slot;
    }

    getIconSlotAt(index: number): number {
        return (this.slots.array as Float32Array)[index];
    }

    markDirty() {
        this.slots.needsUpdate = true;
    }
}

/** 箭头装饰网格：左右两侧各一张 inc-N 图片 */
export class CargoArrowMesh extends InstancedMesh {
    readonly material: CargoArrowMaterial;
    private readonly arrows: InstancedBufferAttribute;

    constructor(
        count: number,
        source: BufferGeometry,
        options: CargoDecorOptions
    ) {
        const geometry = createArrowGeometry(source, count, options.size);
        const material = new CargoArrowMaterial(
            getCargoArrowTextures().textures,
            options,
            options.cargoMoveUniform
        );
        super(geometry, material, count);

        this.material = material;
        this.arrows = geometry.getAttribute(
            "aCargoArrows"
        ) as InstancedBufferAttribute;
        this.frustumCulled = false;
        this.count = 0;
    }

    setArrowsAt(index: number, arrows: number) {
        (this.arrows.array as Float32Array)[index] = arrows;
    }

    getArrowsAt(index: number): number {
        return (this.arrows.array as Float32Array)[index];
    }

    markDirty() {
        this.arrows.needsUpdate = true;
    }
}
