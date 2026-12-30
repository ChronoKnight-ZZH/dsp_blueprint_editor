import { Matrix4, Ray, Vector3 } from "three";
import type { BlueprintBuilding } from "@/blueprint/parser";
import { PLANET_RADIUS } from "@/planet/planetConstants";
import { buildBVH } from "@/lib/core/buildBVH";
import {
    BELT_NODE_PICK_RADIUS,
    BELT_SEGMENT_PICK_RADIUS,
    buildBeltPickIndex,
    pickBeltIndex,
    pickBuildingIndex,
} from "@/lib/core/beltPick";

/**
 * 传送带点击响应修复：
 * - 精确选择盒之间有空隙时，用「带段胶囊体」把同一条带的可点击区域连续化；
 * - 线段最近点在中点左侧选上游、右侧选下游（正中固定选下游）；
 * - 孤立节点用最近邻 + 最大半径兜底；
 * - 星球背面候选不可见；精确 BVH 命中仍优先。
 */

function makeBelt(
    index: number,
    x: number,
    overrides: Partial<BlueprintBuilding> = {}
): BlueprintBuilding {
    return {
        index,
        areaIndex: 0,
        localOffset: [
            { x, y: 0, z: 0 },
            { x, y: 0, z: 0 },
        ],
        yaw: [0, 0],
        tilt: 0,
        itemId: 2001,
        modelIndex: 35, // 低速传送带：选择盒 0.64³
        outputObjIdx: -1,
        inputObjIdx: -1,
        outputToSlot: 0,
        inputFromSlot: 0,
        outputFromSlot: 0,
        inputToSlot: 0,
        outputOffset: 0,
        inputOffset: 0,
        recipeId: 0,
        filterId: 0,
        parameters: null,
        ...overrides,
    };
}

function makeNonBelt(
    index: number,
    x: number,
    modelIndex = 65 // 制造台 Mk.I，选择盒足够大
): BlueprintBuilding {
    return {
        ...makeBelt(index, x),
        itemId: 2303,
        modelIndex,
    };
}

/** 世界坐标位置矩阵（传送带节点就在地表 R 处） */
function at(x: number, y: number, z = PLANET_RADIUS): Matrix4 {
    return new Matrix4().makeTranslation(x, y, z);
}

function scene(buildings: BlueprintBuilding[], positions: Vector3[]) {
    const transforms = positions.map((p) =>
        [at(p.x, p.y, p.z), at(p.x, p.y, p.z)] as [Matrix4, Matrix4]
    );
    const { bvh, beltPick } = buildBVH(transforms, buildings);
    return { bvh, beltPick, transforms };
}

/** 从星球外侧沿 -Z 看向星球表面的射线（方向归一化） */
function downRay(x: number, y: number): Ray {
    return new Ray(new Vector3(x, y, PLANET_RADIUS * 2), new Vector3(0, 0, -1));
}

