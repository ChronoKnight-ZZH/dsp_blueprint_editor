/**
 * Planet Render Pass V2
 *
 * 管线：
 *   scene -> WebGLRenderTarget（线性颜色 + DepthTexture）
 *         -> fullscreen atmospheric pass（线性颜色）
 *         -> UnrealBloomPass
 *         -> sRGB 编码 -> canvas
 *
 * V2 改造重点：
 * - 保留原有 PlanetRenderPass API、离屏 RT、深度纹理与资源释放方式。
 * - 以射线-球体几何关系计算真实星球 limb，不再用水平 elevation 代替球体轮廓。
 * - 大气拆分为 Outer Halo / Atmosphere Rim / Bright Limb 三层。
 * - PerspectiveCamera 与 OrthographicCamera 使用不同的射线起点和深度重建方式。
 * - 星球中心、星球 Up 方向可配置。
 * - Shader 内部统一使用 Linear-sRGB；只在最终输出执行一次线性 -> sRGB。
 * - 对场景几何使用基于大气路径长度的远景雾，并在星球本体前停止雾化。
 *
 * 注意：
 * - 本 Pass 假设星球是以 planetCenter 为中心、半径为 planetRadius 的球体。
 * - 场景颜色纹理必须是线性颜色（three.js RenderTarget 默认行为）。
 * - 若项目的 skyGradient 已经绘制星空，本 Pass 会将其作为天空底图保留。
 */

import {
    Color,
    DepthTexture,
    DepthFormat,
    HalfFloatType,
    LinearFilter,
    Matrix3,
    Matrix4,
    Mesh,
    OrthographicCamera,
    PlaneGeometry,
    RGBAFormat,
    Scene,
    ShaderMaterial,
    UnsignedByteType,
    UnsignedIntType,
    Vector2,
    Vector3,
    WebGLRenderTarget,
} from "three";
import type { Camera, WebGLRenderer } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { PLANET_RADIUS } from "./planetConstants";

/** PerspectiveCamera / OrthographicCamera 均满足此结构。 */
export type PlanetPassCamera = Camera & {
    near: number;
    far: number;
    isPerspectiveCamera?: boolean;
    isOrthographicCamera?: boolean;
};

/** WebGLRenderer 的最小结构接口；便于单元测试注入 stub。 */
export interface PlanetPassRenderer {
    render(scene: Scene, camera: Camera): void;
    setRenderTarget?(target: WebGLRenderTarget | null): void;
    getDrawingBufferSize?(target: Vector2): Vector2;
    capabilities?: { isWebGL2?: boolean; maxSamples?: number };
    extensions?: { get(name: string): unknown };
}

export interface PlanetRenderPass {
    readonly offscreen: boolean;
    render(scene: Scene, camera: PlanetPassCamera): void;
    setAtmosphereEnabled(enabled: boolean): void;
    setSunDirection(direction: Vector3): void;
    /** 设置星球中心（世界空间）。 */
    setPlanetCenter?(center: Vector3): void;
    /** 设置星球 Up 方向（世界空间）。 */
    setPlanetUp?(up: Vector3): void;
    dispose(): void;
}

export interface PlanetRenderPassOptions {
    planetRadius?: number;
    atmosphereHeight?: number;
    atmosphereStrength?: number;
    fogDensity?: number;
    planetCenter?: Vector3;
    planetUp?: Vector3;
    /** 大气外层光晕颜色，Linear-sRGB。 */
    outerHaloColor?: number;
    /** 大气边缘光颜色，Linear-sRGB。 */
    rimColor?: number;
    /** 最亮的 limb 颜色，Linear-sRGB。 */
    limbColor?: number;
    /** 线性空间下的天空顶端颜色。 */
    zenithColor?: number;
    /** 线性空间下的地平线颜色。 */
    horizonColor?: number;
    /** 线性空间下的星球背光/天底颜色。 */
    nadirColor?: number;
    /** 线性空间下的远景雾颜色。 */
    fogColor?: number;
    /** 是否启用场景距离雾。 */
    fogEnabled?: boolean;
}

