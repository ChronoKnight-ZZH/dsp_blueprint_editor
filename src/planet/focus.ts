import { Vector3 } from "three";

/**
 * 蓝图建筑群 → 镜头聚焦参数。
 *
 * 与 `PlanetMapControls.focusSpherePoint` 配套：这里只负责「对准哪里、离多远」，
 * 相机解算仍交给控件，避免两处各写一套俯仰 / 视距逻辑。
 *
 * 为什么用单位方向求平均而不是直接平均世界坐标：
 * 建筑散布在球面上，跨 `±180°` 经度接缝时笛卡尔平均会把中心拉向球心甚至对面；
 * 先归一化再求和，接缝两侧的向量自然相加，中心仍落在它们之间。
 */

/** 一个待聚焦的球面目标：建筑包围盒中心 + 其外扩半径 */
export interface BlueprintFocusPoint {
    /** 世界坐标（通常在球面附近，`|center| ≈ planetRadius`） */
    center: Vector3;
    /** 相对中心的视觉外扩半经（世界单位），用于估计取景范围；缺省 0 */
    extent?: number;
}

export interface BlueprintFocusOptions {
    planetRadius: number;
    /** 相机竖直 FOV（弧度） */
    fov: number;
    /** 视口宽高比（宽 / 高） */
    aspect: number;
    /**
     * 单点聚焦的默认眼距。蓝图很小时不继续拉近，保持与 `focusBuilding`
     * 的默认观感一致（`0.5R`）。
     */
    baseDistance?: number;
    minDistance?: number;
    maxDistance?: number;
}

export interface BlueprintFocus {
    /** 球面上的聚焦点（`|point| ≈ planetRadius`），可直接交给 `focusSpherePoint` */
    point: Vector3;
    /** 建议的相机到聚焦点距离（世界单位） */
    distance: number;
}

/**
 * 分布接近对跖时单位向量和会趋近 0，这时没有一个有意义的「中心」。
 *
 * 取 0.2：约等于分布超过半球后仍能稳定表达中心的下限；低于它宁可回退默认
 * 视角，也不要给用户一个贴边的伪中心。
 */
const MIN_RESULTANT = 0.2;

/** 取景安全边距：建筑包围盒/膜型边缘不要贴屏 */
const FIT_MARGIN = 1.25;

/**
 * 计算建筑群的聚焦点与取景距离；没有可定位的建筑（空蓝图 / 全是未知模型
 * 的球心占位盒）或分布过于分散时返回 `null`，由调用方回退默认视角。
 */
export function computeBlueprintFocus(
    points: readonly BlueprintFocusPoint[],
    options: BlueprintFocusOptions
): BlueprintFocus | null {
    const { planetRadius } = options;

    // 未知模型占位盒的平移为 0（落在球心），长度远小于半径，先剔除。
    // 0.5R 对正常建筑（|center| ≈ R）留足余量，也不会误伤低轨道物体。
    const minRadius = planetRadius * 0.5;
    const valid = points.filter(
        (p) => p.center.lengthSq() >= minRadius * minRadius
    );

    const sum = new Vector3();
    let meanRadius = 0;
    for (const p of valid) {
        const radius = p.center.length();
        // `divideScalar` 不需要额外分配单位向量
        sum.addScaledVector(p.center, 1 / radius);
        meanRadius += radius;
    }
    if (valid.length === 0) return null;

    const resultant = sum.length() / valid.length;
    if (resultant < MIN_RESULTANT) return null;

    meanRadius /= valid.length;
    const dir = sum.normalize();

    // 相对中心的角半径（含每个目标自身的外扩），用于估算需要拉多远
    let angular = 0;
    for (const p of valid) {
        // angleTo 内部会归一化，非单位向量也能直接用
        const angle = p.center.angleTo(dir);
        const extent = Math.max(0, p.extent ?? 0);
        angular = Math.max(angular, angle + extent / planetRadius);
    }

    // 取景：把角范围的弦长放进较窄的那一半 FOV。
    // 仰角在 focusSpherePoint 里固定为接近正俯视，所以按俯视近似即可。
    const halfV = Math.max(1e-3, options.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * Math.max(1e-6, options.aspect));
    const half = Math.min(halfV, halfH);
    // 超过 90° 的分布本来就无法在一屏内完整看到，按半球上限估距，
    // 至少保证中心在画面中间，边缘交给用户自己平移。
    const span = planetRadius * Math.sin(Math.min(angular, Math.PI / 2));

    const base = options.baseDistance ?? planetRadius * 0.5;
    const fit = (span / Math.tan(half)) * FIT_MARGIN;
    const min = options.minDistance ?? 0;
    const max = options.maxDistance ?? Infinity;

    return {
        point: dir.clone().multiplyScalar(meanRadius),
        distance: Math.max(min, Math.min(max, Math.max(base, fit))),
    };
}
