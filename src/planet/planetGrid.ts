/**
 * 星球经纬网格（单网格 + 片元画线）。
 *
 * 设计目标（对齐附件产物的 build grid 着色器）：
 * - **Draw Call**：不管星球多大、缩放多近，只有 1 个 Mesh / 1 次绘制；
 * - **LOD**：没有几何切换，线宽由屏幕空间导数 `dFdx/dFdy` 决定，
 *   并叠加三档频率（1× / 0.5× / 5×）与 footprint 距离淡出，
 *   远景自动变细、变淡，不会像线段几何那样出现摩尔纹；
 * - **太阳**：按固定太阳方向给线条做昼夜明暗（`0.6 + 0.4·dot`）；
 * - 纬度带经线数量来自游戏坐标系的 `planetBands()`，与蓝图网格严格一致。
 *
 * 颜色：`uGridColor` 使用 three `Color`（已转线性），最终由
 * `planetRenderPass` 编码回 sRGB，与内置材质观感一致。
 */

import {
    Color,
    FrontSide,
    Mesh,
    ShaderMaterial,
    SphereGeometry,
    Vector3,
    Vector4,
} from "three";
import { GRID_PER_SEGMENT } from "./planetConstants";
import { planetBands, planetRowLimit } from "./planet";

/** 最多支持的纬度带数（与着色器数组长度一致） */
const MAX_GRID_BANDS = 16;

/** 网格线最大不透明度；1 = 实色，0.8 让线条在浅色地表上不刺眼 */
const GRID_ALPHA = 0.8;

/**
 * 网格球面相对星球表面的抬升（世界单位）。
 *
 * 必须**小于地面物体的厚度**（传送带带面厚 0.05）：网格是透明队列、依赖深度测试
 * 被带面/建筑遮挡；抬升过大（旧值 `radius * 1.0005 ≈ 0.1`）会让线条从物理上
 * 跑到传送带上方，看起来像“经纬线压在带面上”。
 * 与星球自身的 z-fight 交给 `sphereMaterial` 的 polygonOffset 解决，
 * 不再靠拉大这里的抬升量。
 */
export const GRID_SURFACE_LIFT = 0.01;

export interface PlanetGridLut {
    /** 南北极之间的纬向格数（`planetRowLimit × 2`） */
    readonly latitudeGridSpan: number;
    /** 各纬度带的绝对纬向格上界，升序 */
    readonly bandEnds: Float32Array;
    /** 各纬度带的整圈经线格数（`segment × 5`） */
    readonly longitudeGridCounts: Float32Array;
    /** 有效带数量 */
    readonly bandCount: number;
}

/**
 * 从 `planetBands()` 生成着色器 LUT。
 *
 * `planetBands()` 会同时给出南北半球两条对称带；按“绝对纬向格上界”去重，
 * 只保留一份。超出 16 条的极小概率情况直接截断（当前 12 条）。
 */
export function createPlanetGridLut(segment: number): PlanetGridLut {
    const span = planetRowLimit(segment) * 2;
    const byEnd = new Map<number, number>();
    for (const band of planetBands(segment)) {
        const end = Math.max(Math.abs(band.rowLo), Math.abs(band.rowHi));
        byEnd.set(end, band.segment * GRID_PER_SEGMENT);
    }
    const entries = Array.from(byEnd.entries()).sort((a, b) => a[0] - b[0]);

    const bandEnds = new Float32Array(MAX_GRID_BANDS);
    const longitudeGridCounts = new Float32Array(MAX_GRID_BANDS);
    if (entries.length === 0) {
        // 防御：极端参数下至少保留一圈经线，避免着色器除零/全黑
        bandEnds.fill(span / 2);
        longitudeGridCounts.fill(segment * GRID_PER_SEGMENT);
        return {
            latitudeGridSpan: span,
            bandEnds,
            longitudeGridCounts,
            bandCount: 1,
        };
    }

    const last = entries[entries.length - 1];
    for (let i = 0; i < MAX_GRID_BANDS; i += 1) {
        const entry = entries[i] ?? last;
        bandEnds[i] = entry[0];
        longitudeGridCounts[i] = entry[1];
    }
    return {
        latitudeGridSpan: span,
        bandEnds,
        longitudeGridCounts,
        bandCount: Math.min(entries.length, MAX_GRID_BANDS),
    };
}

const vertexShader = /* glsl */ `
varying vec3 vPlanetDirection;
varying vec3 vWorldPosition;

void main() {
    vPlanetDirection = normalize(position);
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const fragmentShader = /* glsl */ `
#define MAX_GRID_BANDS 16
#define PI 3.1415926535897932384626433832795
#define TAU 6.283185307179586476925286766559

uniform float uLatitudeGridSpan;
uniform int uBandCount;
uniform float uBandEnds[MAX_GRID_BANDS];
uniform float uLongitudeGridCounts[MAX_GRID_BANDS];
uniform vec4 uGridColor;
uniform float uMultiplier;
uniform vec3 uSunDirection;

varying vec3 vPlanetDirection;
varying vec3 vWorldPosition;

float longitudeGridCount(float absLatitudeGrid) {
    float result = uLongitudeGridCounts[0];
    for (int index = 0; index < MAX_GRID_BANDS; index += 1) {
        if (index < uBandCount) {
            result = uLongitudeGridCounts[index];
            if (absLatitudeGrid < uBandEnds[index]) break;
        }
    }
    return result;
}

float gridLine(vec2 coordinate, vec2 width, vec2 ramp) {
    vec2 cell = fract(coordinate);
    vec2 line = clamp((width - cell) / ramp, 0.0, 1.0)
        + clamp((cell - 1.0 + width) / ramp, 0.0, 1.0);
    return pow(max(line.x, line.y), 5.0);
}

