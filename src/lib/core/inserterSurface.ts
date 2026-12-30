import {
    BoxGeometry,
    DoubleSide,
    Group,
    Matrix3,
    Matrix4,
    Mesh,
    MeshBasicMaterial,
    Raycaster,
    Vector3,
    Vector4,
} from "three";
import type { BlueprintBuilding } from "@/blueprint/parser";
import { resolveBuildingModel, buildingModelVariant } from "@/models/buildingModel";
import type { ResolvedBuildingModel } from "@/models/buildingModel";
import { INSERTER_BEAM_EXTRA_LIFT, INSERTER_BEAM_WIDTH } from "@/Animation/inserter";
import { INSERTER_HEIGHT } from "./geometryHelpers";
import type { InserterEndpoint } from "./inserterLayout";

/**
 * 分拣器在建筑连接端的表面检测。
 *
 * 蓝图里的连接坐标（逻辑端点）保持不变，这里只求出渲染用的「视觉连接面」：
 * - 从外部端点向建筑连接端沿横梁高度发射左/中/右三条平行射线；
 * - 取最先接触建筑模型的交点作为截断位置，避免分拣器边缘穿模；
 * - 交点处生成一张世界空间裁剪平面，供真实模型的横梁/抓手/夹爪在着色器里丢弃
 *   伸入建筑内部的片元。
 *
 * 计算全部在建筑局部空间完成，并按「模型 + 端口 + 局部射线方向」缓存，蓝图里
 * 大量重复建筑只做一次三角形求交。GLB 未加载或关闭真实模型时退回元数据盒，
 * 两种来源共用同一套求交与缓存逻辑。
 */

/** 横梁中心相对端点沿法线的抬高（与 inserterLayout 使用的梁顶高度一致） */
const BEAM_LIFT = INSERTER_HEIGHT + INSERTER_BEAM_EXTRA_LIFT;

/** 横梁半宽内的三条采样射线位置（比例 × 梁宽） */
const RAY_SAMPLE_FACTORS = [-0.45, 0, 0.45] as const;

/** 允许截断点越过逻辑端点向建筑内部延伸的最大距离，避免把远处建筑背板当连接面 */
const MAX_SURFACE_REACH = 0.75;

/** 允许分拣器略微嵌入表面的距离，避免连接处出现缝隙 */
export const INSERTER_SURFACE_EMBED = 0.02;

/** 单条射线命中建筑局部坐标下的结果 */
interface CachedSurfaceHit {
    point: Vector3;
    normal: Vector3;
    /** 外部端点到交点的局部距离（建筑变换无缩放时等于世界距离） */
    distance: number;
}

export interface InserterSurfaceContact {
    /** 传给 inserterLayout 的外延量（正=超出端点，负=缩回端点以内） */
    extension: number;
    /** 世界空间裁剪平面：normal.xyz 指向建筑外侧，w 为平面常数，保留 n·P + w >= 0 */
    plane: Vector4;
}

interface PreparedSurface {
    key: string;
    meshes: Mesh[];
}

interface BuildingTransform {
    world: Matrix4;
    inverse: Matrix4;
    scale: number;
}

const RAY_CAST_MATERIAL = new MeshBasicMaterial({ side: DoubleSide });
const UNIT_BOX_GEOMETRY = new BoxGeometry(1, 1, 1);
const raycaster = new Raycaster();

/** 已准备的建筑求交网格（按模型缓存；矩阵已烘焙到建筑局部空间） */
const preparedSurfaces = new Map<string, PreparedSurface>();
/** 局部射线命中缓存（null 表示该方向确定不命中） */
const surfaceHitCache = new Map<string, CachedSurfaceHit | null>();
const MAX_MODEL_CACHE = 128;
const MAX_HIT_CACHE = 4096;

/** 清空表面检测缓存（模型重新加载或单测隔离时使用） */
export function clearInserterSurfaceCache(): void {
    preparedSurfaces.clear();
    surfaceHitCache.clear();
}

const quantize = (v: number) => Math.round(v * 1000) / 1000;

function modelKeyOf(
    modelIndex: number,
    resolved: ResolvedBuildingModel,
    useGlb: boolean
): string {
    if (useGlb && resolved.glb !== null && resolved.glbName !== null)
        return `glb:${modelIndex}:${resolved.glbName}:${resolved.glb.url}`;
    return `meta:${modelIndex}`;
}

