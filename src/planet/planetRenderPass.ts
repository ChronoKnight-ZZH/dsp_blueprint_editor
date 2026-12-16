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
    DepthStencilFormat,
    HalfFloatType,
    LinearFilter,
    Matrix4,
    OrthographicCamera,
    RGBAFormat,
    Scene,
    ShaderMaterial,
    UnsignedByteType,
    UnsignedInt248Type,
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
import {
    ATMOSPHERE_VEC4_KEYS,
    validateAtmosphereManifest,
} from "./atmosphereManifest";
import type { AtmosphereManifest } from "./atmosphereManifest";
import {
    DEFAULT_REALISTIC_PLANET_OPTIONS,
    resolveRealisticPlanetOptions,
} from "./realisticPlanetOptions";
import type {
    RealisticPlanetOptions,
    RealisticPlanetOptionsInput,
} from "./realisticPlanetOptions";

// 公开类型从本模块再导出：调用方（gameManifest / 测试）只需要认 Pass 的 API。
export type {
    AtmosphereManifest,
    AtmosphereFloatKey,
    AtmosphereColorKey,
} from "./atmosphereManifest";
export type {
    RealisticPlanetOptions,
    RealisticPlanetOptionsInput,
    RealisticAtmosphereMode,
    RealisticPlanetQuality,
    RealisticPlanetSurfaceMode,
} from "./realisticPlanetOptions";

/** 主相机需要提供 near/far（PerspectiveCamera / OrthographicCamera 均满足） */
export type PlanetPassCamera = Camera & { near: number; far: number };

/** EffectComposer 需要完整的 WebGLRenderer API。 */
export type PlanetPassRenderer = WebGLRenderer;

