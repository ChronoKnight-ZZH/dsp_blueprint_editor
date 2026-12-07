import { findPosForAreas, calcBuildingTrans } from "@/planet/planet";
import type {
    BeltParameters,
    BlueprintArea,
    BlueprintBuilding,
} from "@/blueprint/parser";
import { createRenderDelta } from "@/blueprint/renderDelta";
import { RemoveBuildingCommand } from "@/blueprint/removeBuilding";
import { buildingMeta } from "@/data/building";
import { PLANET_RADIUS, PLANET_SEGMENT } from "@/planet/planetConstants";
import { applyRenderDelta, buildBuildings } from "@/lib/core/buildBuildings";

/**
 * `applyRenderDelta` 的行为约束（全局刷新优化 P1）。
 *
 * 只验证无 WebGL 也能确定性断言的部分：对象复用、实例数、模型引用与脏层判断。
 * 观感/帧率走浏览器冒烟，不在这里断言。
 */

beforeAll(() => {
    const g = globalThis as { document?: unknown };
    if (g.document === undefined) {
        g.document = { createElement: () => ({ width: 0, height: 0 }) };
    }
});

function area(): BlueprintArea {
    return {
        index: 0,
        parentIndex: -1,
        tropicAnchor: 0,
        areaSegments: 200,
        anchorLocalOffset: { x: 0, y: 0 },
        size: { x: 64, y: 64 },
    };
}

let nextIndex = 0;

function makeBuilding(
    overrides: Partial<BlueprintBuilding>
): BlueprintBuilding {
    return {
        index: nextIndex++,
        areaIndex: 0,
        localOffset: [
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 0 },
        ] as BlueprintBuilding["localOffset"],
        yaw: [0, 0] as BlueprintBuilding["yaw"],
        tilt: 0,
        itemId: 0,
        modelIndex: 0,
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

function beltBuilding(
    x: number,
    y: number,
    outputObjIdx = -1,
    count = 0
): BlueprintBuilding {
    return makeBuilding({
        localOffset: [
            { x, y, z: 0 },
            { x, y, z: 0 },
        ],
        yaw: [0, 0],
        itemId: 2001,
        modelIndex: 35,
        outputObjIdx,
        parameters: { iconId: 1101, count } as BeltParameters,
    });
}

function knownModelIndex(): number {
    const first = buildingMeta.keys().next();
    if (first.done === true) throw new Error("buildingMeta 为空");
    return first.value;
}

const SETTINGS = {
    showRealModels: false,
    texturesEnabled: false,
    maxInstancesPerModel: Infinity,
};

function build(buildings: BlueprintBuilding[]) {
    const pos = findPosForAreas([area()], PLANET_SEGMENT);
    const transforms = buildings.map((b) =>
        calcBuildingTrans(PLANET_RADIUS, pos, b)
    );
    const built = buildBuildings(transforms, buildings, {
        settings: SETTINGS,
        textureSink: {
            initTexture: () => undefined,
            copyTextureToTexture: () => undefined,
        },
        reapplyMaterials: false,
    });
    return { built, pos };
}

function transformsFor(
    buildings: BlueprintBuilding[],
    pos: ReturnType<typeof findPosForAreas>
) {
    return buildings.map((b) => calcBuildingTrans(PLANET_RADIUS, pos, b));
}

describe("applyRenderDelta · 删除建筑", () => {
    it("删除孤立建筑：只压缩盒层/图标层，传送带层保持原对象", () => {
        nextIndex = 0;
        const box = makeBuilding({
            localOffset: [
                { x: 5, y: 5, z: 0 },
                { x: 5, y: 5, z: 0 },
            ],
            itemId: 2303,
            modelIndex: knownModelIndex(),
        });
        const buildings = [box, beltBuilding(0, 0), beltBuilding(1, 0)];
        const { built, pos } = build(buildings);
        const all = built.buildings;
        const cargos = all.cargos;

        const data = {
            areas: [area()],
            buildings,
            reformData: null,
        } as never;
        const cmd = new RemoveBuildingCommand(0, data);
        cmd.do(data);
        const delta = cmd.getRenderDelta();
        expect(delta).not.toBeNull();
        expect(delta!.dirty.transport).toBe(false);

        const transforms = transformsFor(buildings, pos);
        const ok = applyRenderDelta(all, buildings, transforms, delta!);
        expect(ok).toBe(true);
        expect(all.modelRef).toHaveLength(2);
        expect(all.cargos).toBe(cargos);
    });

    it("删除传送带：传送带层整层重建，幸存建筑引用仍有效", () => {
        nextIndex = 0;
        const belt0 = beltBuilding(0, 0, 1);
        const belt1 = makeBuilding({
            localOffset: [
                { x: 1, y: 0, z: 0 },
                { x: 1, y: 0, z: 0 },
            ],
            itemId: 2001,
            modelIndex: 35,
            inputObjIdx: 0,
            parameters: { iconId: 1101, count: 0 } as BeltParameters,
        });
        const box = makeBuilding({
            localOffset: [
                { x: 5, y: 5, z: 0 },
                { x: 5, y: 5, z: 0 },
            ],
            itemId: 2303,
            modelIndex: knownModelIndex(),
        });
        const buildings = [belt0, belt1, box];
        const { built, pos } = build(buildings);
        const all = built.buildings;
        const cargos = all.cargos;

        const data = {
            areas: [area()],
            buildings,
            reformData: null,
        } as never;
        const cmd = new RemoveBuildingCommand(1, data);
        cmd.do(data);
        const delta = cmd.getRenderDelta();
        expect(delta).not.toBeNull();
        expect(delta!.dirty.transport).toBe(true);

        const transforms = transformsFor(buildings, pos);
        expect(applyRenderDelta(all, buildings, transforms, delta!)).toBe(true);
        // 删除只会减少轨迹数，容量足够时复用同一个 Cargos
        expect(all.cargos).toBe(cargos);
        expect(all.modelRef).toHaveLength(2);
        expect(all.modelRef[0]).toBeDefined();
        expect(all.modelRef[1]).toBeDefined();
    });

    it("有角标的传送带被删除时要求重建角标层", () => {
        nextIndex = 0;
        const buildings = [beltBuilding(0, 0, -1, 5)];
        const data = {
            areas: [area()],
            buildings,
            reformData: null,
        } as never;
        const cmd = new RemoveBuildingCommand(0, data);
        cmd.do(data);
        const delta = cmd.getRenderDelta();
        expect(delta).not.toBeNull();
        expect(delta!.dirty.subscripts).toBe(true);
        expect(delta!.dirty.transport).toBe(true);
    });

    it("新增建筑（added 非空）拒绝增量，让调用方整场重建", () => {
        nextIndex = 0;
        const buildings = [beltBuilding(0, 0)];
        const { built, pos } = build(buildings);
        const delta = createRenderDelta();
        delta.added.push(buildings[0]);
        expect(
            applyRenderDelta(
                built.buildings,
                buildings,
                transformsFor(buildings, pos),
                delta
            )
        ).toBe(false);
    });
});