function prepareSurface(
    modelIndex: number,
    resolved: ResolvedBuildingModel,
    useGlb: boolean
): PreparedSurface | null {
    const key = modelKeyOf(modelIndex, resolved, useGlb);
    const cached = preparedSurfaces.get(key);
    if (cached !== undefined) return cached;

    const group = new Group();
    if (useGlb && resolved.glb !== null && resolved.glbName !== null) {
        resolved.glb.scene.updateMatrixWorld(true);
        resolved.glb.scene.traverse((o) => {
            const mesh = o as unknown as {
                isMesh?: boolean;
                isSkinnedMesh?: boolean;
                geometry?: Mesh["geometry"];
                matrixWorld?: Matrix4;
            };
            if (
                mesh.isMesh !== true ||
                mesh.isSkinnedMesh === true ||
                mesh.geometry === undefined ||
                mesh.matrixWorld === undefined
            )
                return;
            const proxy = new Mesh(mesh.geometry, RAY_CAST_MATERIAL);
            proxy.matrixAutoUpdate = false;
            // GLB 子网格的矩阵已包含节点变换，再左乘放置矩阵得到建筑局部矩阵
            proxy.matrix.multiplyMatrices(resolved.placement, mesh.matrixWorld);
            proxy.matrixWorld.copy(proxy.matrix);
            group.add(proxy);
        });
    } else if (resolved.meta !== undefined) {
        const proxy = new Mesh(UNIT_BOX_GEOMETRY, RAY_CAST_MATERIAL);
        proxy.matrixAutoUpdate = false;
        proxy.matrix.copy(resolved.meta.unitBoxTrans);
        proxy.matrixWorld.copy(proxy.matrix);
        group.add(proxy);
    }

    if (group.children.length === 0) return null;
    // updateMatrixWorld 会把 proxy.matrix 同步到 matrixWorld；根 Group 保持单位阵
    group.updateMatrixWorld(true);
    const prepared: PreparedSurface = {
        key,
        meshes: group.children.filter((child): child is Mesh => child instanceof Mesh),
    };
    if (preparedSurfaces.size >= MAX_MODEL_CACHE) {
        const oldest = preparedSurfaces.keys().next().value;
        if (oldest !== undefined) preparedSurfaces.delete(oldest);
    }
    preparedSurfaces.set(key, prepared);
    return prepared;
}

function rememberHit(key: string, hit: CachedSurfaceHit | null): void {
    if (surfaceHitCache.size >= MAX_HIT_CACHE) {
        const oldest = surfaceHitCache.keys().next().value;
        if (oldest !== undefined) surfaceHitCache.delete(oldest);
    }
    surfaceHitCache.set(key, hit);
}

function cacheKeyOf(
    prepared: PreparedSurface,
    slot: number,
    originLocal: Vector3,
    targetLocal: Vector3,
    upLocal: Vector3
): string {
    const q = (v: Vector3) => `${quantize(v.x)},${quantize(v.y)},${quantize(v.z)}`;
    return `${prepared.key}|${slot}|${q(originLocal)}|${q(targetLocal)}|${q(upLocal)}`;
}

/**
 * 单次蓝图构建期间共享的分拣器表面检测器。
 *
 * 缓存按全局模型键与局部射线参数保存，跨建筑实例复用；建筑世界变换只用于
 * 把端点换算到局部空间、以及把命中结果换算回世界空间。
 */
export class InserterSurfaceResolver {
    private readonly transformsByBuilding = new Map<number, BuildingTransform>();

    constructor(
        private readonly transforms: Matrix4[][],
        private readonly buildingByIndex: ReadonlyMap<number, BlueprintBuilding>,
        /** 实际以 GLB 渲染的建筑下标；缺省表示按模型是否已加载决定 */
        private readonly glbBuildingIndexes?: ReadonlySet<number>
    ) {}

    private transformOf(targetIndex: number): BuildingTransform | null {
        const cached = this.transformsByBuilding.get(targetIndex);
        if (cached !== undefined) return cached;
        const world = this.transforms[targetIndex]?.[0];
        if (world === undefined) return null;
        const scale = world.getMaxScaleOnAxis();
        if (!Number.isFinite(scale) || scale < 1e-8) return null;
        const info: BuildingTransform = {
            world,
            inverse: world.clone().invert(),
            scale,
        };
        this.transformsByBuilding.set(targetIndex, info);
        return info;
    }

