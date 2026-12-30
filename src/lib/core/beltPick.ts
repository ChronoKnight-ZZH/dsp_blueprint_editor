import { Matrix4, Ray, Sphere, Vector3 } from "three";
import { BVH } from "@/bvh/bvh";
import type { BlueprintBuilding } from "@/blueprint/parser";
import { isBelt } from "@/data/items";
import { PLANET_RADIUS } from "@/planet/planetConstants";

/**
 * 传送带线段胶囊体容差半径（世界单位）。
 *
 * 相邻平行传送带的网格间距约 1.26，半径取 0.5 时两条带之间保留约 0.26 的空隙，
 * 既能把同一条带上的选择盒缝隙补成连续区域，又不会把点击吸到隔壁带上。
 */
export const BELT_SEGMENT_PICK_RADIUS = 0.5;
/** 孤立传送带节点的模糊点击半径（推荐初值 0.9，最近邻竞争避免误选） */
export const BELT_NODE_PICK_RADIUS = 0.9;

/** 线段最近点离中点小于该容差时按固定规则选下游端点，抑制数值抖动 */
const SEGMENT_MIDPOINT_EPSILON = 1e-6;
/** 候选距离几乎相等时按建筑下标决胜，保证同一射线结果稳定 */
const DISTANCE_TIE_EPSILON = 1e-9;

const planetSphere = new Sphere(new Vector3(), PLANET_RADIUS);
const planetHit = new Vector3();
const pointOnRay = new Vector3();
const pointOnSegment = new Vector3();
const segmentAxis = new Vector3();
const temp = new Vector3();

export interface BeltPickSegment {
    /** 上游端点：建筑数组下标 */
    a: number;
    /** 下游端点：建筑数组下标 */
    b: number;
    aPos: Vector3;
    bPos: Vector3;
}

export interface BeltPickNode {
    /** 建筑数组下标 */
    index: number;
    pos: Vector3;
}

export type BeltPickVolume =
    | { kind: "segment"; id: number }
    | { kind: "node"; id: number };

/**
 * 传送带模糊拾取索引。
 *
 * `bvh` 里每个盒都是「完整带段/节点 + 容差半径」扩张后的世界 AABB，
 * 点选时先用它筛出射线附近的少量候选，再对候选做精确的距离计算。
 */
export interface BeltPickIndex {
    segments: BeltPickSegment[];
    nodes: BeltPickNode[];
    /** 与 `bvh.boxes` 同序：盒下标 → 候选 */
    volumes: BeltPickVolume[];
    bvh: BVH;
}

function aabbMatrix(min: Vector3, max: Vector3): Matrix4 {
    // 零尺寸会让 BVH 的包围盒退化；容差半径恒大于 0，这里只做兜底
    const sx = Math.max(max.x - min.x, 1e-6);
    const sy = Math.max(max.y - min.y, 1e-6);
    const sz = Math.max(max.z - min.z, 1e-6);
    return new Matrix4()
        .makeScale(sx, sy, sz)
        .setPosition(
            (min.x + max.x) * 0.5,
            (min.y + max.y) * 0.5,
            (min.z + max.z) * 0.5
        );
}

function expandedSegmentBox(a: Vector3, b: Vector3, radius: number): Matrix4 {
    const min = new Vector3(
        Math.min(a.x, b.x) - radius,
        Math.min(a.y, b.y) - radius,
        Math.min(a.z, b.z) - radius
    );
    const max = new Vector3(
        Math.max(a.x, b.x) + radius,
        Math.max(a.y, b.y) + radius,
        Math.max(a.z, b.z) + radius
    );
    return aabbMatrix(min, max);
}

function expandedPointBox(p: Vector3, radius: number): Matrix4 {
    const r = new Vector3(radius, radius, radius);
    return aabbMatrix(p.clone().sub(r), p.clone().add(r));
}

/** 位置必须有限且不在球心（非法建筑的退化矩阵位置在原点，不能当成传送带） */
function usablePosition(m: Matrix4 | undefined): Vector3 | null {
    if (m === undefined) return null;
    const p = new Vector3().setFromMatrixPosition(m);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z))
        return null;
    if (p.lengthSq() < 1) return null;
    // 退化矩阵（零缩放）只保留位置但不能作为可点节点（与编辑器隐藏矩阵策略一致）
    if (Math.abs(m.determinant()) < 1e-12) return null;
    return p;
}

