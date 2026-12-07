import type { Matrix4 } from "three";
import type {
    BlueprintArea,
    BlueprintBuilding,
    BlueprintData,
    BlueprintReformData,
} from "@/blueprint/parser";
import {
    calcBuildingTrans,
    findPosForAreas,
    type PositionedBlueprint,
} from "@/planet/planet";
import { buildReforms, type Reforms } from "@/blueprint/reform";
import { PLANET_RADIUS, PLANET_SEGMENT } from "@/planet/planetConstants";

/**
 * 场景输入缓存：区域定位（`pos`）、逐建筑矩阵（`transforms`）与地基图层（`reforms`）。
 *
 * 设计目标（全局刷新优化 P0）：
 * - 删除建筑不改 `areas`，因此 `findPosForAreas` 完全不必重跑；
 * - 幸存建筑的 `localOffset / yaw / tilt / areaIndex` 没变，矩阵可直接复用；
 * - `reforms` 只依赖 `pos + reformData`，建筑增删时必须原样复用。
 *
 * 缓存按蓝图对象（`WeakMap`）隔离，换蓝图/清空后自动失效，不参与序列化。
 * 建筑矩阵按建筑对象缓存并逐字段比对：命令原地改字段时也能正确失效，
 * 不依赖调用方显式通知。
 */

interface TransformCacheEntry {
    areaIndex: number;
    /** `localOffset` 摊平后的副本（x,y,z 依次排列） */
    flatOffsets: number[];
    yaws: number[];
    tilt: number;
    trans: Matrix4[];
}

interface DataCache {
    areaKey: string | null;
    posKey: string | null;
    pos: PositionedBlueprint | null;
    transforms: WeakMap<BlueprintBuilding, TransformCacheEntry>;
    reformPos: PositionedBlueprint | null;
    reformKey: string | null;
    reforms: Reforms | null;
    reformsBuilt: boolean;
}

const caches = new WeakMap<BlueprintData, DataCache>();

function cacheOf(data: BlueprintData): DataCache {
    let cache = caches.get(data);
    if (cache === undefined) {
        cache = {
            areaKey: null,
            posKey: null,
            pos: null,
            transforms: new WeakMap(),
            reformPos: null,
            reformKey: null,
            reforms: null,
            reformsBuilt: false,
        };
        caches.set(data, cache);
    }
    return cache;
}

/** 只取 `findPosForAreas` 真正读取的字段（size.x 不参与定位） */
function areaSignature(areas: BlueprintArea[]): string {
    let s = String(areas.length);
    for (const a of areas) {
        s += `|${a.parentIndex},${a.tropicAnchor},${a.areaSegments}`;
        s += `,${a.anchorLocalOffset.x},${a.anchorLocalOffset.y},${a.size.y}`;
    }
    return s;
}

/**
 * 取区域定位，`areas` 未变化时直接返回缓存。
 *
 * 抛错语义与 `findPosForAreas` 一致（调用方负责转成可读错误）。
 */
export function cachedFindPos(
    data: BlueprintData,
    segment = PLANET_SEGMENT
): PositionedBlueprint {
    const cache = cacheOf(data);
    const key = `${segment}|${areaSignature(data.areas)}`;
    if (cache.pos !== null && cache.posKey === key) return cache.pos;
    cache.pos = findPosForAreas(data.areas, segment);
    cache.posKey = key;
    // 定位变了，所有建筑矩阵与地基图层都必须重算
    cache.transforms = new WeakMap();
    return cache.pos;
}

function offsetsMatch(
    entry: TransformCacheEntry,
    building: BlueprintBuilding
): boolean {
    const offsets = building.localOffset;
    if (entry.flatOffsets.length !== offsets.length * 3) return false;
    for (let i = 0; i < offsets.length; i++) {
        if (
            entry.flatOffsets[i * 3] !== offsets[i].x ||
            entry.flatOffsets[i * 3 + 1] !== offsets[i].y ||
            entry.flatOffsets[i * 3 + 2] !== offsets[i].z
        )
            return false;
    }
    const yaws = building.yaw;
    if (entry.yaws.length !== yaws.length) return false;
    for (let i = 0; i < yaws.length; i++)
        if (entry.yaws[i] !== yaws[i]) return false;
    return true;
}