describe("buildBeltPickIndex", () => {
    it("相连传送带生成带段，孤立传送带进入节点兜底", () => {
        const buildings = [
            makeBelt(0, 0, { outputObjIdx: 1 }),
            makeBelt(1, 0),
            makeBelt(2, 0),
        ];
        const transforms = buildings.map((_, i) => [
            at((i - 1) * 1.26, 0, PLANET_RADIUS),
            at((i - 1) * 1.26, 0, PLANET_RADIUS),
        ]);
        const index = buildBeltPickIndex(transforms, buildings);

        expect(index.segments).toHaveLength(1);
        expect(index.segments[0].a).toBe(0);
        expect(index.segments[0].b).toBe(1);
        expect(index.nodes.map((n) => n.index)).toEqual([2]);
        expect(index.volumes).toHaveLength(2);
        expect(index.bvh.boxes).toHaveLength(2);
    });

    it("端点不是传送带时不做带段连接", () => {
        const buildings = [
            makeBelt(0, 0, { outputObjIdx: 1 }),
            makeNonBelt(1, 1),
        ];
        const transforms = buildings.map((_, i) => [
            at(i * 1.26, 0, PLANET_RADIUS),
            at(i * 1.26, 0, PLANET_RADIUS),
        ]);
        const index = buildBeltPickIndex(transforms, buildings);
        expect(index.segments).toHaveLength(0);
        expect(index.nodes.map((n) => n.index)).toEqual([0]);
    });

    it("outputObjIdx 按建筑 index 字段解析，不假设等于数组下标", () => {
        const buildings = [
            makeBelt(10, 0, { outputObjIdx: 20 }),
            makeBelt(20, 1),
        ];
        const transforms = buildings.map((_, i) => [
            at(i * 1.26, 0, PLANET_RADIUS),
            at(i * 1.26, 0, PLANET_RADIUS),
        ]);
        const index = buildBeltPickIndex(transforms, buildings);
        expect(index.segments).toHaveLength(1);
        expect(index.segments[0].a).toBe(0);
        expect(index.segments[0].b).toBe(1);
        expect(index.nodes).toHaveLength(0);
    });

    it("非法/隐藏矩阵不作为传送带候选", () => {
        const buildings = [
            makeBelt(0, 0),
            makeBelt(1, 1),
        ];
        const hidden = new Matrix4().makeScale(0, 0, 0);
        const transforms = [
            [hidden, hidden],
            [at(1.26, 0, PLANET_RADIUS), at(1.26, 0, PLANET_RADIUS)],
        ];
        const index = buildBeltPickIndex(transforms, buildings);
        expect(index.segments).toHaveLength(0);
        expect(index.nodes.map((n) => n.index)).toEqual([1]);
    });
});

