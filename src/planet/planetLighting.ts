/**
 * 固定太阳（平行光）与阴影参数。
 *
 * 为什么单独成文件：编辑器（`components/BlueprintEditor.vue`）与库
 * （`lib/core/RenderCore.ts`）各自创建 renderer 与星球场景，太阳强度、方向基向量
 * 和 shadow map 参数必须**完全一致**，否则两边的观感会漂移。这里只放纯数学与
 * three 对象配置，不依赖 Vue，也不读取蓝图数据，便于单测。
 *
 * 方向约定：太阳固定在**蓝图所在球面区域**的局部基（radial / north / tangent）上，
 * 相机绕行时不再跟随相机，因此建筑与地面的受光面、阴影方向都保持稳定。
 * 没有建筑（空蓝图 / 尚未载入）时回退到 +Z 表面，保证首帧也有确定方向。
 *
 * 与附件产物的对应关系：`DirectionalLight(0xffffff, π)`，位置 =
 * `pivot + 2.6R·radial + 1.8R·north + 1.4R·tangent`，target = pivot
 * （见移植指南 §2.1 第 6 步）。本文件只负责“太阳方向 + π 强度 + shadow 参数”，
 * 建筑是否投影/接收由后续阶段在模型层开启。
 */

import { DirectionalLight, Matrix4, PCFShadowMap, Vector3 } from "three";
import type { ShadowMapType } from "three";

/** 太阳强度：three 的光源 uniform 按 π 缩放，π 对应“单位白色直射光” */
export const SUN_INTENSITY = Math.PI;

/**
 * 光源位置 − target = 世界空间太阳方向（指向太阳）。
 *
 * 原版把同一个向量同时交给平行光和大气 Pass（`M = b.position - x.position`，
 * 见 index.js:24546），因此大气的昼/夜、日出散射必须用**这个**方向，
 * 而不是蓝图中心的地表法线：后者少了 2.6R/1.8R/1.4R 的基向量偏移，
 * 会让大气受光面和星球的受光面错开。
 */
export function sunDirectionOf(light: DirectionalLight): Vector3 {
    return light.position.clone().sub(light.target.position).normalize();
}

/** 太阳相对蓝图中心的球面基偏移（以星球半径为单位），决定仰角与方位 */
export const SUN_RADIAL_DISTANCE = 2.6;
export const SUN_NORTH_DISTANCE = 1.8;
export const SUN_TANGENT_DISTANCE = 1.4;

/** shadow map 分辨率；建筑多为 1~20 世界单位，2048² 是精度与显存的折中 */
export const SUN_SHADOW_MAP_SIZE = 2048;
/** 深度偏移（归一化深度单位）与沿法线的偏移（世界单位），用于压制 acne */
export const SUN_SHADOW_BIAS = -2e-5;
export const SUN_SHADOW_NORMAL_BIAS = 0.025;
/** 阴影相机近平面；远平面按星球直径量级给足，避免远侧建筑被裁掉 */
export const SUN_SHADOW_NEAR = 0.1;
export const SUN_SHADOW_FAR_FACTOR = 8;

/**
 * 太阳的局部球面框架。
 *
 * - `pivot`：蓝图中心在球面上的落点，也是平行光的 target；
 * - `radial`：该点法线（“上”）；
 * - `north`：径向在 y 轴上的切向投影；
 * - `tangent`：`north × radial`（面向 +radial 时的“东”）。
 */
export interface SunFrame {
    readonly pivot: Vector3;
    readonly radial: Vector3;
    readonly north: Vector3;
    readonly tangent: Vector3;
}

/**
 * 一个建筑在选择盒层面上的包围球，用于拟合阴影正交相机的覆盖范围。
 *
 * 用包围球而不是逐轴 AABB：太阳方向固定后不必跟着光轴做投影变换，
 * 取外接球 + 余量即可稳定覆盖整份蓝图（且不会随蓝图旋转产生抖动）。
 */
export interface ShadowBoundsPoint {
    readonly center: Vector3;
    readonly radius: number;
}

/**
 * 从 `buildBVH` 的选择盒提取阴影范围数据。
 *
 * 跳过落在球心的退化盒（未知模型的占位矩阵缩放只有 1e-6）：它们既不该
 * 影响太阳方向，也不该把阴影范围撑到整颗星球。
 */