    /**
     * 计算分拣器某一端（`endIndex` 必须是建筑端）与目标建筑的表面接触。
     * 无建筑模型或射线未命中时返回 null，由调用方退回旧的内缩规则。
     */
    resolve(
        targetIndex: number,
        slot: number,
        ends: readonly InserterEndpoint[],
        endIndex: 0 | 1
    ): InserterSurfaceContact | null {
        const target = this.buildingByIndex.get(targetIndex);
        if (target === undefined) return null;
        const transform = this.transformOf(targetIndex);
        if (transform === null) return null;

        const resolved = resolveBuildingModel(
            target.modelIndex,
            buildingModelVariant(target)
        );
        const useGlb =
            this.glbBuildingIndexes === undefined ||
            this.glbBuildingIndexes.has(targetIndex);
        const prepared = prepareSurface(target.modelIndex, resolved, useGlb);
        if (prepared === null) return null;

        const external = ends[1 - endIndex];
        const building = ends[endIndex];
        const externalTop = external.position
            .clone()
            .addScaledVector(external.up, BEAM_LIFT);
        const buildingTop = building.position
            .clone()
            .addScaledVector(building.up, BEAM_LIFT);
        const dirWorld = buildingTop.clone().sub(externalTop);
        const length = dirWorld.length();
        if (!Number.isFinite(length) || length < 1e-5) return null;
        dirWorld.normalize();

        const originLocal = externalTop.clone().applyMatrix4(transform.inverse);
        const targetLocal = buildingTop.clone().applyMatrix4(transform.inverse);
        const upLocal = building.up
            .clone()
            .transformDirection(transform.inverse)
            .normalize();
        const key = cacheKeyOf(prepared, slot, originLocal, targetLocal, upLocal);

        let cached = surfaceHitCache.get(key);
        if (cached === undefined) {
            cached = this.castLocalRays(
                prepared,
                transform,
                originLocal,
                targetLocal,
                upLocal,
                length
            );
            rememberHit(key, cached);
        }
        if (cached === null) return null;

        const pointWorld = cached.point.clone().applyMatrix4(transform.world);
        const normalWorld = cached.normal
            .clone()
            .transformDirection(transform.world)
            .normalize();
        // 法线必须朝向分拣器外部端点；掠射面法线过度倾斜时退回臂轴反向，
        // 避免裁剪平面沿分拣器纵向切掉正常工作的臂段。
        if (normalWorld.dot(dirWorld) > 0) normalWorld.negate();
        if (normalWorld.dot(dirWorld) > -0.2) normalWorld.copy(dirWorld).negate();

        const distanceWorld = cached.distance * transform.scale;
        const extension = Math.min(
            INSERTER_BEAM_WIDTH * 4,
            Math.max(
                -length + 0.04,
                distanceWorld - length + INSERTER_SURFACE_EMBED
            )
        );
        const plane = new Vector4(
            normalWorld.x,
            normalWorld.y,
            normalWorld.z,
            -normalWorld.dot(pointWorld) + INSERTER_SURFACE_EMBED
        );
        return { extension, plane };
    }

    private castLocalRays(
        prepared: PreparedSurface,
        transform: BuildingTransform,
        originLocal: Vector3,
        targetLocal: Vector3,
        upLocal: Vector3,
        worldLength: number
    ): CachedSurfaceHit | null {
        const dirLocal = targetLocal.clone().sub(originLocal).normalize();
        // up 投影到垂直于臂轴的平面，得到横梁宽度方向
        const normalLocal = upLocal
            .clone()
            .addScaledVector(dirLocal, -upLocal.dot(dirLocal));
        if (normalLocal.lengthSq() < 1e-8) return null;
        normalLocal.normalize();
        const sideLocal = new Vector3().crossVectors(dirLocal, normalLocal).normalize();

        const maxDistanceLocal =
            (worldLength + MAX_SURFACE_REACH) / Math.max(transform.scale, 1e-8);
        const halfWidth = INSERTER_BEAM_WIDTH * 0.5;

        let earliest: CachedSurfaceHit | null = null;
        for (const factor of RAY_SAMPLE_FACTORS) {
            const origin = originLocal
                .clone()
                .addScaledVector(sideLocal, halfWidth * factor);
            raycaster.set(origin, dirLocal);
            raycaster.near = 0;
            raycaster.far = maxDistanceLocal;
            const hits = raycaster.intersectObjects(prepared.meshes, false);
            const hit = hits[0];
            if (hit === undefined) continue;

            const normalLocalHit = new Vector3();
            if (hit.face !== undefined && hit.face !== null) {
                normalLocalHit
                    .copy(hit.face.normal)
                    .applyMatrix3(
                        new Matrix3().getNormalMatrix(hit.object.matrixWorld)
                    )
                    .normalize();
            } else {
                normalLocalHit.copy(dirLocal).negate();
            }
            const candidate: CachedSurfaceHit = {
                point: hit.point.clone(),
                normal: normalLocalHit,
                distance: hit.distance,
            };
            // 取最先接触建筑的射线：多射线中最靠近外部端点的表面，避免梁边穿模
            if (earliest === null || candidate.distance < earliest.distance)
                earliest = candidate;
        }
        return earliest;
    }
}