// GLSL ES 1.00 没有 trunc；用 floor/ceil 组合保持“向零取整”的语义
float truncPortable(float value) {
    return value < 0.0 ? ceil(value) : floor(value);
}

void main() {
    vec3 direction = normalize(vPlanetDirection);
    float latitude = asin(clamp(direction.y, -1.0, 1.0));
    float longitude = atan(direction.x, -direction.z);

    float latitudeGrid = latitude * uLatitudeGridSpan / PI;
    float longitudeSegments = longitudeGridCount(abs(latitudeGrid)) / 5.0;
    vec2 coordinate = vec2(
        (longitude / TAU + 0.5) * longitudeSegments,
        latitudeGrid / 5.0
    );

    // 纬度带宽度补偿：bandCosine 近似 cos(latitude)，让经线在极区不被压粗
    float segment = uLatitudeGridSpan * 0.4;
    float bandCosine = cos(truncPortable(latitudeGrid / 5.0) * TAU / segment);

    // 角度空间的屏幕导数 → 屏幕恒定线宽（替代几何 LOD）
    vec2 angle = vec2(abs(longitude), latitude);
    vec2 derivative = max(
        max(abs(dFdx(angle)), abs(dFdy(angle))) * vec2(bandCosine, 1.0),
        vec2(0.00008)
    );
    vec2 width = derivative * segment;

    // 三档频率：5 格主网格 / 10 格区域线 / 1 格细网格。
    // 每档独立按 footprint 淡出：远景只保留主网格，细网格先消失，避免摩尔纹。
    float footprint = max(derivative.x, derivative.y) + 0.00001;
    float fadeFine = clamp(0.001 / footprint - 0.3, 0.0, 1.0) * 1.2;
    float fadeMid = clamp(0.0018 / footprint - 0.2, 0.0, 1.0) * 1.2;
    float fadeCoarse = clamp(0.004 / footprint - 0.1, 0.0, 1.0) * 1.2;

    float lines = gridLine(coordinate, width * 0.4, width * 0.4) * 0.5 * fadeCoarse
        + gridLine(coordinate * 0.5, width * 0.22, width * 0.2) * fadeMid
        + gridLine(coordinate * 5.0, width * 2.0, width * 2.0) * 0.2 * fadeFine;

    // 世界坐标轴附近的三条大圆
    vec3 axes = clamp((0.15 - abs(vWorldPosition)) * 20.0, 0.0, 1.0);
    lines = min(lines * clamp(bandCosine * 10.0, 0.0, 1.0)
        + axes.x + axes.y + axes.z, 1.0);

    // 近景增亮（也是屏幕空间解析 LOD）
    float multiplier = (1.0 + max(0.0001 / footprint - 0.7, 0.0)) * uMultiplier;

    // 固定太阳：夜面网格自动变暗（0.2 ~ 1.0）
    float light = clamp(dot(direction, uSunDirection) * 10.0, -1.0, 1.0) * 0.4 + 0.6;

    float alpha = uGridColor.a * multiplier * lines * light;
    if (alpha < 0.001) discard;
    gl_FragColor = vec4(uGridColor.rgb * multiplier, alpha);
}
`;

export interface PlanetGrid {
    readonly mesh: Mesh<SphereGeometry, ShaderMaterial>;
    /** 主题色 / 放置模式色（sRGB 十六进制），内部转线性 */
    setColor(hex: number): void;
    /** 固定太阳方向（世界空间，单位向量） */
    setSunDirection(direction: Vector3): void;
    dispose(): void;
}

/**
 * 创建单网格经纬网格。
 *
 * 几何与星球球体使用同一细分（`segment × segment/2`），只外扩
 * {@link GRID_SURFACE_LIFT}：既避免与球体共面，又保证让位给地面上的
 * 传送带/建筑（由深度测试自然遮挡）。
 */
export function createPlanetGrid(radius: number, segment: number): PlanetGrid {
    const lut = createPlanetGridLut(segment);
    const baseColor = new Color(0xf0f0f0);
    const material = new ShaderMaterial({
        uniforms: {
            uLatitudeGridSpan: { value: lut.latitudeGridSpan },
            uBandCount: { value: lut.bandCount },
            uBandEnds: { value: lut.bandEnds },
            uLongitudeGridCounts: { value: lut.longitudeGridCounts },
            uGridColor: {
                value: new Vector4(
                    baseColor.r,
                    baseColor.g,
                    baseColor.b,
                    GRID_ALPHA
                ),
            },
            uMultiplier: { value: 1 },
            uSunDirection: { value: new Vector3(0, 0, 1) },
        },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: FrontSide,
        toneMapped: false,
        // WebGL1 需要 derivatives 扩展；WebGL2 为核心功能，three 会自动忽略
        extensions: { derivatives: true },
    });

    const geometry = new SphereGeometry(
        radius + GRID_SURFACE_LIFT,
        segment,
        segment / 2
    );
    const mesh = new Mesh(geometry, material);
    mesh.name = "DSP planet build grid";
    // 透明队列里先画网格，再画图标/角标（renderOrder 0），避免线条压住标签
    mesh.renderOrder = -1;
    mesh.userData.ignorePick = true;

    return {
        mesh,
        setColor(hex: number) {
            const color = new Color(hex);
            const value = material.uniforms.uGridColor.value as Vector4;
            value.set(color.r, color.g, color.b, value.w);
        },
        setSunDirection(direction: Vector3) {
            const value = material.uniforms.uSunDirection.value as Vector3;
            if (direction.lengthSq() < 1e-8) value.set(0, 0, 1);
            else value.copy(direction).normalize();
        },
        dispose() {
            geometry.dispose();
            material.dispose();
        },
    };
}
