import { findBuildingIndexes } from "@/blueprint/find";
import type { BlueprintBuilding } from "@/blueprint/parser";

const building = (
    index: number,
    itemId: number,
    recipeId = 0
): BlueprintBuilding =>
    ({ index, itemId, recipeId, filterId: 0, parameters: null }) as BlueprintBuilding;

describe("findBuildingIndexes", () => {
    const buildings = [
        building(10, 2303, 1),
        building(11, 2302, 2),
        building(12, 2303, 2),
        building(13, 2001, 0),
        building(14, 2303, 0),
    ];

    it("按建筑 itemId 查找并返回数组下标", () => {
        expect(
            findBuildingIndexes(buildings, { kind: "building", id: 2303 })
        ).toEqual([0, 2, 4]);
    });

    it("按配方 recipeId 查找并返回数组下标", () => {
        expect(
            findBuildingIndexes(buildings, { kind: "recipe", id: 2 })
        ).toEqual([1, 2]);
    });

    it("无匹配或非法目标返回空数组", () => {
        expect(
            findBuildingIndexes(buildings, { kind: "building", id: 9999 })
        ).toEqual([]);
        expect(
            findBuildingIndexes(buildings, { kind: "recipe", id: 0 })
        ).toEqual([]);
        expect(
            findBuildingIndexes(buildings, { kind: "recipe", id: -1 })
        ).toEqual([]);
    });
});