export function shadowBoundsFromSelectBoxes(
    boxes: Iterable<Matrix4>,
    planetRadius: number
): ShadowBoundsPoint[] {
    const minRadius = planetRadius * 0.5;
    const result: ShadowBoundsPoint[] = [];
    for (const box of boxes) {
        const center = new Vector3().setFromMatrixPosition(box);
        if (center.lengthSq() < minRadius * minRadius) continue;
        const scale = box.getMaxScaleOnAxis();
        if (!(scale > 1e-3)) continue;
        // 单位盒外接球半径 = √3/2 × 最大缩放
        result.push({ center, radius: (Math.sqrt(3) / 2) * scale });
    }
    return result;
}

/**
 * 按蓝图包围球拟合阴影正交相机的半宽。
 *
 * 与附件产物一致：`fitRadius = max(8, 最远距离 + 8)`、`extent = max(20, 1.2 × fitRadius)`。
 * 最小值 20 保证小型蓝图也有足够的贴图利用率；空蓝图回退
 * {@link defaultShadowExtent}，避免生成零尺寸的正交相机。
 */
export function fitShadowExtent(
    points: readonly ShadowBoundsPoint[],
    pivot: Vector3,
    planetRadius: number
): number {
    let reach = 0;
    for (const point of points) {
        const distance = point.center.distanceTo(pivot) + point.radius;
        if (Number.isFinite(distance) && distance > reach) reach = distance;
    }
    if (reach <= 0) return defaultShadowExtent(planetRadius);
    const fitRadius = Math.max(8, reach + 8);
    return Math.max(20, 1.2 * fitRadius);
}

/** 阴影正交相机的默认半宽（没有蓝图包围信息时使用） */
export function defaultShadowExtent(planetRadius: number): number {
    return Math.max(20, 1.2 * planetRadius);
}

/**
 * 由球面方向构造太阳框架。
 *
 * 极区（方向接近 ±y）时 `north` 的常规投影会退化，按附件产物同样的方式
 * 回退到 ±Z，保证切向基仍然正交、不会出现 NaN。
 */
export function createSunFrame(
    direction: Vector3,
    planetRadius: number
): SunFrame {
    const radial = direction.clone();
    if (radial.lengthSq() < 1e-8) radial.set(0, 0, 1);
    radial.normalize();

    const north = new Vector3(0, 1, 0).addScaledVector(radial, -radial.y);
    if (north.lengthSq() < 1e-8) {
        north.set(0, 0, radial.y >= 0 ? 1 : -1).addScaledVector(
            radial,
            -radial.z
        );
    }
    north.normalize();

    const tangent = new Vector3().crossVectors(north, radial);
    if (tangent.lengthSq() < 1e-8) tangent.set(1, 0, 0);
    tangent.normalize();

    return {
        pivot: radial.clone().multiplyScalar(planetRadius),
        radial,
        north,
        tangent,
    };
}

/** 空蓝图 / 首帧的默认太阳：默认视角（+Z）正对的球面区域 */
export function defaultSunFrame(planetRadius: number): SunFrame {
    return createSunFrame(new Vector3(0, 0, 1), planetRadius);
}

/**
 * 由建筑实例矩阵求“蓝图中心方向”。
 *
 * 取每栋建筑平移量的单位向量之和：跨 ±180° 经度接缝时不会像笛卡尔平均那样
 * 把中心拉向球心（与 `@/planet/focus` 的取景中心同一思路）。落在球心的退化矩阵
 * （未知模型的占位）会被跳过。
 *
 * 返回 `null` 表示没有可用建筑，调用方应回退 {@link defaultSunFrame}。
 */
export function meanSurfaceDirectionFromMatrices(
    matrices: Iterable<Matrix4>
): Vector3 | null {
    const sum = new Vector3();
    let count = 0;
    for (const matrix of matrices) {
        const elements = matrix.elements;
        const x = elements[12];
        const y = elements[13];
        const z = elements[14];
        const length = Math.hypot(x, y, z);
        if (length < 1e-6) continue;
        sum.x += x / length;
        sum.y += y / length;
        sum.z += z / length;
        count += 1;
    }
    if (count === 0 || sum.lengthSq() < 1e-12) return null;
    return sum.normalize();
}

