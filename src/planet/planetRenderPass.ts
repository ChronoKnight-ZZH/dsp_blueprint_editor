/**
 * 星球场景的统一屏幕管线与大气 Pass。
 *
 * 管线：
 *
 *   EffectComposer → RenderPass → AtmospherePass
 *                 → OverlayPass（可选）→ GradePass（可选）
 *                 → OutputPass → 画布
 *
 * 大气部分把原始 Ku 的 GLSL 逐行移植过来，参数只从游戏 manifest 的
 * `environment.atmosphere` 材质读取（`src/data/manifest.json`），不预设默认值：
 * - 用场景深度重建每个像素的世界方向与场景距离；
 * - 与「地面球 / 大气外球」求交，得到视线穿过大气的路径与最近点高度；
 * - Color0..Color3 高度颜色、Color4..Color8 日落散射、Sky0..Sky4 天空渐变；
 * - 太阳方向驱动昼/夜/晨昏/日出散射与临边光；
 * - 近地雾、远景雾、饱和度控制与指数 Rim 雾覆盖地表/建筑；
 * - 天空像素 = 大气背景色 + 星空/星云（星空由 skyGradient 单独绘制）。
 *
 * 颜色空间（three r160）：
 * - 渲染到非 XR 的 RenderTarget 时 three 固定按线性输出，RT 里是**线性值**；
 * - AtmospherePass 保持线性颜色；最终由 OutputPass 负责输出色彩空间转换；
 * - 自定义 ShaderMaterial（skyGradient / planetGrid）都要按线性写颜色。
 */

import {
    DepthTexture,
    DepthFormat,
    HalfFloatType,
    LinearFilter,
    Matrix4,
    OrthographicCamera,
    RGBAFormat,
    Scene,
    ShaderMaterial,
    UnsignedByteType,
    UnsignedIntType,
    Vector2,
    Vector3,
    Vector4,
    WebGLRenderTarget,
} from "three";
import type { Camera, WebGLRenderer } from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { PLANET_RADIUS } from "./planetConstants";

/** 主相机需要提供 near/far（PerspectiveCamera / OrthographicCamera 均满足） */
export type PlanetPassCamera = Camera & { near: number; far: number };

/** EffectComposer 需要完整的 WebGLRenderer API。 */
export type PlanetPassRenderer = WebGLRenderer;

export interface PlanetRenderPass {
    /** true = 走离屏 RT；false = 渲染器能力不足，直接画布（单测 stub） */
    readonly offscreen: boolean;
    render(scene: Scene, camera: PlanetPassCamera): void;
    /** 大气只在 editor 主题启用；关闭时只做线性→sRGB 编码 */
    setAtmosphereEnabled(enabled: boolean): void;
    /** 固定太阳方向（世界空间，指向太阳） */
    setSunDirection(direction: Vector3): void;
    dispose(): void;
}

/** 游戏 manifest 中 atmosphere 材质的 float 参数（`material.floats` 的键）。 */
export type AtmosphereFloatKey =
    | "_Intensity" | "_AtmoDensity" | "_FogDensity" | "_FarFogDensity"
    | "_FogSaturate" | "_RimFogExp" | "_RimFogPower" | "_SunColorAdd"
    | "_SunColorUse" | "_SunColorSkyUse" | "_SkyAtmosPower";

/** 游戏 manifest 中 atmosphere 材质的 vec4 参数（`material.colors` 的键）。 */
export type AtmosphereColorKey =
    | "_PlanetRadius"
    | "_Color0" | "_Color1" | "_Color2" | "_Color3" | "_Color4"
    | "_Color5" | "_Color6" | "_Color7" | "_Color8"
    | "_ColorF"
    | "_Sky0" | "_Sky1" | "_Sky2" | "_Sky3" | "_Sky4";

/**
 * `manifest.environment.atmosphere` 指向的材质。这里只描述移植用到的两张表：
 * 11 个 float + 16 个 vec4；材质其余字段（textures/blend…）与大气 Pass 无关。
 */
export interface AtmosphereManifest {
    floats: Record<AtmosphereFloatKey, number>;
    colors: Record<AtmosphereColorKey, readonly number[]>;
}