const MAX_SAMPLES = 4;
const HIGH_RES_PIXELS = 4_000_000;
const EPSILON = 1e-5;

// const atmosphereConfig = {
//     atmosphereStrength: 0.65,
//     atmosphereHeight: PLANET_RADIUS * 0.025,
// };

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
    gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const FULLSCREEN_FRAGMENT = /* glsl */ `
precision highp float;

uniform sampler2D tScene;
uniform sampler2D tDepth;

uniform mat4 uInverseProjection;
uniform mat3 uCameraRotation;
uniform vec3 uCameraPosition;
uniform vec3 uPlanetCenter;
uniform vec3 uPlanetUp;
uniform vec2 uNearFar;
uniform float uIsOrthographic;

uniform float uAtmosphereEnabled;
uniform float uFogEnabled;
uniform float uPlanetRadius;
uniform float uAtmosphereHeight;
uniform float uAtmosphereStrength;
uniform float uFogDensity;
uniform vec3 uSunDirection;

uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uNadir;
uniform vec3 uOuterHaloColor;
uniform vec3 uRimColor;
uniform vec3 uLimbColor;
uniform vec3 uFogColor;

varying vec2 vUv;

const float INF = 1.0e20;
const float PI = 3.141592653589793;

/** 计算射线与以原点为中心的球体交点。方向 dir 必须归一化。 */
bool raySphere(
    vec3 origin,
    vec3 dir,
    float radius,
    out float tNear,
    out float tFar
) {
    float b = dot(origin, dir);
    float c = dot(origin, origin) - radius * radius;
    float discriminant = b * b - c;

    if (discriminant < 0.0) {
        tNear = 0.0;
        tFar = 0.0;
        return false;
    }

    float root = sqrt(max(discriminant, 0.0));
    tNear = -b - root;
    tFar = -b + root;
    return tFar > 0.0;
}

/** 由深度纹理重建 view-space 位置。WebGL depth [0,1] -> NDC z [-1,1]。 */
vec3 reconstructViewPosition(vec2 uv, float depth) {
    vec2 ndc = uv * 2.0 - 1.0;
    vec4 clip = vec4(ndc, depth * 2.0 - 1.0, 1.0);
    vec4 view = uInverseProjection * clip;
    return view.xyz / max(abs(view.w), 1e-8) * sign(view.w);
}

/**
 * 计算每个像素的世界空间射线。
 * 透视相机：射线起点为相机位置。
 * 正交相机：每个像素的射线起点位于相机近裁剪平面，方向平行。
 */
void makeWorldRay(
    vec2 uv,
    out vec3 rayOrigin,
    out vec3 rayDirection,
    out vec3 viewPosition
) {
    vec2 ndc = uv * 2.0 - 1.0;

    if (uIsOrthographic > 0.5) {
        vec4 nearClip = vec4(ndc, -1.0, 1.0);
        vec4 farClip = vec4(ndc, 1.0, 1.0);

        vec4 nearView4 = uInverseProjection * nearClip;
        vec4 farView4 = uInverseProjection * farClip;

        vec3 nearView = nearView4.xyz / max(abs(nearView4.w), 1e-8)
            * sign(nearView4.w);
        vec3 farView = farView4.xyz / max(abs(farView4.w), 1e-8)
            * sign(farView4.w);

        rayOrigin = uCameraPosition + uCameraRotation * nearView;
        rayDirection = normalize(uCameraRotation * (farView - nearView));
        viewPosition = nearView;
    } else {
        vec4 farClip = vec4(ndc, 1.0, 1.0);
        vec4 farView4 = uInverseProjection * farClip;
        vec3 farView = farView4.xyz / max(abs(farView4.w), 1e-8)
            * sign(farView4.w);

        vec3 rayView = normalize(farView);
        rayOrigin = uCameraPosition;
        rayDirection = normalize(uCameraRotation * rayView);
        viewPosition = rayView;
    }
}

/** 根据最近掠过距离构造球体 limb 的三层大气光。 */
vec3 evaluateLimbAtmosphere(
    vec3 rayOrigin,
    vec3 rayDirection,
    float cameraRadius,
    float outerRadius
) {
    vec3 relativeOrigin = rayOrigin - uPlanetCenter;

    float along = dot(relativeOrigin, rayDirection);

    float closestSq = max(
        dot(relativeOrigin, relativeOrigin)
        - along * along,
        0.0
    );

    float closest = sqrt(closestSq);

    float h = max(
    uAtmosphereHeight / uPlanetRadius,
    0.001
);

float limb = closest / uPlanetRadius;

// 相对于星球表面的归一化距离
float d = (limb - 1.0) / h;

// 外部光晕：只在星球外部衰减
float outerGlow = 0.0;

if (d > 0.0) {
    outerGlow = exp(-d * 1.8);
}

// 内侧散射：只在大气内部出现
float innerGlow = exp(
    -pow((d - 0.45) / 0.55, 2.0)
);

// 细窄轮廓光
float rim = exp(
    -pow((d - 0.12) / 0.16, 2.0)
);

// 最亮的边缘光
float brightRim = exp(
    -pow((d - 0.04) / 0.045, 2.0)
);

// 外层蓝色扩散
vec3 glow =
      uOuterHaloColor * outerGlow * 0.22
    + uRimColor * innerGlow * 0.12
    + uRimColor * rim * 0.28
    + uLimbColor * brightRim * 0.30;

    return glow * outsideFade * forwardFade;
}

/** 天空渐变：up 方向仅控制天空分布，不再决定星球 limb 的位置。 */
vec3 evaluateSkyGradient(vec3 rayDirection) {
    float elevation = dot(normalize(rayDirection), normalize(uPlanetUp));
    float horizonBand = exp(-elevation * elevation * 5.0);

    vec3 sky = mix(uZenith, uHorizon, horizonBand);
    float lowerFade = smoothstep(-0.32, 0.02, elevation);
    return mix(uNadir, sky, lowerFade);
}

void main() {
    vec3 sceneColor = texture2D(tScene, vUv).rgb;

    if (uAtmosphereEnabled < 0.5) {
        gl_FragColor = vec4(sceneColor, 1.0);
        return;
    }

    float depth = texture2D(tDepth, vUv).x;
    bool isSky = depth >= 0.999999;

    vec3 rayOrigin;
    vec3 rayDirection;
    vec3 unusedViewPosition;
    makeWorldRay(vUv, rayOrigin, rayDirection, unusedViewPosition);

    vec3 relativeOrigin = rayOrigin - uPlanetCenter;
    float cameraRadius = length(uCameraPosition - uPlanetCenter);
    float outerRadius = uPlanetRadius + max(uAtmosphereHeight, 0.001);

    float outerNear;
    float outerFar;
    bool hitsAtmosphere = raySphere(
        relativeOrigin,
        rayDirection,
        outerRadius,
        outerNear,
        outerFar
    );

    float groundNear;
    float groundFar;
    bool hitsGround = raySphere(
        relativeOrigin,
        rayDirection,
        uPlanetRadius,
        groundNear,
        groundFar
    );

    float sceneDistance = INF;
    vec3 sceneWorldPosition = rayOrigin;

    if (!isSky) {
        vec3 viewPosition = reconstructViewPosition(vUv, depth);
        sceneWorldPosition = uCameraPosition
            + uCameraRotation * viewPosition;

        if (uIsOrthographic > 0.5) {
            sceneDistance = max(
                dot(sceneWorldPosition - rayOrigin, rayDirection),
                0.0
            );
        } else {
            sceneDistance = length(sceneWorldPosition - uCameraPosition);
        }
    }

    // 星球表面是不透明遮挡体：场景物体在星球背后时，不允许大气雾穿过星球。
    float groundDistance = INF;
    if (hitsGround) {
        float candidate = groundNear > 0.0 ? groundNear : groundFar;
        if (candidate > 0.001) groundDistance = candidate;
    }

    float visibleDistance = min(sceneDistance, groundDistance);

    // 天空基础色。原 skyGradient / 星云仍作为 sceneColor 底图。
    vec3 skyColor = evaluateSkyGradient(rayDirection);

    // 以射线到星球中心的最近距离生成真实球体轮廓光。
    vec3 limbGlow = evaluateLimbAtmosphere(
        rayOrigin,
        rayDirection,
        cameraRadius,
        outerRadius
    );

    vec3 color;

    if (isSky) {
        color = sceneColor + skyColor;

        if (hitsAtmosphere) {
            // 仅当射线确实穿过大气壳、且没有先被星球挡住时叠加轮廓光。
            color += limbGlow * uAtmosphereStrength;
        }
    } else {
        color = sceneColor;

        if (uFogEnabled > 0.5 && hitsAtmosphere) {
            float atmosphereStart = max(outerNear, 0.0);
            float atmosphereEnd = min(outerFar, visibleDistance);
            float atmospherePath = max(atmosphereEnd - atmosphereStart, 0.0);

            // 视线穿越大气路径越长，雾越明显；相机高空时适度减弱。
            float altitude = max(
                cameraRadius - uPlanetRadius,
                0.0
            ) / max(uAtmosphereHeight, 0.001);
            float altitudeFactor = 1.0 - clamp(altitude, 0.0, 1.0) * 0.45;

            float pathFog = 1.0 - exp(
                -atmospherePath * uFogDensity * altitudeFactor
            );
            pathFog = clamp(pathFog, 0.0, 0.82);

            vec3 hitNormal = normalize(
                sceneWorldPosition - uPlanetCenter
            );
            float sunAmount = clamp(
                dot(hitNormal, normalize(uSunDirection)) * 0.5 + 0.5,
                0.0,
                1.0
            );

            vec3 fogTint = mix(
                uFogColor,
                uRimColor,
                0.18 + sunAmount * 0.18
            );

            color = mix(color, fogTint, pathFog);
        }

        // 地平线附近的远景物体可获得轻微蓝色环境散射。
        if (uFogEnabled > 0.5) {
            float viewHorizon = 1.0 - abs(
                dot(rayDirection, normalize(uPlanetUp))
            );
            float distanceFog = 1.0 - exp(
                -max(sceneDistance, 0.0) * uFogDensity * 0.16
            );
            distanceFog = clamp(distanceFog * viewHorizon, 0.0, 0.28);
            color = mix(color, uFogColor, distanceFog);
        }
    }

    // 保持 Linear-sRGB 与 HDR 亮度，供后续 Bloom 提取高亮区域。
    gl_FragColor = vec4(color, 1.0);
}
`;

