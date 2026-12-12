import {
    Group,
    Mesh,
    MeshStandardMaterial,
    SphereGeometry,
    AmbientLight,
    DirectionalLight,
} from "three";
import type { Vector3 } from "three";
import { PLANET_RADIUS, PLANET_SEGMENT } from "./planetConstants";
import { createPlanetGrid } from "./planetGrid";
import {
    SUN_INTENSITY,
    applySunFrame,
    createSunFrame,
    defaultSunFrame,
    fitShadowExtent,
} from "./planetLighting";
import type { ShadowBoundsPoint } from "./planetLighting";

/** 光源位置 − target = 世界空间太阳方向（指向太阳） */
function sunDirectionOf(light: DirectionalLight): Vector3 {
    return light.position.clone().sub(light.target.position).normalize();
}

export interface PlanetSceneParts {
    /** 星球球体 + 网格 + 灯光的父节点 */
    root: Group;
    /**
     * 主平行光（固定太阳）：强度 π，方向由蓝图中心决定，**不再跟随相机**。
     * 编辑器与 `RenderCore` 都不应该每帧改它的位置。
     */
    dirLight: DirectionalLight;
    /** 球体材质（主题换色/地表贴图） */
    sphereMaterial: MeshStandardMaterial;
    /** 经纬网格颜色（sRGB 十六进制）；放置模式与库主题都走这里 */
    setGridColor(hex: number): void;
    /** 当前固定太阳方向（世界空间，单位向量；指向太阳） */
    getSunDirection(): Vector3;
    /**
     * 把太阳放到指定球面方向上（传入蓝图中心方向的单位向量）。
     * null = 空蓝图 / 无法求出稳定中心，回退默认 +Z 区域。
     *
     * `bounds` 用于拟合阴影相机的覆盖范围；省略时用星球半径量级的默认范围。
     */
    setSunDirection(
        direction: Vector3 | null,
        bounds?: readonly ShadowBoundsPoint[]
    ): void;
    /**
     * 只更新阴影相机覆盖范围（新增/删除建筑后调用）。
     *
     * 不改太阳方向：编辑蓝图时受光面必须保持稳定，只有“换蓝图”才重算角度。
     */
    setShadowBounds(bounds: readonly ShadowBoundsPoint[]): void;
    /** 星球球体 / 网格 / 灯光的释放函数 */
    dispose(): void;
}

/**
 * 创建星球球体 + 经纬网格 + 灯光。
 *
 * 数值：AmbientLight 0.3、固定太阳 DirectionalLight π（方向由
 * {@link PlanetSceneParts.setSunDirection} 设置）、球体 `(R, SEGMENT, SEGMENT/2)`、
 * 基色白色（地表贴图/主题 tint 决定最终颜色）。
 *
 * 经纬网格已改为**单 Mesh 着色器画线**（见 `planetGrid.ts`）：
 * 只有 1 个 draw call，LOD 由屏幕空间导数完成，不再需要距离阈值切换。
 *
 * @param radius 星球半径（默认 PLANET_RADIUS）
 * @param segment 星球球面细分段数（默认 PLANET_SEGMENT）
 */
export function createPlanetScene(
    radius = PLANET_RADIUS,
    segment = PLANET_SEGMENT
): PlanetSceneParts {
    const root = new Group();

    const ambient = new AmbientLight(0xffffff, 0.3);
    root.add(ambient);

    // 固定太阳：π 强度，位置/target 由 applySunFrame 设置；target 必须入场景图，
    // 否则它的 matrixWorld 不会随场景更新，阴影方向会停在单位矩阵上。
    const dirLight = new DirectionalLight(0xffffff, SUN_INTENSITY);
    dirLight.castShadow = true;
    root.add(dirLight, dirLight.target);
    // 当前太阳框架：`setShadowBounds` 需要沿用同一个 pivot 计算覆盖范围
    let sunFrame = defaultSunFrame(radius);
    applySunFrame(dirLight, sunFrame, radius);

    const sphereGeometry = new SphereGeometry(radius, segment, segment / 2);
    // 白色底：地表贴图加载后按原色显示；主题色（`RenderCore.applyTheme`）作为 tint
    const sphereMaterial = new MeshStandardMaterial({ color: 0xffffff });
    const planet = new Mesh(sphereGeometry, sphereMaterial);
    // 地面接收建筑投影；星球本身不投影（太阳的明暗面由光照自然产生）
    planet.receiveShadow = true;
    root.add(planet);

    // 经纬网格：单 Mesh + 片元画线。与球体同细分、整体外扩 0.01% 避免局部遮挡。
    const grid = createPlanetGrid(radius, segment);
    grid.setSunDirection(sunDirectionOf(dirLight));
    root.add(grid.mesh);

    return {
        root,
        dirLight,
        sphereMaterial,
        setGridColor(hex: number) {
            grid.setColor(hex);
        },
        getSunDirection() {
            return sunDirectionOf(dirLight);
        },
        setSunDirection(
            direction: Vector3 | null,
            bounds?: readonly ShadowBoundsPoint[]
        ) {
            sunFrame =
                direction === null
                    ? defaultSunFrame(radius)
                    : createSunFrame(direction, radius);
            const extent =
                bounds === undefined
                    ? undefined
                    : fitShadowExtent(bounds, sunFrame.pivot, radius);
            applySunFrame(dirLight, sunFrame, radius, extent);
            // 网格的昼夜明暗跟随固定太阳
            grid.setSunDirection(sunDirectionOf(dirLight));
        },
        setShadowBounds(bounds: readonly ShadowBoundsPoint[]) {
            applySunFrame(
                dirLight,
                sunFrame,
                radius,
                fitShadowExtent(bounds, sunFrame.pivot, radius)
            );
        },
        dispose() {
            sphereGeometry.dispose();
            sphereMaterial.dispose();
            grid.dispose();
            // 太阳的 shadow map / RenderTarget 随光源一起释放
            dirLight.dispose();
        },
    };
}