const ATMOSPHERE_FLOAT_KEYS: readonly AtmosphereFloatKey[] = [
    "_Intensity", "_AtmoDensity", "_FogDensity", "_FarFogDensity",
    "_FogSaturate", "_RimFogExp", "_RimFogPower", "_SunColorAdd",
    "_SunColorUse", "_SunColorSkyUse", "_SkyAtmosPower",
];

/** `_PlanetRadius` 走 Vector3（xyz = 地面/地表/大气外半径），其余 15 个进 vec4。 */
const ATMOSPHERE_VEC4_KEYS: readonly Exclude<AtmosphereColorKey, "_PlanetRadius">[] = [
    "_Color0", "_Color1", "_Color2", "_Color3", "_Color4",
    "_Color5", "_Color6", "_Color7", "_Color8",
    "_ColorF",
    "_Sky0", "_Sky1", "_Sky2", "_Sky3", "_Sky4",
];

/**
 * 完整校验 manifest 的大气参数：缺项、非有限值、半径非法都直接抛错，
 * 不允许用默认值顶替真实参数（与游戏 `new Ku(...)` 的校验一致）。
 */
function validateAtmosphereManifest(manifest: AtmosphereManifest): void {
    if (!manifest || !manifest.floats || !manifest.colors) {
        throw new Error(
            "缺少大气 manifest：请在 options.atmosphereManifest 传入 manifest.environment.atmosphere"
        );
    }
    for (const key of ATMOSPHERE_FLOAT_KEYS) {
        if (!Number.isFinite(manifest.floats[key])) {
            throw new Error(`大气 manifest 的 float 参数 ${key} 缺失或非有限值`);
        }
    }

    const radius = manifest.colors._PlanetRadius;
    if (!Array.isArray(radius) || radius.length !== 4 || !radius.every(Number.isFinite)) {
        throw new Error("大气 manifest 的 _PlanetRadius 必须是长度为 4 的有限数组");
    }
    if (!(radius[0] > 0) || !(radius[1] > 0) || !(radius[2] > radius[0])) {
        throw new Error(
            "大气 manifest 的 _PlanetRadius 非法：需要 0 < 地面/地表半径，且外半径 > 地面半径"
        );
    }

    for (const key of ATMOSPHERE_VEC4_KEYS) {
        const value = manifest.colors[key];
        if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) {
            throw new Error(`大气 manifest 的 ${key} 必须是长度为 4 的有限数组`);
        }
    }
}

export interface PlanetRenderPassOptions {
    /** 星球基准地面半径（世界单位）；manifest 的 _PlanetRadius 会按它整体换算。 */
    planetRadius?: number;
    /** 星球中心世界坐标；相机与观察点都会转换到以球心为原点的局部空间。 */
    planetCenter?: Vector3;
    /** 观察中心方向（球心局部空间，只取方向）；对应原始 _LocalPos，保持引用以便逐帧更新。 */
    localPosition?: Vector3;
    /** 游戏 manifest 的大气材质：`manifest.environment.atmosphere`。 */
    atmosphereManifest: AtmosphereManifest;
    /** 可选 OverlayPass，插入 AtmospherePass 之后。 */
    overlayPass?: Pass;
    /** 可选 GradePass，插入 OverlayPass 之后、OutputPass 之前。 */
    gradePass?: Pass;
}

/** MSAA 采样数上限；高分辨率下自动降到 2× 控制显存 */
const MAX_SAMPLES = 4;
/** 高分辨率阈值（像素数）：超过后把 MSAA 降到 2× */
const HIGH_RES_PIXELS = 4_000_000;