function makeEntry(
    pos: PositionedBlueprint,
    building: BlueprintBuilding
): TransformCacheEntry {
    const flat: number[] = [];
    for (const o of building.localOffset) flat.push(o.x, o.y, o.z);
    return {
        areaIndex: building.areaIndex,
        flatOffsets: flat,
        yaws: [...building.yaw],
        tilt: building.tilt ?? 0,
        trans: calcBuildingTrans(PLANET_RADIUS, pos, building),
    };
}

/**
 * 按建筑对象缓存世界矩阵，返回与 `data.buildings` 同序的数组。
 *
 * 删除建筑后数组下标会整体前移，但每栋幸存建筑复用的仍是同一个 `Matrix4[]`，
 * 因此不需要重新做三角函数/矩阵运算。
 */
export function cachedTransforms(
    data: BlueprintData,
    pos: PositionedBlueprint
): Matrix4[][] {
    const cache = cacheOf(data);
    if (cache.pos !== pos) {
        // 传入的定位不是本缓存产出的那一份：保守地全部重算
        cache.transforms = new WeakMap();
        cache.pos = pos;
        cache.posKey = null;
    }
    const buildings = data.buildings;
    const transforms = new Array<Matrix4[]>(buildings.length);
    for (let i = 0; i < buildings.length; i++) {
        const building = buildings[i];
        let entry = cache.transforms.get(building);
        if (
            entry === undefined ||
            entry.areaIndex !== building.areaIndex ||
            entry.tilt !== (building.tilt ?? 0) ||
            !offsetsMatch(entry, building)
        ) {
            entry = makeEntry(pos, building);
            cache.transforms.set(building, entry);
        }
        transforms[i] = entry.trans;
    }
    return transforms;
}

/** 地基数据签名：矩形按字段做一次滚动哈希，颜色数据直接拼接（最多 16 项） */
function reformSignature(reformData: BlueprintReformData | null | undefined): string {
    if (reformData === null || reformData === undefined) return "null";
    let hash = 2166136261;
    for (const r of reformData.rects) {
        let v = r.x * 31 + r.y * 131 + r.w * 17 + r.h * 7;
        v += r.type + r.color * 3 + r.areaIndex * 11 + r.reserved * 13;
        hash = Math.imul(hash ^ v, 16777619) >>> 0;
    }
    return [
        reformData.rects.length,
        reformData.customReformColorMask,
        reformData.customReformColors.join(","),
        reformData.reserved,
        hash,
    ].join("|");
}

/**
 * 地基图层缓存：`pos` 与 `reformData` 都未变时复用同一个 `Reforms` 对象。
 *
 * 地基网格的几何/材质是进程级共享资源，场景重建时只是从场景移除再挂回，
 * 因此复用对象不会带来资源所有权问题（调用方仍按现有约定不 dispose）。
 */
export function cachedReforms(
    data: BlueprintData,
    pos: PositionedBlueprint
): Reforms | null {
    const cache = cacheOf(data);
    const key = reformSignature(data.reformData);
    if (
        cache.reformsBuilt &&
        cache.reformPos === pos &&
        cache.reformKey === key
    )
        return cache.reforms;
    cache.reforms = buildReforms(PLANET_RADIUS, pos, data.reformData);
    cache.reformsBuilt = true;
    cache.reformPos = pos;
    cache.reformKey = key;
    return cache.reforms;
}

/** 从一个空缓存开始（供测试/调试强制失效） */
export function clearSceneCache(data: BlueprintData) {
    caches.delete(data);
}