/**
 * 由建筑世界变换与蓝图建筑表建立传送带拾取索引。
 *
 * - 连线端点位置与 `buildBelts` 一致，取 `transforms[i][0]` 的位置；
 * - `outputObjIdx` / `inputObjIdx` 保存的是建筑 `index` 字段，先按 `index` 映射到数组下标；
 * - 仅收集两端都是传送带的连接作为线段，孤立传送带节点作为节点兜底；
 * - 其余建筑（分拣器、分流器、物流塔等）继续由原有 BVH 精确选择盒负责。
 */
export function buildBeltPickIndex(
    transforms: Matrix4[][],
    buildings: readonly BlueprintBuilding[]
): BeltPickIndex {
    const positions: (Vector3 | null)[] = new Array(buildings.length);
    const arrayIndexByBuildingIndex = new Map<number, number>();
    for (let i = 0; i < buildings.length; i++) {
        positions[i] = usablePosition(transforms[i]?.[0]);
        arrayIndexByBuildingIndex.set(buildings[i].index, i);
    }

    const isPickableBelt = (i: number) =>
        positions[i] !== null && isBelt(buildings[i].itemId);

    const segments: BeltPickSegment[] = [];
    const linked = new Set<number>();
    const seenPairs = new Set<string>();
    const addSegment = (upstream: number, downstream: number) => {
        if (
            upstream === downstream ||
            !isPickableBelt(upstream) ||
            !isPickableBelt(downstream)
        )
            return;
        const lo = Math.min(upstream, downstream);
        const hi = Math.max(upstream, downstream);
        const key = `${lo}-${hi}`;
        if (seenPairs.has(key)) return;
        seenPairs.add(key);
        segments.push({
            a: upstream,
            b: downstream,
            aPos: positions[upstream]!.clone(),
            bPos: positions[downstream]!.clone(),
        });
        linked.add(upstream);
        linked.add(downstream);
    };

    for (let i = 0; i < buildings.length; i++) {
        if (!isPickableBelt(i)) continue;
        const belt = buildings[i];
        if (belt.outputObjIdx >= 0) {
            const target = arrayIndexByBuildingIndex.get(belt.outputObjIdx);
            if (target !== undefined) addSegment(i, target);
        }
        if (belt.inputObjIdx >= 0) {
            const source = arrayIndexByBuildingIndex.get(belt.inputObjIdx);
            if (source !== undefined) addSegment(source, i);
        }
    }

    const nodes: BeltPickNode[] = [];
    for (let i = 0; i < buildings.length; i++) {
        if (!isPickableBelt(i) || linked.has(i)) continue;
        nodes.push({ index: i, pos: positions[i]!.clone() });
    }

    const volumes: BeltPickVolume[] = [];
    const boxes: Matrix4[] = [];
    for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        volumes.push({ kind: "segment", id: i });
        boxes.push(
            expandedSegmentBox(s.aPos, s.bPos, BELT_SEGMENT_PICK_RADIUS)
        );
    }
    for (let i = 0; i < nodes.length; i++) {
        volumes.push({ kind: "node", id: i });
        boxes.push(expandedPointBox(nodes[i].pos, BELT_NODE_PICK_RADIUS));
    }

    return {
        segments,
        nodes,
        volumes,
        bvh: new BVH(boxes),
    };
}

function planetDistanceSq(ray: Ray): number | null {
    const hit = ray.intersectSphere(planetSphere, planetHit);
    return hit === null ? null : hit.distanceToSquared(ray.origin);
}

/**
 * 射线最近点在星球背面（被星球遮挡）时不可见。
 *
 * 传送带节点贴在地表（到球心距离 = 星球半径），射线恰好打到节点时
 * 最近点与球面交点理论上重合，浮点误差会略大于球面距离；留相对容差避免把
 * 贴地传送带误判成被遮挡。
 */
function occludedByPlanet(ray: Ray, point: Vector3, planetDistSq: number | null) {
    if (planetDistSq === null) return false;
    const tSq = point.distanceToSquared(ray.origin);
    const margin = 1e-7 * Math.max(1, planetDistSq);
    return tSq > planetDistSq + margin;
}

function isBetterCandidate(
    distanceSq: number,
    index: number,
    best: { distanceSq: number; index: number } | null
): boolean {
    if (best === null) return true;
    if (distanceSq < best.distanceSq - DISTANCE_TIE_EPSILON) return true;
    if (distanceSq > best.distanceSq + DISTANCE_TIE_EPSILON) return false;
    return index < best.index;
}