export interface PlanetRenderPass {
    /**
     * 是否走离屏 RT。当前实现始终为 true（大气需要可采样的场景深度）；
     * 字段留给调用方判断"画面是否还需要额外编码"，不要据此跳过 render()。
     */
    readonly offscreen: boolean;
    render(scene: Scene, camera: PlanetPassCamera): void;
    /** 大气只在 editor 主题启用；关闭时只做线性→sRGB 编码 */
    setAtmosphereEnabled(enabled: boolean): void;
    /** 固定太阳方向（世界空间，指向太阳） */
    setSunDirection(direction: Vector3): void;
    /** 更新可选真实大气和程序化云层参数；缺省配置不会启用新效果。 */
    setRealisticPlanetOptions(options: RealisticPlanetOptionsInput): void;
    dispose(): void;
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
    /** 可选真实大气和程序化云层；缺省时保持原 Manifest 渲染路径。 */
    realisticPlanet?: RealisticPlanetOptionsInput;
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
uniform float uRealisticPlanetEnabled;
uniform float uRealisticAtmosphereEnabled;
uniform float uScatteringMode;
uniform float uRealisticAtmosphereHeight;
uniform float uRayleighStrength;
uniform float uMieStrength;
uniform float uMieAnisotropy;
uniform float uRimIntensity;
uniform float uRealisticExposure;
uniform float uCloudsEnabled;
uniform float uCloudBottomHeight;
uniform float uCloudTopHeight;
uniform float uCloudDensity;
uniform float uCloudCoverage;
uniform float uCloudOpacity;
uniform float uCloudRotation;
uniform float uCloudNearFadeStart;
uniform float uCloudNearFadeEnd;
uniform float uAtmosphereSteps;
uniform float uCloudSteps;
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

// 新模式只在行星可见的射线路径上积分；所有距离均为以球心为原点的世界单位。
bool raySphere(vec3 origin, vec3 direction, float radius,
    out float nearDistance, out float farDistance) {
    float b = dot(origin, direction);
    float c = dot(origin, origin) - radius * radius;
    float discriminant = b * b - c;
    if (discriminant < 0.0) {
        nearDistance = 0.0;
        farDistance = 0.0;
        return false;
    }
    float root = sqrt(max(discriminant, 0.0));
    nearDistance = -b - root;
    farDistance = -b + root;
    return farDistance >= 0.0;
}

float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

float valueNoise(vec3 p) {
    vec3 cell = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(cell);
    float n100 = hash31(cell + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(cell + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(cell + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(cell + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(cell + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(cell + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(cell + vec3(1.0, 1.0, 1.0));
    return mix(
        mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
        mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
        f.z);
}

float cloudFbm(vec3 p) {
    float result = 0.0;
    float amplitude = 0.5;
    for (int octave = 0; octave < 3; octave++) {
        result += valueNoise(p) * amplitude;
        p = p * 2.03 + vec3(17.1, 9.2, 13.7);
        amplitude *= 0.5;
    }
    return result / 0.875;
}

float cloudDensityAt(vec3 position, float planetRadius) {
    float altitude = length(position) - planetRadius;
    float bottom = uCloudBottomHeight;
    float top = uCloudTopHeight;
    float vertical = smoothstep(bottom, bottom + 0.25, altitude) *
        (1.0 - smoothstep(top - 0.35, top, altitude));
    if (vertical <= 0.001) return 0.0;

    float cosine = cos(uCloudRotation);
    float sine = sin(uCloudRotation);
    vec3 localPosition = vec3(
        cosine * position.x - sine * position.z,
        position.y,
        sine * position.x + cosine * position.z);
    float broad = cloudFbm(localPosition * 0.012);
    float detail = cloudFbm(localPosition * 0.036 + vec3(4.7, 2.1, 8.3));
    float shape = broad + (detail - 0.5) * 0.22;
    float threshold = 1.0 - uCloudCoverage;
    float coverage = smoothstep(threshold, min(threshold + 0.2, 1.2), shape);
    return coverage * vertical * uCloudDensity;
}

void realisticClouds(vec3 ray, float sceneDistance, inout vec3 color) {
    float planetRadius = uPlanetRadius.x;
    float outerNear;
    float outerFar;
    if (!raySphere(uCameraPosition, ray, planetRadius + uCloudTopHeight,
        outerNear, outerFar)) return;

    float innerNear;
    float innerFar;
    bool hitsInner = raySphere(
        uCameraPosition, ray, planetRadius + uCloudBottomHeight,
        innerNear, innerFar);
    float startDistance = max(outerNear, 0.0);
    float endDistance = min(outerFar, sceneDistance);

    float groundNear;
    float groundFar;
    if (raySphere(uCameraPosition, ray, planetRadius, groundNear, groundFar) &&
        groundNear > 0.0) {
        endDistance = min(endDistance, groundNear);
    }
    if (hitsInner && innerNear > startDistance) {
        endDistance = min(endDistance, innerNear);
    }
    if (endDistance <= startDistance) return;

    float cameraHeight = max(length(uCameraPosition) - planetRadius, 0.0);
    float nearFade = 1.0 - smoothstep(
        uCloudNearFadeStart, uCloudNearFadeEnd, cameraHeight);
    float stepLength = (endDistance - startDistance) / max(uCloudSteps, 1.0);
    float opticalDepth = 0.0;
    float lightingTotal = 0.0;
    float densityTotal = 0.0;
    for (int step = 0; step < 16; step++) {
        if (float(step) >= uCloudSteps) break;
        float distanceAlongRay = startDistance + (float(step) + 0.5) * stepLength;
        vec3 samplePosition = uCameraPosition + ray * distanceAlongRay;
        float density = cloudDensityAt(samplePosition, planetRadius);
        if (density <= 0.001) continue;
        float sunFacing = max(dot(normalize(samplePosition), uSunDirection), 0.0);
        float light = 0.3 + 0.7 * sunFacing;
        opticalDepth += density * stepLength * 0.42;
        lightingTotal += light * density;
        densityTotal += density;
    }
    float alpha = (1.0 - exp(-opticalDepth * uCloudOpacity)) * nearFade;
    if (alpha <= 0.001 || densityTotal <= 0.001) return;
    float lighting = lightingTotal / densityTotal;
    vec3 cloudColor = mix(
        vec3(0.22, 0.29, 0.4), vec3(0.92, 0.95, 1.0), lighting);
    color = mix(color, cloudColor, alpha);
}

void realisticAtmosphere(vec3 ray, float sceneDistance, inout vec3 color) {
    float planetRadius = uPlanetRadius.x;
    float atmosphereHeight = uRealisticAtmosphereHeight;
    if (length(uCameraPosition) <= planetRadius) return;

    float atmosphereNear;
    float atmosphereFar;
    if (!raySphere(uCameraPosition, ray, planetRadius + atmosphereHeight,
        atmosphereNear, atmosphereFar)) return;
    float startDistance = max(atmosphereNear, 0.0);
    float endDistance = min(atmosphereFar, sceneDistance);
    float groundNear;
    float groundFar;
    if (raySphere(uCameraPosition, ray, planetRadius, groundNear, groundFar) &&
        groundNear > 0.0) {
        endDistance = min(endDistance, groundNear);
    }
    if (endDistance <= startDistance) return;

    float stepLength = (endDistance - startDistance) / max(uAtmosphereSteps, 1.0);
    float scaleRayleigh = max(atmosphereHeight * 0.25, 0.05);
    float scaleMie = max(atmosphereHeight * 0.08, 0.03);
    float opticalR = 0.0;
    float opticalM = 0.0;
    vec3 scattered = vec3(0.0);
    float cosineAngle = clamp(dot(ray, uSunDirection), -1.0, 1.0);
    float phaseRayleigh = 3.0 / (16.0 * 3.14159265) *
        (1.0 + cosineAngle * cosineAngle);
    float g = uMieAnisotropy;
    float phaseMie = (1.0 - g * g) /
        (4.0 * 3.14159265 * pow(max(1.0 + g * g - 2.0 * g * cosineAngle, 0.001), 1.5));
    vec3 betaRayleigh = vec3(0.003, 0.008, 0.021) * uRayleighStrength;
    vec3 betaMie = vec3(0.006, 0.006, 0.006) * uMieStrength;

    for (int step = 0; step < 16; step++) {
        if (float(step) >= uAtmosphereSteps) break;
        float distanceAlongRay = startDistance + (float(step) + 0.5) * stepLength;
        vec3 samplePosition = uCameraPosition + ray * distanceAlongRay;
        float altitude = max(length(samplePosition) - planetRadius, 0.0);
        float densityR = exp(-altitude / scaleRayleigh);
        float densityM = exp(-altitude / scaleMie);
        vec3 normal = normalize(samplePosition);
        float sunElevation = dot(normal, uSunDirection);
        float sunVisibility = smoothstep(-0.28, 0.08, sunElevation);
        float lightPath = 1.0 / max(sunElevation + 0.25, 0.18);
        float sunTransmittance = exp(-
            (densityR * scaleRayleigh * 0.012 +
            densityM * scaleMie * 0.028) * lightPath);
        vec3 source = (betaRayleigh * densityR * phaseRayleigh +
            betaMie * densityM * phaseMie) * sunVisibility * sunTransmittance;
        vec3 viewTransmittance = exp(-(
            betaRayleigh * opticalR + betaMie * opticalM));
        scattered += viewTransmittance * source * stepLength;
        opticalR += densityR * stepLength * 0.012;
        opticalM += densityM * stepLength * 0.028;
    }

    vec3 transmittance = exp(-(
        betaRayleigh * opticalR + betaMie * opticalM));
    float impact = length(uCameraPosition - ray * dot(uCameraPosition, ray));
    float limbDistance = (impact - planetRadius) / max(atmosphereHeight, 0.001);
    float rim = smoothstep(-0.08, 0.12, limbDistance) *
        (1.0 - smoothstep(0.62, 1.0, limbDistance));
    vec3 rimPoint = uCameraPosition - ray * dot(uCameraPosition, ray);
    vec3 rimNormal = length(rimPoint) > 0.0001
        ? normalize(rimPoint)
        : normalize(uCameraPosition);
    float rimLight = 0.2 + 0.8 * max(dot(rimNormal, uSunDirection), 0.0);
    scattered += vec3(0.08, 0.32, 0.82) * rim * rimLight * uRimIntensity * 0.08;
    color = color * transmittance + scattered * uRealisticExposure;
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

    if (uRealisticPlanetEnabled > 0.5) {
        vec3 color = scene.rgb;
        if (uCloudsEnabled > 0.5) {
            realisticClouds(worldRay, sceneDistance, color);
        }
        if (uRealisticAtmosphereEnabled > 0.5) {
            if (uScatteringMode > 0.5) {
                realisticAtmosphere(worldRay, sceneDistance, color);
            } else {
                vec4 manifestAir = atmosphere(worldRay, sceneDistance);
                color = mix(color, manifestAir.rgb, sat(manifestAir.a));
            }
        }
        gl_FragColor = vec4(color, scene.a);
        return;
    }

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
    private realisticOptions: RealisticPlanetOptions;
    private cloudRotation = 0;
    private lastFrameTime: number | null = null;

    constructor(options: {
        worldRadius: number;
        planetCenter: Vector3;
        localPosition: Vector3;
        manifest: AtmosphereManifest;
        realisticPlanet: RealisticPlanetOptions;
    }) {
        super();
        this.needsSwap = true;
        this.planetCenter = options.planetCenter.clone();
        this.worldRadius = options.worldRadius;
        this.realisticOptions = options.realisticPlanet;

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
                uRealisticPlanetEnabled: {
                    value: this.realisticOptions.enabled ? 1 : 0,
                },
                uRealisticAtmosphereEnabled: {
                    value: this.realisticOptions.atmosphere.enabled ? 1 : 0,
                },
                uScatteringMode: {
                    value: this.realisticOptions.atmosphere.mode === "scattering" ? 1 : 0,
                },
                uRealisticAtmosphereHeight: {
                    value: this.realisticOptions.atmosphere.height,
                },
                uRayleighStrength: {
                    value: this.realisticOptions.atmosphere.rayleighStrength,
                },
                uMieStrength: {
                    value: this.realisticOptions.atmosphere.mieStrength,
                },
                uMieAnisotropy: {
                    value: this.realisticOptions.atmosphere.mieAnisotropy,
                },
                uRimIntensity: {
                    value: this.realisticOptions.atmosphere.rimIntensity,
                },
                uRealisticExposure: {
                    value: this.realisticOptions.atmosphere.exposure,
                },
                uCloudsEnabled: {
                    value: this.realisticOptions.enabled && this.realisticOptions.clouds.enabled ? 1 : 0,
                },
                uCloudBottomHeight: {
                    value: this.realisticOptions.clouds.bottomHeight,
                },
                uCloudTopHeight: {
                    value: this.realisticOptions.clouds.topHeight,
                },
                uCloudDensity: { value: this.realisticOptions.clouds.density },
                uCloudCoverage: { value: this.realisticOptions.clouds.coverage },
                uCloudOpacity: { value: this.realisticOptions.clouds.opacity },
                uCloudRotation: { value: 0 },
                uCloudNearFadeStart: {
                    value: this.realisticOptions.clouds.nearFadeStart,
                },
                uCloudNearFadeEnd: {
                    value: this.realisticOptions.clouds.nearFadeEnd,
                },
                uAtmosphereSteps: {
                    value: this.realisticOptions.quality.atmosphereSteps,
                },
                uCloudSteps: { value: this.realisticOptions.quality.cloudSteps },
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

    setRealisticPlanetOptions(options: RealisticPlanetOptionsInput): void {
        this.realisticOptions = resolveRealisticPlanetOptions(options);
        const uniforms = this.material.uniforms;
        uniforms.uRealisticPlanetEnabled.value = this.realisticOptions.enabled ? 1 : 0;
        uniforms.uRealisticAtmosphereEnabled.value =
            this.realisticOptions.atmosphere.enabled ? 1 : 0;
        uniforms.uScatteringMode.value =
            this.realisticOptions.atmosphere.mode === "scattering" ? 1 : 0;
        uniforms.uRealisticAtmosphereHeight.value = this.realisticOptions.atmosphere.height;
        uniforms.uRayleighStrength.value = this.realisticOptions.atmosphere.rayleighStrength;
        uniforms.uMieStrength.value = this.realisticOptions.atmosphere.mieStrength;
        uniforms.uMieAnisotropy.value = this.realisticOptions.atmosphere.mieAnisotropy;
        uniforms.uRimIntensity.value = this.realisticOptions.atmosphere.rimIntensity;
        uniforms.uRealisticExposure.value = this.realisticOptions.atmosphere.exposure;
        uniforms.uCloudsEnabled.value =
            this.realisticOptions.enabled && this.realisticOptions.clouds.enabled ? 1 : 0;
        uniforms.uCloudBottomHeight.value = this.realisticOptions.clouds.bottomHeight;
        uniforms.uCloudTopHeight.value = this.realisticOptions.clouds.topHeight;
        uniforms.uCloudDensity.value = this.realisticOptions.clouds.density;
        uniforms.uCloudCoverage.value = this.realisticOptions.clouds.coverage;
        uniforms.uCloudOpacity.value = this.realisticOptions.clouds.opacity;
        uniforms.uCloudNearFadeStart.value = this.realisticOptions.clouds.nearFadeStart;
        uniforms.uCloudNearFadeEnd.value = this.realisticOptions.clouds.nearFadeEnd;
        uniforms.uAtmosphereSteps.value = this.realisticOptions.quality.atmosphereSteps;
        uniforms.uCloudSteps.value = this.realisticOptions.quality.cloudSteps;
    }

    override render(
        renderer: WebGLRenderer,
        writeBuffer: WebGLRenderTarget,
        readBuffer: WebGLRenderTarget
    ): void {
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        if (this.lastFrameTime !== null) {
            const deltaSeconds = Math.min(Math.max((now - this.lastFrameTime) / 1000, 0), 0.1);
            this.cloudRotation = (this.cloudRotation +
                this.realisticOptions.clouds.rotationSpeed * deltaSeconds) % (Math.PI * 2);
            this.material.uniforms.uCloudRotation.value = this.cloudRotation;
        }
        this.lastFrameTime = now;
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
    const realisticPlanet = resolveRealisticPlanetOptions(
        options.realisticPlanet ?? DEFAULT_REALISTIC_PLANET_OPTIONS
    );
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
        // 与原版管线一致开启 stencil。注意深度纹理必须是 DEPTH24_STENCIL8：
        // three r160 的 MSAA resolve 用 blitFramebuffer 同时拷贝颜色/深度/模板，
        // 多采样附件是 DEPTH24_STENCIL8；若深度纹理仍用 DepthFormat
        // （DEPTH_COMPONENT24），draw framebuffer 的模板附件与前者的格式不匹配，
        // 整次 blit 会被 GL 拒绝，颜色纹理保持清屏值——画面表现就是“星球消失”。
        stencilBuffer: true,
        samples: pickSamples(renderer, initialWidth, initialHeight),
    });
    renderTarget.depthTexture = new DepthTexture(
        initialWidth,
        initialHeight,
        UnsignedInt248Type
    );
    renderTarget.depthTexture.format = DepthStencilFormat;

    const composer = new EffectComposer(renderer, renderTarget);
    // EffectComposer 的 ping-pong target 必须拥有独立 depthTexture。
    // clone() 已经连带复制了一份深度纹理，这里先释放再换成自己的，避免留下一个
    // 永远不会被上传/使用的孤儿对象。
    composer.renderTarget2.depthTexture?.dispose();
    const pingPongDepth = new DepthTexture(
        initialWidth,
        initialHeight,
        UnsignedInt248Type
    );
    pingPongDepth.format = DepthStencilFormat;
    composer.renderTarget2.depthTexture = pingPongDepth;
    composer.setPixelRatio(1);
    composer.setSize(initialWidth, initialHeight);

    const renderPass = new RenderPass(new Scene(), new OrthographicCamera());
    const atmospherePass = new AtmospherePass({
        worldRadius,
        planetCenter: options.planetCenter ?? new Vector3(),
        localPosition: options.localPosition ?? new Vector3(0, 0, 1),
        manifest: options.atmosphereManifest,
        realisticPlanet,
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
            atmospherePass.setCamera(camera);
            composer.render();
        },
        setAtmosphereEnabled(enabled) {
            atmospherePass.setAtmosphereEnabled(enabled);
        },
        setSunDirection(direction) {
            atmospherePass.setSunDirection(direction);
        },
        setRealisticPlanetOptions(value) {
            atmospherePass.setRealisticPlanetOptions(value);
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
