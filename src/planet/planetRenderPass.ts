/**
 * 星球场景的统一屏幕管线（阶段 1：RT + 最终编码；阶段 4 会在这里叠加大气）。
 *
 * 为什么需要离屏 RT：大气 Pass 必须读取**场景颜色**与**场景深度**，而默认画布
 * 的深度不可采样。因此固定为：
 *
 *   scene → WebGLRenderTarget（线性颜色 + DepthTexture）
 *         → 单个全屏 Pass（采样颜色/深度，后续叠大气）
 *         → 手动 sRGB 编码 → 画布
 *
 * 颜色空间要点（three r160）：
 * - 渲染到非 XR 的 RenderTarget 时，three 固定按 `LinearSRGBColorSpace` 输出
 *   （`WebGLRenderer.js` 的 outputColorSpace 分支），所以 RT 里存的是**线性值**；
 * - 内置材质（PBR/基础材质/精灵）会自动按 RT 的色彩空间输出，最终由本 Pass
 *   统一编码，观感与改造前渲染到画布一致；
 * - 自定义 ShaderMaterial（目前只有 `skyGradient`）必须自己把“按 sRGB 调好的
 *   颜色”转回线性，否则会被二次提亮（见 skyGradient 末尾的 sRGBToLinear）。
 *
 * 依赖尽量收窄成结构化接口，单测可以用只有 `render` 的 stub 走降级路径。
 */

import {
    DepthTexture,
    DepthFormat,
    HalfFloatType,
    LinearFilter,
    Mesh,
    OrthographicCamera,
    PlaneGeometry,
    RGBAFormat,
    Scene,
    ShaderMaterial,
    UnsignedByteType,
    UnsignedIntType,
    Vector2,
    WebGLRenderTarget,
} from "three";
import type { Camera } from "three";

/** WebGL 侧的页面清除/采样接口；真实 `WebGLRenderer` 结构上满足 */
export interface PlanetPassRenderer {
    render(scene: Scene, camera: Camera): void;
    setRenderTarget?(target: WebGLRenderTarget | null): void;
    getDrawingBufferSize?(target: Vector2): Vector2;
    capabilities?: { isWebGL2?: boolean; maxSamples?: number };
    extensions?: { get(name: string): unknown };
}

export interface PlanetRenderPass {
    /** true = 走离屏 RT；false = 渲染器能力不足，直接画布（单测 stub） */
    readonly offscreen: boolean;
    render(scene: Scene, camera: Camera): void;
    dispose(): void;
}

/**
 * MSAA 采样数上限。
 *
 * 4× 与原生画布 `antialias:true` 的观感最接近，但 RT 的显存随采样数线性增长。
 * 因此按分辨率分档：普通 1080p/1440p 用 4×，超过约 4 MP（4K/4K@2x）降到 2×，
 * 避免 8 MP 的绘制缓冲把 RT 撑到数百 MB。
 */
const MAX_SAMPLES = 4;
/** 高分辨率阈值（像素数）：超过后把 MSAA 降到 2× */
const HIGH_RES_PIXELS = 4_000_000;

function pickSamples(
    renderer: PlanetPassRenderer,
    width: number,
    height: number
): number {
    if (renderer.capabilities?.isWebGL2 !== true) return 0;
    const max = Math.max(0, renderer.capabilities.maxSamples ?? 0);
    const cap = width * height > HIGH_RES_PIXELS ? 2 : MAX_SAMPLES;
    return Math.min(cap, max);
}

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
    vUv = uv;
    // 直接写 NDC：不经过相机/模型矩阵，永远铺满全屏
    gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const FULLSCREEN_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform float uDither;
varying vec2 vUv;

// 与 three 的 sRGBTransferOETF 等价；这里手写以避免额外 include 依赖
vec3 sRGBTransferOETF(vec3 value) {
    return mix(
        pow(value, vec3(0.41666)) * 1.055 - vec3(0.055),
        value * 12.92,
        vec3(lessThanEqual(value, vec3(0.0031308)))
    );
}