/** 阴影相机参数：分辨率、偏移、正交范围。重复调用是幂等的 */
export function configureSunShadow(
    light: DirectionalLight,
    planetRadius: number,
    extent = defaultShadowExtent(planetRadius)
): void {
    const shadow = light.shadow;
    shadow.mapSize.set(SUN_SHADOW_MAP_SIZE, SUN_SHADOW_MAP_SIZE);
    shadow.bias = SUN_SHADOW_BIAS;
    shadow.normalBias = SUN_SHADOW_NORMAL_BIAS;

    const camera = shadow.camera;
    camera.left = -extent;
    camera.right = extent;
    camera.top = extent;
    camera.bottom = -extent;
    camera.near = SUN_SHADOW_NEAR;
    camera.far = SUN_SHADOW_FAR_FACTOR * planetRadius;
    camera.updateProjectionMatrix();
}

/**
 * 把太阳摆到指定框架上。
 *
 * 位置与 target 都在世界坐标（星球球心为原点）。`updateMatrices` 会刷新
 * `shadow.matrix` 与 `shadow.getFrustum()`，供后续阶段的“阴影视锥内建筑仍需渲染”
 * 判定直接使用。
 */
export function applySunFrame(
    light: DirectionalLight,
    frame: SunFrame,
    planetRadius: number,
    extent = defaultShadowExtent(planetRadius)
): void {
    light.position
        .copy(frame.pivot)
        .addScaledVector(frame.radial, SUN_RADIAL_DISTANCE * planetRadius)
        .addScaledVector(frame.north, SUN_NORTH_DISTANCE * planetRadius)
        .addScaledVector(frame.tangent, SUN_TANGENT_DISTANCE * planetRadius);
    light.target.position.copy(frame.pivot);
    configureSunShadow(light, planetRadius, extent);

    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    light.shadow.updateMatrices(light);
}

/** 渲染器上与本方案相关的最小阴影配置；单测 stub 可以不带这个字段 */
export interface RendererShadowMap {
    enabled: boolean;
    type: ShadowMapType;
    /** 阴影贴图是否每帧重画；场景静态时应关闭 */
    autoUpdate?: boolean;
    /** 下一帧是否需要重画一次（three 在 shadow pass 后自动复位） */
    needsUpdate?: boolean;
}

export interface ShadowCapableRenderer {
    shadowMap?: RendererShadowMap;
}

/**
 * 开启 renderer 的阴影贴图并切换为**按需更新**。
 *
 * 建筑、太阳方向与阴影范围都只在蓝图载入/编辑时变化，相机绕行不需要重画
 * 深度图。因此关闭 `autoUpdate`，由 {@link markShadowDirty} 在真正变化的帧
 * 请求一次重画；three 在每个 shadow pass 结束后会把 `needsUpdate` 复位。
 *
 * 只开 `shadowMap` 不会产生影子——还需要模型设置 `castShadow` / 星球设置
 * `receiveShadow`（阶段 C 已接入）。测试注入的 renderer stub 没有 `shadowMap`
 * 字段时直接跳过。
 */
export function configureRendererShadow(renderer: ShadowCapableRenderer): void {
    const shadowMap = renderer.shadowMap;
    if (shadowMap === undefined) return;
    shadowMap.enabled = true;
    shadowMap.type = PCFShadowMap;
    if (shadowMap.autoUpdate !== undefined) shadowMap.autoUpdate = false;
    // 首帧先渲染一次，保证 shadow map 有确定的初始内容
    if (shadowMap.needsUpdate !== undefined) shadowMap.needsUpdate = true;
}

/**
 * 请求下一帧重画一次 shadow map。
 *
 * 调用时机：建筑场景重建（增删/撤销/模型到达）、太阳方向或阴影范围变化。
 * 仅移动相机、切换网格 LOD、选中高亮都不需要调用。
 */
export function markShadowDirty(renderer: ShadowCapableRenderer): void {
    const shadowMap = renderer.shadowMap;
    if (shadowMap === undefined) return;
    shadowMap.needsUpdate = true;
}