function pickSamples(
    renderer: PlanetPassRenderer,
    width: number,
    height: number
): number {
    if (!renderer.capabilities.isWebGL2) return 0;
    const cap = width * height > HIGH_RES_PIXELS ? 2 : MAX_SAMPLES;
    return Math.min(cap, renderer.capabilities.maxSamples);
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
uniform sampler2D tDepth;
uniform mat4 uInverseProjection;
uniform mat4 uCameraWorld;
uniform vec2 uNearFar;
uniform vec3 uCameraPosition;
uniform vec3 uLocalPosition;
uniform vec3 uSunDirection;
uniform vec3 uPlanetRadius;

uniform float uRimFogExp;
uniform float uRimFogPower;
uniform float uAtmoDensity;
uniform float uSkyAtmosPower;
uniform float uFarFogDensity;
uniform float uFogDensity;
uniform float uFogSaturate;
uniform float uIntensity;
uniform float uSunColorUse;
uniform float uSunColorSkyUse;
uniform float uDistanceControl;
uniform float uIntensityControl;
uniform float uSunRiseScatterPower;
uniform float uAtmosphereEnabled;
// 原始 manifest 中 _SunColorAdd 在 float 表里，GLSL 也按标量使用。
uniform float uSunColorAdd;

uniform vec4 uColor0;
uniform vec4 uColor1;
uniform vec4 uColor2;
uniform vec4 uColor3;
uniform vec4 uColor4;
uniform vec4 uColor5;
uniform vec4 uColor6;
uniform vec4 uColor7;
uniform vec4 uColor8;
uniform vec4 uColorF;
uniform vec4 uSky0;
uniform vec4 uSky1;
uniform vec4 uSky2;
uniform vec4 uSky3;
uniform vec4 uSky4;

varying vec2 vUv;

float sat(float x) { return clamp(x, 0.0, 1.0); }
float cube(float x) { return x * x * x; }

float perspectiveDepthToViewZ(float depth, float nearPlane, float farPlane) {
    return (nearPlane * farPlane) /
        ((farPlane - nearPlane) * depth - farPlane);
}

vec4 atmosphere(vec3 ray, float sceneDistance) {
    float groundRadius = uPlanetRadius.x * (1.0 + uDistanceControl * 0.025);
    float outerRadius = uPlanetRadius.z * (1.0 + uDistanceControl * 0.07);
    float cameraRadius = length(uCameraPosition);

    if (cameraRadius <= groundRadius) return vec4(0.0);

    float along = dot(uCameraPosition, ray);
    vec3 closest = uCameraPosition - ray * along;
    float impact = length(closest);

    if (impact >= outerRadius - 0.001) return vec4(0.0);

    float halfChord = sqrt(max(outerRadius * outerRadius - impact * impact, 0.0));
    float exitDistance = max(halfChord - along, 0.0);
    if (exitDistance <= 0.0) return vec4(0.0);

    float entryDistance = max(-halfChord - along, 0.0);
    float groundDistance = 100000.0;

    if (impact < uPlanetRadius.y) {
        groundDistance = max(
            -sqrt(max(uPlanetRadius.y * uPlanetRadius.y - impact * impact, 0.0)) - along,
            0.0
        );
        if (groundDistance < 0.001) groundDistance = 100000.0;
    }

    float stopDistance = min(sceneDistance, groundDistance);
    float surface = sat((exitDistance - stopDistance) * 0.01);
    float sky = 1.0 - sat((entryDistance - stopDistance) * 0.1);
    float thickness = outerRadius - groundRadius;
    float span = stopDistance - entryDistance;
    float rimSpan = thickness * uRimFogExp;
    float safeRimSpan = max(rimSpan, 0.0001);
    float rim = pow(sat(max(span - rimSpan, 0.0) / safeRimSpan), uRimFogPower);
    float farRim = pow(sat(max(span - rimSpan * 0.95, 0.0) /
        max(rimSpan * 0.95, 0.0001)), 1.5);
    float pathLength = min(stopDistance, exitDistance) - entryDistance;

    vec3 exitPoint = uCameraPosition + ray * min(stopDistance, exitDistance);
    float cameraHeight = cameraRadius - groundRadius;
    float cameraAltitude = max(cameraHeight / max(thickness, 0.0001), 0.0);
    float stopHeight = length(uCameraPosition + ray * stopDistance) - groundRadius;
    float stopAltitude = stopHeight / max(thickness, 0.0001);
    float closestAltitude = ((along < 0.0 ? impact : cameraRadius) - groundRadius) /
        max(thickness, 0.0001);
    float horizonDistance = sqrt(max(cameraRadius * cameraRadius -
        groundRadius * groundRadius, 0.0));
    float elevation = sat((length(uCameraPosition + ray * horizonDistance) -
        groundRadius) / max(horizonDistance, 0.0001));
    float distant = sat((cameraHeight - 350.0) * 0.002);

    float sunAtLimb = dot(uSunDirection, closest) / max(groundRadius, 0.0001);
    float sunInView = dot(uSunDirection, ray);
    float sunAtCamera = dot(uSunDirection, uCameraPosition / max(cameraRadius, 0.0001));
    float sunAtTarget = dot(uSunDirection, normalize(uLocalPosition + vec3(0.000001)));
    float sunAtExit = dot(uSunDirection, normalize(exitPoint + vec3(0.000001)));
    float insideLimb = sat(1.0 - impact / max(groundRadius, 0.0001));

    float dusk = sat(1.0 - sunAtLimb * 2.0) *
        sat(1.0 - (abs(sunAtCamera) - 0.8) * 5.0) *
        min(cameraAltitude, 1.0) * 0.7;

    float sunScatter = cube(max((0.2 - insideLimb) * 5.0, 0.0)) *
        pow(sat(sunInView), uSunRiseScatterPower) * (1.0 - elevation);
    float night = sat(0.05 - sunAtCamera);
    float surfaceLight = pow(sat((sunAtExit + 0.9) * 0.48), 2.0) + insideLimb * 0.1;
    float densityHeight = sat(1.0 - closestAltitude);

    float sunrise = sat((closestAltitude + 0.1) * 10.0) *
        pow(densityHeight, 5.0) *
        min(cameraAltitude * 0.5 + 0.25, 1.0) *
        pow(sat((sunInView - 0.5) * 2.0), uSunRiseScatterPower * 0.5);
    sunrise *= sunrise;

    float skyWeight = pow(sat(1.25 - cameraAltitude * 1.1), 2.0);
    float density = (uAtmoDensity + uDistanceControl * 0.5) *
        pow(densityHeight, uSkyAtmosPower);

    float lightDensity = cube(max(sunAtLimb * 0.55 + 0.45, 0.0)) *
        sat(sunAtCamera + 1.5) + max(night * night - 0.9, 0.0) * 0.5;

    float lowFog = pow(sat(1.0 - (stopAltitude - 0.015) * 12.0), 2.0) *
        surface * mix(rim, farRim, distant);
    float horizonFog = sqrt(min(insideLimb * 4.0, 1.0)) *
        pow(sat((0.9 - abs(sunAtCamera + 0.4)) * 1.2), 2.0) *
        0.25 * sat(cameraAltitude - 1.0);

    float farFog = min(
        pow(max((pathLength - 40.0) * 0.015, 0.0), 2.0) * 0.7 +
        sat(cameraAltitude - 0.7) * 0.3,
        1.0
    ) * (uFarFogDensity + uDistanceControl * 0.4);

    float fog = min(
        horizonFog + farFog +
        (cube(max((pathLength - 20.0) / (horizonDistance + 10.0), 0.0)) +
        lowFog) * uFogDensity,
        distant * 0.25 + 0.6
    ) * max(1.0 - pow(stopAltitude * 2.0, 2.0), 0.0);

    float alpha = mix(lightDensity * density, fog, surface) + sunrise * sky;

    vec3 color = uColor0.rgb;
    if (closestAltitude < 0.33)
        color = mix(uColor0.rgb, uColor1.rgb, (0.33 - closestAltitude) * 5.0);
    if (closestAltitude < 0.13)
        color = mix(uColor1.rgb, uColor2.rgb, (0.13 - closestAltitude) * 20.0);
    if (closestAltitude < 0.08)
        color = mix(uColor2.rgb, uColor3.rgb, (0.08 - closestAltitude) * 20.0);
    if (closestAltitude <= 0.03) color = uColor3.rgb;

    color *= 1.0 + (1.0 - sat(sunInView + 0.5) - dusk * dusk) *
        (uColorF.rgb * 2.0 - 1.0);
    color = mix(color, mix(uColor5.rgb, uColor6.rgb, cube(1.0 - insideLimb)), dusk);
    color = mix(color, uColor7.rgb, night * night);
    color = mix(color, uColor4.rgb + uSunColorAdd * color,
        sunScatter * uSunColorUse);
    color += sunrise * uColor4.rgb * 3.0;

    vec3 fogColor = mix(vec3(dot(color, vec3(0.3, 0.6, 0.1))), color, uFogSaturate);
    color = mix(color, fogColor * surfaceLight * uColor8.rgb, surface) * uIntensity;
    alpha = sat(alpha * uIntensity) * cube(1.0 - elevation);

    float day = pow(sat(sunAtTarget + 0.5 + sunInView * 0.6), 2.0);
    vec4 lowSky = mix(uSky0, uSky2, day);
    vec4 highSky = mix(uSky1, uSky3, day);
    vec4 skyColor = mix(lowSky, highSky,
        1.0 - cube(max(1.0 - elevation * 3.0, 0.0)));

    float sunSky = pow(
        min(pow(1.0 - abs(sunAtTarget), 2.0), 0.8) * sat(sunInView),
        2.0
    ) * uSunColorSkyUse;

    skyColor.rgb = mix(skyColor.rgb,
        uSky4.rgb + uSunColorAdd * skyColor.rgb, sunSky);
    skyColor.a = sat(mix(pow(1.2 - elevation, 2.0) * skyColor.a, fog, surface));
    skyColor.rgb *= mix(1.0,
        sat(cube(sunAtTarget * 0.45 + 0.5) * skyColor.a), surface);

    vec4 result = mix(vec4(color, alpha), skyColor, skyWeight);
    result.a *= uIntensityControl;
    return result;
}

void main() {
    vec4 scene = texture2D(tScene, vUv);
    if (uAtmosphereEnabled < 0.5) {
        gl_FragColor = scene;
        return;
    }

    vec2 ndc = vUv * 2.0 - 1.0;
    vec4 viewPoint = uInverseProjection * vec4(ndc, 1.0, 1.0);
    vec3 viewRay = normalize(viewPoint.xyz / max(abs(viewPoint.w), 0.000001));
    vec3 worldRay = normalize(mat3(uCameraWorld) * viewRay);

    float depth = texture2D(tDepth, vUv).x;
    float viewDistance = -perspectiveDepthToViewZ(depth, uNearFar.x, uNearFar.y);
    // 与原始 Ku 代码一致：深度为 clear=1 的天空像素也使用 far plane 距离。
    float sceneDistance = viewDistance / max(abs(viewRay.z), 0.000001);

    vec4 air = atmosphere(worldRay, sceneDistance);
    gl_FragColor = vec4(mix(scene.rgb, air.rgb, sat(air.a)), scene.a);
}
`;

/**
 * EffectComposer 中的深度感知大气 Pass。
 *
 * RenderPass 将场景颜色和深度写入 readBuffer；本 Pass 同时采样
 * readBuffer.texture 与 readBuffer.depthTexture，再把结果写入 writeBuffer。
 */
class AtmospherePass extends Pass {
    private readonly material: ShaderMaterial;
    private readonly quad: FullScreenQuad;
    private readonly planetCenter: Vector3;
    /** 世界单位的地面半径（= options.worldRadius）。 */
    private readonly worldRadius: number;
    /** 大气高度：manifest 的 (外半径 - 地面半径) 换算到世界单位。 */
    private readonly atmosphereHeight: number;

    constructor(options: {
        worldRadius: number;
        planetCenter: Vector3;
        localPosition: Vector3;
        manifest: AtmosphereManifest;
    }) {
        super();
        this.needsSwap = true;
        this.planetCenter = options.planetCenter.clone();
        this.worldRadius = options.worldRadius;

        const manifest = options.manifest;
        const [groundRadius, surfaceRadius, outerRadius] =
            manifest.colors._PlanetRadius;
        // 原始 Ku：所有半径整体乘「世界半径 / manifest 地面半径」做单位换算。
        const scale = this.worldRadius / groundRadius;
        this.atmosphereHeight = (outerRadius - groundRadius) * scale;

        const colorUniforms: Record<string, { value: Vector4 }> = {};
        for (const key of ATMOSPHERE_VEC4_KEYS) {
            const [r, g, b, a] = manifest.colors[key];
            colorUniforms[`u${key.slice(1)}`] = {
                value: new Vector4(r, g, b, a),
            };
        }

        this.material = new ShaderMaterial({
            uniforms: {
                tScene: { value: null },
                tDepth: { value: null },
                uInverseProjection: { value: new Matrix4() },
                uCameraWorld: { value: new Matrix4() },
                uNearFar: { value: new Vector2(0.1, 1000) },
                uCameraPosition: { value: new Vector3() },
                // 保持引用：调用方逐帧把观察中心写进同一个 Vector3。
                uLocalPosition: { value: options.localPosition },
                uSunDirection: { value: new Vector3(0, 0, 1) },
                uPlanetRadius: {
                    value: new Vector3(
                        this.worldRadius,
                        surfaceRadius * scale,
                        outerRadius * scale
                    ),
                },
                uRimFogExp: { value: manifest.floats._RimFogExp },
                uRimFogPower: { value: manifest.floats._RimFogPower },
                uAtmoDensity: { value: manifest.floats._AtmoDensity },
                uSkyAtmosPower: { value: manifest.floats._SkyAtmosPower },
                uFarFogDensity: { value: manifest.floats._FarFogDensity },
                uFogDensity: { value: manifest.floats._FogDensity },
                uFogSaturate: { value: manifest.floats._FogSaturate },
                uIntensity: { value: manifest.floats._Intensity },
                uSunColorAdd: { value: manifest.floats._SunColorAdd },
                uSunColorUse: { value: manifest.floats._SunColorUse },
                uSunColorSkyUse: { value: manifest.floats._SunColorSkyUse },
                uDistanceControl: { value: 0 },
                uIntensityControl: { value: 1 },
                // 逐帧会被 setCamera 的原始公式覆盖，初值只用于首帧前。
                uSunRiseScatterPower: { value: 60 },
                uAtmosphereEnabled: { value: 1 },
                ...colorUniforms,
            },
            vertexShader: FULLSCREEN_VERTEX,
            fragmentShader: FULLSCREEN_FRAGMENT,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
        });
        this.quad = new FullScreenQuad(this.material);
    }

    setCamera(camera: PlanetPassCamera): void {
        camera.updateMatrixWorld();
        this.material.uniforms.uInverseProjection.value.copy(camera.projectionMatrixInverse);
        this.material.uniforms.uCameraWorld.value.copy(camera.matrixWorld);
        const cameraPosition = this.material.uniforms.uCameraPosition.value as Vector3;
        cameraPosition.setFromMatrixPosition(camera.matrixWorld).sub(this.planetCenter);
        this.material.uniforms.uNearFar.value.set(camera.near, camera.far);

        // 逐帧公式与原始 Ku.render 一致：distance = 相机到球心的距离。
        const distance = Math.max(cameraPosition.length(), 1e-6);
        const radius = this.material.uniforms.uPlanetRadius.value as Vector3;
        // 大气外球随视距膨胀：近处贴住 manifest 外半径，远处最多放大到 2.7 倍高度。
        radius.z = this.worldRadius +
            this.atmosphereHeight * (2.7 - 1.7 * Math.min(4000 / distance, 1));
        this.material.uniforms.uDistanceControl.value = Math.max(distance / 6000 - 1, 0);
        this.material.uniforms.uIntensityControl.value = Math.min(8000 / distance, 1);
        this.material.uniforms.uSunRiseScatterPower.value = Math.max(
            60,
            0.18 * (distance - 2 * this.worldRadius)
        );
    }

    setAtmosphereEnabled(enabled: boolean): void {
        this.material.uniforms.uAtmosphereEnabled.value = enabled ? 1 : 0;
    }

    setSunDirection(direction: Vector3): void {
        const value = this.material.uniforms.uSunDirection.value as Vector3;
        if (direction.lengthSq() < 1e-8) value.set(0, 0, 1);
        else value.copy(direction).normalize();
    }

    override render(
        renderer: WebGLRenderer,
        writeBuffer: WebGLRenderTarget,
        readBuffer: WebGLRenderTarget
    ): void {
        this.material.uniforms.tScene.value = readBuffer.texture;
        this.material.uniforms.tDepth.value = readBuffer.depthTexture;
        if (this.renderToScreen) renderer.setRenderTarget(null);
        else renderer.setRenderTarget(writeBuffer);
        this.quad.render(renderer);
    }

    override dispose(): void {
        this.material.dispose();
        this.quad.dispose();
    }
}

/**
 * 创建统一后处理管线：
 *
 * EffectComposer
 *   → RenderPass
 *   → AtmospherePass（场景颜色 + 深度）
 *   → OverlayPass（可选，由调用方注入）
 *   → GradePass（可选，由调用方注入）
 *   → OutputPass（最终 tone mapping / 输出色彩空间转换）
 *
 * Composer 的内部 RT 使用 HalfFloat（支持时）和 4× MSAA；
 * 高分辨率下自动降到 2×，避免显存开销过高。
 */
export function createPlanetRenderPass(
    renderer: PlanetPassRenderer,
    options: PlanetRenderPassOptions
): PlanetRenderPass {
    // 参数完整性先于任何 GPU 资源创建：缺项/非法值在构造期就暴露。
    validateAtmosphereManifest(options.atmosphereManifest);
    const worldRadius = options.planetRadius ?? PLANET_RADIUS;

    const useHalfFloat = renderer.capabilities.isWebGL2 &&
        renderer.extensions.has("EXT_color_buffer_float");
    const size = new Vector2();
    renderer.getDrawingBufferSize(size);
    const initialWidth = Math.max(1, Math.floor(size.x));
    const initialHeight = Math.max(1, Math.floor(size.y));
    const renderTarget = new WebGLRenderTarget(initialWidth, initialHeight, {
        type: useHalfFloat ? HalfFloatType : UnsignedByteType,
        format: RGBAFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: true,
        stencilBuffer: true,
        samples: pickSamples(renderer, initialWidth, initialHeight),
    });
    renderTarget.depthTexture = new DepthTexture(initialWidth, initialHeight, UnsignedIntType);
    renderTarget.depthTexture.format = DepthFormat;

    const composer = new EffectComposer(renderer, renderTarget);
    // EffectComposer 的 ping-pong target 必须拥有独立 depthTexture。
    const pingPongDepth = new DepthTexture(initialWidth, initialHeight, UnsignedIntType);
    pingPongDepth.format = DepthFormat;
    composer.renderTarget2.depthTexture = pingPongDepth;
    composer.setPixelRatio(1);
    composer.setSize(initialWidth, initialHeight);

    const renderPass = new RenderPass(new Scene(), new OrthographicCamera());
    const atmospherePass = new AtmospherePass({
        worldRadius,
        planetCenter: options.planetCenter ?? new Vector3(),
        localPosition: options.localPosition ?? new Vector3(0, 0, 1),
        manifest: options.atmosphereManifest,
    });
    const outputPass = new OutputPass();

    composer.addPass(renderPass);
    composer.addPass(atmospherePass);
    if (options.overlayPass) composer.addPass(options.overlayPass);
    if (options.gradePass) composer.addPass(options.gradePass);
    composer.addPass(outputPass);

    let width = initialWidth;
    let height = initialHeight;

    return {
        offscreen: true,
        render(scene, camera) {
            renderer.getDrawingBufferSize(size);
            const nextWidth = Math.max(1, Math.floor(size.x));
            const nextHeight = Math.max(1, Math.floor(size.y));
            if (nextWidth !== width || nextHeight !== height) {
                width = nextWidth;
                height = nextHeight;
                composer.setSize(width, height);
                composer.renderTarget1.samples = pickSamples(renderer, width, height);
                composer.renderTarget2.samples = pickSamples(renderer, width, height);
            }
            camera.updateMatrixWorld();
            renderPass.scene = scene;
            renderPass.camera = camera;
            // 【临时测试 C】只保留 RenderPass：丢弃 AtmospherePass / OutputPass 等后续 Pass，
            // 用于二分定位星球消失问题。验证完请恢复下一行 atmospherePass.setCamera(camera)。
            composer.passes = [renderPass];
            atmospherePass.setCamera(camera);
            composer.render();
        },
        setAtmosphereEnabled(enabled) {
            atmospherePass.setAtmosphereEnabled(enabled);
        },
        setSunDirection(direction) {
            atmospherePass.setSunDirection(direction);
        },
        dispose() {
            const sceneDepth = composer.renderTarget1.depthTexture;
            const pingDepth = composer.renderTarget2.depthTexture;
            composer.dispose();
            sceneDepth?.dispose();
            pingDepth?.dispose();
            atmospherePass.dispose();
        },
    };
}