/**
 * 传送带模糊拾取（第二、三级）：
 *
 * 1. 用传送带 BVH 容差包围盒筛出射线附近的候选；
 * 2. 线段候选：`Ray.distanceSqToSegment` 求射线到线段的最短距离，
 *    最近点参数 `u < 0.5` 选上游 A，否则选下游 B（中点固定选 B）；
 * 3. 线段全部未命中时，才检查孤立节点 `Ray.distanceSqToPoint`；
 * 4. 被星球遮挡的候选直接排除，同类候选取距离最小者。
 */
export function pickBeltIndex(
    ray: Ray,
    pickIndex: BeltPickIndex
): number | null {
    if (pickIndex.volumes.length === 0) return null;
    const planetDistSq = planetDistanceSq(ray);
    const segmentRadiusSq = BELT_SEGMENT_PICK_RADIUS * BELT_SEGMENT_PICK_RADIUS;
    const nodeRadiusSq = BELT_NODE_PICK_RADIUS * BELT_NODE_PICK_RADIUS;

    let bestSegment: { distanceSq: number; index: number } | null = null;
    let bestNode: { distanceSq: number; index: number } | null = null;

    const intersects = pickIndex.bvh.raycast(ray);
    for (const hit of intersects) {
        const volume = pickIndex.volumes[hit.index];
        if (volume === undefined) continue;

        if (volume.kind === "segment") {
            const segment = pickIndex.segments[volume.id];
            if (segment === undefined) continue;
            const distanceSq = ray.distanceSqToSegment(
                segment.aPos,
                segment.bPos,
                pointOnRay,
                pointOnSegment
            );
            if (distanceSq > segmentRadiusSq) continue;
            // 射线最近点必须在相机前方且不被星球遮挡
            const rayTSq = pointOnRay.distanceToSquared(ray.origin);
            if (rayTSq <= 1e-12) continue;
            if (occludedByPlanet(ray, pointOnRay, planetDistSq)) continue;

            segmentAxis.subVectors(segment.bPos, segment.aPos);
            const lengthSq = segmentAxis.lengthSq();
            if (lengthSq <= 1e-12) continue;
            const u =
                temp.copy(pointOnSegment).sub(segment.aPos).dot(segmentAxis) /
                lengthSq;
            // 中点及浮点误差带内固定选下游 B，避免点击在正中时来回跳
            const selected =
                u < 0.5 - SEGMENT_MIDPOINT_EPSILON ? segment.a : segment.b;
            if (isBetterCandidate(distanceSq, selected, bestSegment)) {
                bestSegment = { distanceSq, index: selected };
            }
        } else {
            const node = pickIndex.nodes[volume.id];
            if (node === undefined) continue;
            // 射线参数 t：点必须在相机前方
            const t = pointOnRay
                .subVectors(node.pos, ray.origin)
                .dot(ray.direction);
            if (t <= 0) continue;
            pointOnRay.copy(ray.origin).addScaledVector(ray.direction, t);
            const distanceSq = pointOnRay.distanceToSquared(node.pos);
            if (distanceSq > nodeRadiusSq) continue;
            if (occludedByPlanet(ray, pointOnRay, planetDistSq)) continue;
            if (isBetterCandidate(distanceSq, node.index, bestNode)) {
                bestNode = { distanceSq, index: node.index };
            }
        }
    }

    if (bestSegment !== null) return bestSegment.index;
    return bestNode === null ? null : bestNode.index;
}

/**
 * 三级拾取入口：
 *
 * 1. 现有 BVH 选择盒精确命中（且在星球前方）→ 直接返回原建筑；
 * 2. 传送带线段胶囊体 → 最近带段按中点规则选择端点；
 * 3. 孤立传送带节点最近邻距离判定；
 * 4. 都没有 → 空地（null）。
 */
export function pickBuildingIndex(
    ray: Ray,
    bvh: BVH,
    beltPick: BeltPickIndex
): number | null {
    const planetDistSq = planetDistanceSq(ray);
    const intersects = bvh.raycast(ray);
    if (
        intersects.length > 0 &&
        (planetDistSq === null ||
            intersects[0].distanceSquared <= planetDistSq)
    ) {
        return intersects[0].index;
    }
    return pickBeltIndex(ray, beltPick);
}