const OUTPUT_FRAGMENT = /* glsl */ `
precision highp float;

uniform sampler2D tDiffuse;
uniform float uDither;
varying vec2 vUv;

vec3 linearToSRGB(vec3 value) {
    value = max(value, vec3(0.0));
    vec3 low = value * 12.92;
    vec3 high = 1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055;
    return mix(high, low, lessThanEqual(value, vec3(0.0031308)));
}

float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
    vec3 color = texture2D(tDiffuse, vUv).rgb;
    vec3 encoded = linearToSRGB(color);
    encoded += (hash12(gl_FragCoord.xy) - 0.5) * uDither;
    gl_FragColor = vec4(clamp(encoded, 0.0, 1.0), 1.0);
}
`;

function createPassthroughPass(
    renderer: PlanetPassRenderer
): PlanetRenderPass {
    return {
        offscreen: false,
        render(scene, camera) {
            renderer.render(scene, camera);
        },
        setAtmosphereEnabled() {},
        setSunDirection() {},
        setPlanetCenter() {},
        setPlanetUp() {},
        dispose() {},
    };
}

function supportsHalfFloat(renderer: PlanetPassRenderer): boolean {
    if (renderer.capabilities?.isWebGL2 !== true) return false;
    const extensions = renderer.extensions;
    if (extensions === undefined) return true;
    return extensions.get("EXT_color_buffer_float") != null;
}

