import { createBuilding, createEmptyBlueprint } from "@/blueprint/create";
import {
    cachedFindPos,
    cachedTransforms,
    clearSceneCache,
} from "@/lib/core/sceneCache";

/**
 * 场景输入缓存（全局刷新优化 P0）。
 *
 * 关注两件事：
 * - 输入不变时返回同一份对象/矩阵数组（删除建筑不重跑定位与三角函数）；
 * - 输入原地变化（yaw / localOffset / area 定义）时必须失效，否则渲染会停留在旧姿态。
 */
describe("sceneCache", () => {
    it("areas 未变化时复用同一份区域定位", () => {
        const bp = createEmptyBlueprint();
        const pos = cachedFindPos(bp);
        expect(cachedFindPos(bp)).toBe(pos);
        expect(cachedFindPos(bp).areas[0].latitude).toBe(
            pos.areas[0].latitude
        );
    });

    it("area 定义变化后重新解算定位", () => {
        const bp = createEmptyBlueprint();
        const pos = cachedFindPos(bp);
        bp.areas[0].size.y += 1;
        expect(cachedFindPos(bp)).not.toBe(pos);
    });

    it("建筑原样时复用矩阵，字段原地变化后重算", () => {
        const bp = createEmptyBlueprint();
        const building = createBuilding(2001, 35, { x: 0, y: 0 }, 0);
        building.index = 0;
        bp.buildings.push(building);

        const pos = cachedFindPos(bp);
        const first = cachedTransforms(bp, pos);
        expect(cachedTransforms(bp, pos)[0]).toBe(first[0]);

        building.yaw[0] = 90;
        expect(cachedTransforms(bp, pos)[0]).not.toBe(first[0]);
    });

    it("删除建筑后幸存建筑复用原矩阵，只是下标前移", () => {
        const bp = createEmptyBlueprint();
        const first = createBuilding(2001, 35, { x: 0, y: 0 }, 0);
        const second = createBuilding(2001, 35, { x: 1, y: 0 }, 0);
        first.index = 0;
        second.index = 1;
        bp.buildings.push(first, second);

        const pos = cachedFindPos(bp);
        const before = cachedTransforms(bp, pos);

        // 模拟 RemoveBuildingsCommand：删除首项并把幸存者的 index 前移
        bp.buildings.splice(0, 1);
        bp.buildings[0].index = 0;

        const after = cachedTransforms(bp, pos);
        expect(after).toHaveLength(1);
        expect(after[0]).toBe(before[1]);
    });

    it("清空缓存后重新构建", () => {
        const bp = createEmptyBlueprint();
        const pos = cachedFindPos(bp);
        clearSceneCache(bp);
        expect(cachedFindPos(bp)).not.toBe(pos);
    });
});