describe("pickBuildingIndex 传送带三级拾取", () => {
    const spacing = 1.26;

    function chainScene() {
        const buildings = [
            makeBelt(0, 0, { outputObjIdx: 1 }),
            makeBelt(1, 0, { inputObjIdx: 0 }),
        ];
        const positions = [
            new Vector3(-spacing / 2, 0, PLANET_RADIUS),
            new Vector3(spacing / 2, 0, PLANET_RADIUS),
        ];
        return scene(buildings, positions);
    }

    it("原本落在选择盒空隙里的点击现在命中最近的带段端点", () => {
        const { bvh, beltPick } = chainScene();
        // A/B 选择盒半宽 0.32，间距 1.26：x=0 处原先恰好是 0.62 宽的空隙
        expect(bvh.raycast(downRay(0.2, 0))).toHaveLength(0);
        expect(bvh.raycast(downRay(-0.2, 0))).toHaveLength(0);

        expect(pickBuildingIndex(downRay(0.2, 0), bvh, beltPick)).toBe(1);
        expect(pickBuildingIndex(downRay(-0.2, 0), bvh, beltPick)).toBe(0);
    });

    it("精确选择盒命中优先于距离容差（保留原有结果）", () => {
        const { bvh, beltPick } = chainScene();
        // 直接落在 A 的选择盒内
        expect(bvh.raycast(downRay(-spacing / 2, 0)).length).toBeGreaterThan(0);
        expect(
            pickBuildingIndex(downRay(-spacing / 2, 0), bvh, beltPick)
        ).toBe(0);
    });

    it("最近点在中点：固定选下游 B，避免结果抖动", () => {
        const { bvh, beltPick } = chainScene();
        expect(pickBuildingIndex(downRay(0, 0), bvh, beltPick)).toBe(1);
        // 中点两侧极小偏移也不应在 ±1e-6 内翻转
        expect(pickBuildingIndex(downRay(1e-8, 0), bvh, beltPick)).toBe(1);
        expect(pickBuildingIndex(downRay(-1e-8, 0), bvh, beltPick)).toBe(1);
    });

    it("横向超出胶囊体半径后不误选带段（也未命中精确盒）", () => {
        const { bvh, beltPick } = chainScene();
        const outside = BELT_SEGMENT_PICK_RADIUS + 0.05;
        expect(bvh.raycast(downRay(0, outside))).toHaveLength(0);
        expect(pickBuildingIndex(downRay(0, outside), bvh, beltPick)).toBeNull();
    });

    it("胶囊体半径内、精确盒外的横向点击命中带段", () => {
        const { bvh, beltPick } = chainScene();
        const lateral = BELT_SEGMENT_PICK_RADIUS - 0.05;
        expect(bvh.raycast(downRay(0.2, lateral))).toHaveLength(0);
        expect(
            pickBuildingIndex(downRay(0.2, lateral), bvh, beltPick)
        ).toBe(1);
    });

    it("斜向带段同样按最近端点选择", () => {
        const buildings = [
            makeBelt(0, 0, { outputObjIdx: 1 }),
            makeBelt(1, 0, { inputObjIdx: 0 }),
        ];
        const positions = [
            new Vector3(-spacing / 2, -spacing / 2, PLANET_RADIUS),
            new Vector3(spacing / 2, spacing / 2, PLANET_RADIUS),
        ];
        const { bvh, beltPick } = scene(buildings, positions);
        // 射线打在斜线中点偏上游 / 偏下游的位置
        expect(pickBuildingIndex(downRay(-0.2, -0.2), bvh, beltPick)).toBe(0);
        expect(pickBuildingIndex(downRay(0.2, 0.2), bvh, beltPick)).toBe(1);
    });

    it("孤立传送带节点：精确盒外但模糊半径内命中，超出半径返回空地", () => {
        const buildings = [makeBelt(0, 0)];
        const { bvh, beltPick } = scene(buildings, [
            new Vector3(0, 0, PLANET_RADIUS),
        ]);
        // 0.4 已在 0.32 半宽之外
        expect(bvh.raycast(downRay(0.4, 0))).toHaveLength(0);
        expect(pickBuildingIndex(downRay(0.4, 0), bvh, beltPick)).toBe(0);

        const far = BELT_NODE_PICK_RADIUS + 0.05;
        expect(pickBuildingIndex(downRay(far, 0), bvh, beltPick)).toBeNull();
    });

    it("多个孤立节点候选取最近邻", () => {
        const buildings = [makeBelt(0, 0), makeBelt(1, 0)];
        const { bvh, beltPick } = scene(buildings, [
            new Vector3(0, 0, PLANET_RADIUS),
            new Vector3(spacing, 0, PLANET_RADIUS),
        ]);
        // 两个节点的 0.9 容差圆在中间重叠；分别靠近左右节点
        expect(
            pickBuildingIndex(downRay(0.5, 0), bvh, beltPick)
        ).toBe(0);
        expect(
            pickBuildingIndex(downRay(0.76, 0), bvh, beltPick)
        ).toBe(1);
    });

    it("星球背面的传送带候选被遮挡，不会穿透星球选中", () => {
        const buildings = [
            makeBelt(0, 0, { outputObjIdx: 1 }),
            makeBelt(1, 0, { inputObjIdx: 0 }),
        ];
        // 放在星球另一侧（z = -R），相机在 +Z 看向 -Z，射线先撞到星球正面
        const positions = [
            new Vector3(-spacing / 2, 0, -PLANET_RADIUS),
            new Vector3(spacing / 2, 0, -PLANET_RADIUS),
        ];
        const { bvh, beltPick } = scene(buildings, positions);
        const ray = downRay(0.2, 0);
        // 精确 BVH 与模糊拾取都必须返回 null
        expect(pickBuildingIndex(ray, bvh, beltPick)).toBeNull();
        expect(pickBeltIndex(ray, beltPick)).toBeNull();
    });

    it("非传送带建筑仍由精确 BVH 命中", () => {
        const buildings = [makeNonBelt(0, 0)];
        const { bvh, beltPick } = scene(buildings, [
            new Vector3(0, 0, PLANET_RADIUS),
        ]);
        expect(pickBuildingIndex(downRay(0, 0), bvh, beltPick)).toBe(0);
        // 非传送带不参与模糊拾取（超出 4.2 宽选择盒后直接是空地）
        expect(pickBuildingIndex(downRay(3, 0), bvh, beltPick)).toBeNull();
    });
});