float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
    vec3 linear = texture2D(tScene, vUv).rgb;
    vec3 color = sRGBTransferOETF(max(linear, vec3(0.0)));
    // 8-bit 回退时用 ±0.5/255 抖动压掉暗部色带（HalfFloat 下 uDither=0）
    color += (hash12(gl_FragCoord.xy) - 0.5) * uDither;
    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

/** 渲染器没有离屏能力时的直通实现（单测 stub / 极端环境） */
function createPassthroughPass(
    renderer: PlanetPassRenderer
): PlanetRenderPass {
    return {
        offscreen: false,
        render(scene, camera) {
            renderer.render(scene, camera);
        },
        dispose() {
            /* 无自有资源 */
        },
    };
}

function supportsHalfFloat(renderer: PlanetPassRenderer): boolean {
    if (renderer.capabilities?.isWebGL2 !== true) return false;
    const extensions = renderer.extensions;
    if (extensions === undefined) return true;
    // WebGL2 下 HalfFloat 颜色附件依赖该扩展；拿不到就退回 8-bit + 抖动
    return extensions.get("EXT_color_buffer_float") != null;
}

/**
 * 创建统一屏幕管线。
 *
 * 内部自行跟踪 `renderer.getDrawingBufferSize()`：尺寸变化（窗口/DPR/主题切换）
 * 时重建 RT，调用方不需要单独同步 resize。
 */
export function createPlanetRenderPass(
    renderer: PlanetPassRenderer
): PlanetRenderPass {
    if (
        typeof renderer.setRenderTarget !== "function" ||
        typeof renderer.getDrawingBufferSize !== "function"
    ) {
        return createPassthroughPass(renderer);
    }

    const useHalfFloat = supportsHalfFloat(renderer);

    const size = new Vector2();
    let target: WebGLRenderTarget | null = null;
    let width = 0;
    let height = 0;

    const material = new ShaderMaterial({
        uniforms: {
            tScene: { value: null },
            uDither: { value: useHalfFloat ? 0.0 : 1 / 255 },
        },
        vertexShader: FULLSCREEN_VERTEX,
        fragmentShader: FULLSCREEN_FRAGMENT,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
    });

    const geometry = new PlaneGeometry(2, 2);
    const quad = new Mesh(geometry, material);
    quad.frustumCulled = false;
    quad.matrixAutoUpdate = false;
    const passScene = new Scene();
    passScene.add(quad);
    const passCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

    function disposeTarget(): void {
        if (target === null) return;
        target.depthTexture?.dispose();
        target.dispose();
        target = null;
        width = 0;
        height = 0;
    }

    function resize(nextWidth: number, nextHeight: number): void {
        if (nextWidth === width && nextHeight === height) return;
        disposeTarget();
        target = new WebGLRenderTarget(nextWidth, nextHeight, {
            type: useHalfFloat ? HalfFloatType : UnsignedByteType,
            format: RGBAFormat,
            minFilter: LinearFilter,
            magFilter: LinearFilter,
            depthBuffer: true,
            stencilBuffer: false,
            samples: pickSamples(renderer, nextWidth, nextHeight),
        });
        // 深度纹理供阶段 4 的大气 Pass 使用；现在先作为管线的一部分创建，
        // 保证后续接入不再改 RT 生命周期。
        const depthTexture = new DepthTexture(
            nextWidth,
            nextHeight,
            UnsignedIntType
        );
        depthTexture.format = DepthFormat;
        target.depthTexture = depthTexture;
        material.uniforms.tScene.value = target.texture;
        width = nextWidth;
        height = nextHeight;
    }

    return {
        offscreen: true,
        render(scene, camera) {
            const buffer = renderer.getDrawingBufferSize!(size);
            resize(
                Math.max(1, Math.floor(buffer.x)),
                Math.max(1, Math.floor(buffer.y))
            );
            if (target === null) return;
            // 场景（含阴影、星空、建筑）先渲染到线性 RT
            renderer.setRenderTarget!(target);
            renderer.render(scene, camera);
            // 全屏 Pass 编码到画布
            renderer.setRenderTarget!(null);
            renderer.render(passScene, passCamera);
        },
        dispose() {
            disposeTarget();
            material.dispose();
            geometry.dispose();
            quad.removeFromParent();
        },
    };
}