/** 将十六进制 sRGB 色值显式转换为 Linear-sRGB，避免 Shader 中二次转换。 */
function srgbHexToLinearVector(hex: number): Vector3 {
    const color = new Color(hex);
    return new Vector3(color.r, color.g, color.b);
}

export function createPlanetRenderPass(
    renderer: PlanetPassRenderer,
    options: PlanetRenderPassOptions = {}
): PlanetRenderPass {
    if (
        typeof renderer.setRenderTarget !== "function" ||
        typeof renderer.getDrawingBufferSize !== "function"
    ) {
        return createPassthroughPass(renderer);
    }

    const planetRadius = Math.max(options.planetRadius ?? PLANET_RADIUS, 0.001);
    const atmosphereHeight = Math.max(
        // 12% 星球半径：给临边散射足够的投影宽度，形成参考图中的宽 cyan 光带；
        // 参考图中大气带覆盖约数个地表格的视宽。
        options.atmosphereHeight ?? planetRadius * 0.24,
        planetRadius * 0.001
    );

    const useHalfFloat = supportsHalfFloat(renderer);
    const size = new Vector2();

    let target: WebGLRenderTarget | null = null;
    let width = 0;
    let height = 0;

    const planetCenter = options.planetCenter?.clone() ?? new Vector3();
    const planetUp = options.planetUp?.clone().normalize()
        ?? new Vector3(0, 1, 0);

    const material = new ShaderMaterial({
        uniforms: {
            tScene: { value: null },
            tDepth: { value: null },

            uInverseProjection: { value: new Matrix4() },
            uCameraRotation: { value: new Matrix3() },
            uCameraPosition: { value: new Vector3() },
            uPlanetCenter: { value: planetCenter.clone() },
            uPlanetUp: { value: planetUp.clone() },
            uNearFar: { value: new Vector2(0.1, 1000) },
            uIsOrthographic: { value: 0.0 },

            uAtmosphereEnabled: { value: 1.0 },
            uFogEnabled: { value: options.fogEnabled === false ? 0.0 : 1.0 },
            uPlanetRadius: { value: planetRadius },
            uAtmosphereHeight: { value: atmosphereHeight },
            uAtmosphereStrength: {
                value: options.atmosphereStrength ?? 0.65,
            },
            uFogDensity: {
                value: options.fogDensity ?? 0.003,
            },
            uSunDirection: { value: new Vector3(0, 0, 1) },

            // 所有颜色 uniform 都是 Linear-sRGB。
            uZenith: {
                value: srgbHexToLinearVector(options.zenithColor ?? 0x01050d),
            },
            uHorizon: {
                value: srgbHexToLinearVector(options.horizonColor ?? 0x061a30),
            },
            uNadir: {
                value: srgbHexToLinearVector(options.nadirColor ?? 0x02060d),
            },
            uOuterHaloColor: {
                value: srgbHexToLinearVector(
                    options.outerHaloColor ?? 0x0872b5
                ),
            },
            uRimColor: {
                value: srgbHexToLinearVector(options.rimColor ?? 0x00d9ff),
            },
            uLimbColor: {
                value: srgbHexToLinearVector(options.limbColor ?? 0x82efff),
            },
            uFogColor: {
                value: srgbHexToLinearVector(options.fogColor ?? 0x2382a9),
            },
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

    const initialSize = renderer.getDrawingBufferSize!(new Vector2());
    const initialWidth = Math.max(1, Math.floor(initialSize.x));
    const initialHeight = Math.max(1, Math.floor(initialSize.y));
    const composerTarget = new WebGLRenderTarget(
        initialWidth,
        initialHeight,
        {
            type: useHalfFloat ? HalfFloatType : UnsignedByteType,
            format: RGBAFormat,
            minFilter: LinearFilter,
            magFilter: LinearFilter,
            depthBuffer: false,
            stencilBuffer: false,
        }
    );
    const composer = new EffectComposer(
        renderer as WebGLRenderer,
        composerTarget
    );
    // resize 输入已经是 drawing buffer 的物理像素尺寸，不能再次乘 DPR。
    composer.setPixelRatio(1);

    const bloomPass = new UnrealBloomPass(
        new Vector2(initialWidth, initialHeight),
        0.65,
        0.85,
        0.72
    );
    // UnrealBloomPass 的 mip RT 固定使用 HalfFloatType；能力不足时保留普通输出。
    bloomPass.enabled = useHalfFloat;

    const outputPass = new ShaderPass(
        new ShaderMaterial({
            uniforms: {
                tDiffuse: { value: null },
                uDither: { value: useHalfFloat ? 0.0 : 1 / 255 },
            },
            vertexShader: FULLSCREEN_VERTEX,
            fragmentShader: OUTPUT_FRAGMENT,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
        })
    );

    composer.addPass(new RenderPass(passScene, passCamera));
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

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

        const depthTexture = new DepthTexture(
            nextWidth,
            nextHeight,
            UnsignedIntType
        );
        depthTexture.format = DepthFormat;
        target.depthTexture = depthTexture;

        material.uniforms.tScene.value = target.texture;
        material.uniforms.tDepth.value = depthTexture;

        width = nextWidth;
        height = nextHeight;
        composer.setSize(nextWidth, nextHeight);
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

            camera.updateMatrixWorld(true);

            material.uniforms.uInverseProjection.value.copy(
                camera.projectionMatrixInverse
            );

            (material.uniforms.uCameraRotation.value as Matrix3)
                .setFromMatrix4(camera.matrixWorld);

            (material.uniforms.uCameraPosition.value as Vector3)
                .setFromMatrixPosition(camera.matrixWorld);

            (material.uniforms.uPlanetCenter.value as Vector3)
                .copy(planetCenter);

            (material.uniforms.uPlanetUp.value as Vector3)
                .copy(planetUp)
                .normalize();

            (material.uniforms.uNearFar.value as Vector2).set(
                camera.near,
                camera.far
            );

            material.uniforms.uIsOrthographic.value =
                (camera as PlanetPassCamera).isOrthographicCamera === true
                    ? 1.0
                    : 0.0;

            renderer.setRenderTarget!(target);
            renderer.render(scene, camera);
            renderer.setRenderTarget!(null);
            composer.render();
        },

        setAtmosphereEnabled(enabled) {
            material.uniforms.uAtmosphereEnabled.value = enabled ? 1.0 : 0.0;
        },

        setSunDirection(direction) {
            const value = material.uniforms.uSunDirection.value as Vector3;
            if (direction.lengthSq() < EPSILON) {
                value.set(0, 0, 1);
            } else {
                value.copy(direction).normalize();
            }
        },

        setPlanetCenter(center) {
            planetCenter.copy(center);
            (material.uniforms.uPlanetCenter.value as Vector3).copy(center);
        },

        setPlanetUp(up) {
            if (up.lengthSq() < EPSILON) return;
            planetUp.copy(up).normalize();
            (material.uniforms.uPlanetUp.value as Vector3).copy(planetUp);
        },

        dispose() {
            disposeTarget();
            composer.dispose();
            bloomPass.dispose();
            outputPass.dispose();
            material.dispose();
            geometry.dispose();
            quad.removeFromParent();
        },
    };
}
