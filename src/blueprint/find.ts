import type { BlueprintBuilding } from "./parser";

/** 查找目标类型：建筑（按 itemId）或配方（按 recipeId） */
export type FindTargetKind = "building" | "recipe";

export interface FindTarget {
    kind: FindTargetKind;
    id: number;
}

/**
 * 在蓝图建筑列表中查找匹配目标的数组下标。
 *
 * 返回的是 `buildings` 的数组下标（与 `selectedBuildingIndex` / BVH 高亮盒一致），
 * 而不是 `BlueprintBuilding.index` 字段——蓝图按区域分组存储时两者不保证相等。
 */
export function findBuildingIndexes(
    buildings: readonly BlueprintBuilding[],
    target: FindTarget
): number[] {
    const out: number[] = [];
    if (!Number.isFinite(target.id) || target.id <= 0) return out;

    if (target.kind === "building") {
        for (let i = 0; i < buildings.length; i++) {
            if (buildings[i].itemId === target.id) out.push(i);
        }
        return out;
    }

    for (let i = 0; i < buildings.length; i++) {
        if (buildings[i].recipeId === target.id) out.push(i);
    }
    return out;
}
