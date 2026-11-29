import {
    buildBeltLine,
    CreateBeltLineCommand,
    splitBeltPathToBands,
} from "@/blueprint/beltLine";
import {
    createBuilding,
    createEmptyBlueprint,
    CreateBuildingCommand,
} from "@/blueprint/create";
import {
    areaGridSize,
    canvasBandArea,
    canvasTargetAt,
    ensureCanvasArea,
    localToAbs,
    materializeCanvasTarget,
} from "@/blueprint/globe";
import type { AreaGridOrigin } from "@/blueprint/globe";
import { bandSpan, findPosForAreas } from "@/planet/planet";
import { normalizeBlueprintAreas } from "@/blueprint/area";
import type { BlueprintData } from "@/blueprint/parser";

/**
 * 跨带传送带（游戏样本：一条带链从赤道带一直铺进北半球 160 段带）。
 *
 * 旧版编辑器在带边界把路径截断（`clipBeltPath`）；现在路径按纬度带拆组：
 * 每个节点落到自己所在带的区域里（坐标换算到该带局部系），链上的
 * `outputObjIdx` 按建筑全局 index 跨区域引用 —— 与游戏导出的跨带蓝图一致。
 */

/** 编辑器提交跨带路径的完整流程（与 BlueprintEditor 的 `commitBeltGroups` 同一套） */
function commitLikeEditor(
    bp: BlueprintData,
    belts: ReturnType<typeof buildBeltLine>,
    startOrigin: AreaGridOrigin,
    startAreaIndex = 0
) {
    // 第一遍：虚拟原点拆出涉及的带，逐带补建区域（画布扩张）
    const pos0 = findPosForAreas(bp.areas);
    const planned = splitBeltPathToBands(
        belts,
        startOrigin,
        startAreaIndex,
        (band) => canvasBandArea(bp, pos0, band)
    );
    for (const group of planned) {
        if (group.areaIndex < 0) ensureCanvasArea(bp, group.band);
    }
    // 第二遍：补建后的真实原点重新拆组
    const pos = findPosForAreas(bp.areas);
    const groups = splitBeltPathToBands(belts, startOrigin, startAreaIndex, (band) => {
        const hit = canvasBandArea(bp, pos, band);
        return hit.areaIndex >= 0 ? hit : null;
    });
    expect(groups.some((g) => g.areaIndex < 0)).toBe(false);
    const flattened = groups.flatMap((g) => g.belts);
    const areaAssignments = groups.flatMap((g) => g.belts.map(() => g.areaIndex));
    const origins: (AreaGridOrigin | undefined)[] = [];
    for (const group of groups) origins[group.areaIndex] = group.origin;
    return { groups, flattened, areaAssignments, origins };
}

/** 游戏成立的结构约束（同 globalCanvas.spec 的 expectGameValid） */
function expectGameValid(bp: BlueprintData) {
    const pos = findPosForAreas(bp.areas);
    for (let i = 0; i < bp.areas.length; i++) {
        const area = bp.areas[i];
        const origin = pos.areas[i];
        expect(origin).toBeDefined();
        if (area.parentIndex >= 0) {
            expect(area.anchorLocalOffset.y).not.toBe(0);
            expect(area.areaSegments).toBeLessThan(
                bp.areas[area.parentIndex].areaSegments
            );
        }
    }
    for (const b of bp.buildings) {
        const area = bp.areas[b.areaIndex];
        const turn = areaGridSize(area.areaSegments);
        for (const p of b.localOffset) {
            expect(p.y).toBeGreaterThanOrEqual(0);
            expect(p.y).toBeLessThan(area.size.y);
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.x).toBeLessThan(turn);
        }
    }
}

const EQUATOR_ORIGIN: AreaGridOrigin = { latitude: -80, longitude: 0, segment: 200 };

describe("跨带传送带：路径按纬度带拆组", () => {
    test("latFirst 纵向路径跨赤道带 → 160 段带：节点各归各带、链路跨区域连续", () => {
        const bp = createEmptyBlueprint();
        // A 点在赤道带第 5 列、行 78；B 点在 160 段带行 84（起点带局部 y=158..164）
        const belts = buildBeltLine(
            2001,
            35,
            { x: 5, y: 158 },
            { x: 5, y: 164 },
            0,
            "latFirst",
            null,
            null,
            1000
        );
        expect(belts.length).toBe(7);

        const { groups, flattened, areaAssignments, origins } = commitLikeEditor(
            bp,
            belts,
            EQUATOR_ORIGIN
        );
        // 两条带：赤道带（行 78..80）+ 北 160 段带（行 81..84）
        expect(groups.length).toBe(2);
        expect(groups[0].band.segment).toBe(200);
        expect(groups[0].belts.length).toBe(3);
        expect(groups[1].band.segment).toBe(160);
        expect(groups[1].belts.length).toBe(4);

        const cmd = new CreateBeltLineCommand(
            flattened,
            null,
            null,
            0,
            1000,
            null,
            { areaAssignments, origins }
        );
        cmd.do(bp);
        expect(bp.buildings.length).toBe(7);
        // 区域指派：前 3 格赤道带区域，后 4 格 160 段带区域
        expect(areaAssignments).toEqual([0, 0, 0, 1, 1, 1, 1]);
        flattened.forEach((b, i) => expect(b.areaIndex).toBe(areaAssignments[i]));
        // 160 段带区域是整带高度，跨带节点 y 都在区域里
        expect(bp.areas[1].size.y).toBe(bandSpan(groups[1].band));
        for (const b of flattened.slice(3)) {
            expect(b.localOffset[0].y).toBeGreaterThanOrEqual(0);
            expect(b.localOffset[0].y).toBeLessThan(bp.areas[1].size.y);
        }
        // 跨区域链路完整：边界两侧的末格/首格靠 outputObjIdx 全局 index 引用
        for (let i = 0; i < flattened.length - 1; i++)
            expect(flattened[i].outputObjIdx).toBe(flattened[i + 1].index);
        expect(flattened[6].outputObjIdx).toBe(-1);
        expectGameValid(bp);

        // 物理位置：行一格不动；整格节点吸附到 160 段带格点（5*0.8=4，经度精确重合）
        const pos = findPosForAreas(bp.areas);
        const absList = flattened.map((b) =>
            localToAbs(pos.areas[b.areaIndex], b.localOffset[0])
        );
        expect(absList[2].row).toBe(80);
        expect(absList[3].row).toBe(81);
        expect(absList[6].row).toBe(84);
        expect(absList[3].lonFrac).toBeCloseTo(5 / 1000, 9);
        expect(absList[3].lonFrac).toBeCloseTo(4 / 800, 9);

        // 一次撤销移除整条跨带链路，各区域宽度还原
        cmd.undo(bp);
        expect(bp.buildings.length).toBe(0);
        expect(bp.areas[0].size.x).toBe(10);
        expect(bp.areas[1].size.x).toBe(1);
    });

    test("经向不对齐的列：整格节点吸附到新带最近格点，偏移 ≤ 半个目标格", () => {
        const bp = createEmptyBlueprint();
        // 赤道第 3 列 → 160 段带 3*0.8=2.4 → 吸附到 2（与游戏跨带样本同款写法）
        const belts = buildBeltLine(
            2001,
            35,
            { x: 3, y: 158 },
            { x: 3, y: 163 },
            0,
            "latFirst",
            null,
            null,
            1000
        );
        const { flattened, areaAssignments, origins } = commitLikeEditor(
            bp,
            belts,
            EQUATOR_ORIGIN
        );
        const cmd = new CreateBeltLineCommand(
            flattened,
            null,
            null,
            0,
            1000,
            null,
            { areaAssignments, origins }
        );
        cmd.do(bp);
        const pos = findPosForAreas(bp.areas);
        const cross = flattened[3]; // 行 81，第一格跨带节点
        expect(cross.localOffset[0].x).toBe(2);
        const abs = localToAbs(pos.areas[1], cross.localOffset[0]);
        expect(abs.row).toBe(81);
        // 160 局部 x=2：物理经度 2/800=0.0025，与原 3/1000=0.003 差半格以内
        expect(abs.lonFrac).toBeCloseTo(2 / 800, 9);
        expectGameValid(bp);
    });

    test("straight 自由角度跨带：分数节点保留分数，物理位置一格不动", () => {
        const bp = createEmptyBlueprint();
        const belts = buildBeltLine(
            2001,
            35,
            { x: 5, y: 158 },
            { x: 9, y: 164 },
            0,
            "straight",
            null,
            null,
            1000
        );
        const { flattened, areaAssignments, origins } = commitLikeEditor(
            bp,
            belts,
            EQUATOR_ORIGIN
        );
        const cmd = new CreateBeltLineCommand(
            flattened,
            null,
            null,
            0,
            1000,
            null,
            { areaAssignments, origins }
        );
        cmd.do(bp);
        expectGameValid(bp);
        // 拆带后绝对位置与拆带前一致：分数节点精确相等；
        // 整格端点允许吸附偏移（≤ 半个 160 段带格 = 0.5/800）
        const pos = findPosForAreas(bp.areas);
        flattened.forEach((b, i) => {
            const absNew = localToAbs(pos.areas[b.areaIndex], b.localOffset[0]);
            const absOld = localToAbs(EQUATOR_ORIGIN, belts[i].localOffset[0]);
            expect(absNew.row).toBeCloseTo(absOld.row, 6);
            const src = belts[i].localOffset[0];
            const fractional =
                Math.abs(src.x - Math.round(src.x)) > 1e-4 ||
                Math.abs(src.y - Math.round(src.y)) > 1e-4;
            if (fractional) expect(absNew.lonFrac).toBeCloseTo(absOld.lonFrac, 6);
            else
                expect(
                    Math.abs(
                        (((absNew.lonFrac - absOld.lonFrac + 0.5) % 1) + 1) % 1 - 0.5
                    )
                ).toBeLessThanOrEqual(0.5 / 800);
        });
    });

    test("跨带汇入：新线路末格接到另一条带上的已建传送带，目标原线路不动", () => {
        const bp = createEmptyBlueprint();
        // 先铺一条跨带链（目标：160 段带行 84 的末格，160 帧内 x=4）
        const first = buildBeltLine(
            2001,
            35,
            { x: 5, y: 158 },
            { x: 5, y: 164 },
            0,
            "latFirst",
            null,
            null,
            1000
        );
        const firstSplit = commitLikeEditor(bp, first, EQUATOR_ORIGIN);
        new CreateBeltLineCommand(firstSplit.flattened, null, null, 0, 1000, null, {
            areaAssignments: firstSplit.areaAssignments,
            origins: firstSplit.origins,
        }).do(bp);
        const target = bp.buildings[6]; // 行 84，160 段带内
        expect(target.areaIndex).toBe(1);
        const beforeCount = bp.buildings.length;

        // 编辑器汇入做法：铺到目标格后丢弃目标格本身（末格停在目标旁边）。
        // 走 lonFirst 从东侧绕开第一列（避免撞上目标所在线路的占用格）：
        // 先纵走到行 84，再横走到目标列
        const pos = findPosForAreas(bp.areas);
        const targetAbs = localToAbs(pos.areas[1], target.localOffset[0]);
        const targetInStart = {
            x: (targetAbs.lonFrac * 1000) % 1000,
            y: targetAbs.row + 80,
        };
        const mergePath = buildBeltLine(
            2001,
            35,
            { x: 7, y: 156 },
            targetInStart,
            0,
            "lonFirst",
            null,
            null,
            1000
        ).slice(0, -1);
        const mergeSplit = commitLikeEditor(bp, mergePath, EQUATOR_ORIGIN);
        const cmd = new CreateBeltLineCommand(
            mergeSplit.flattened,
            null,
            null,
            0,
            1000,
            target,
            {
                areaAssignments: mergeSplit.areaAssignments,
                origins: mergeSplit.origins,
            }
        );
        cmd.do(bp);
        expect(cmd.merged).toBe(true);
        expect(bp.buildings.length).toBe(beforeCount + mergeSplit.flattened.length);
        // 末格跨区域汇入目标；目标自身的上下游完全不动
        const last = mergeSplit.flattened[mergeSplit.flattened.length - 1];
        expect(last.areaIndex).toBe(1);
        expect(last.outputObjIdx).toBe(target.index);
        expect(target.outputObjIdx).toBe(-1);
        expectGameValid(bp);

        // 撤销：只移除新线路，目标链保持
        cmd.undo(bp);
        expect(bp.buildings.length).toBe(beforeCount);
        expect(target.outputObjIdx).toBe(-1);
    });

    test("导出：多带传送带收缩成游戏惯例区域后物理位置不变", () => {
        const bp = createEmptyBlueprint();
        const belts = buildBeltLine(
            2001,
            35,
            { x: 5, y: 158 },
            { x: 5, y: 164 },
            0,
            "latFirst",
            null,
            null,
            1000
        );
        const { flattened, areaAssignments, origins } = commitLikeEditor(
            bp,
            belts,
            EQUATOR_ORIGIN
        );
        new CreateBeltLineCommand(flattened, null, null, 0, 1000, null, {
            areaAssignments,
            origins,
        }).do(bp);
        // 补一个赤道带普通建筑（与参考蓝图一致），让导出稳定走多带路径
        const equatorTarget = canvasTargetAt(bp, findPosForAreas(bp.areas), 60, 6)!;
        const placed = materializeCanvasTarget(bp, equatorTarget);
        new CreateBuildingCommand(
            createBuilding(
                2301,
                0,
                { x: Math.floor(placed.x), y: Math.floor(placed.y) },
                0
            ),
            placed.areaIndex
        ).do(bp);

        const out = normalizeBlueprintAreas(bp);
        expectGameValid(out);
        // 拆带前后物理位置一致（行精确；经向整格吸附允许 ≤ 半个 160 带格）
        const posBefore = findPosForAreas(bp.areas);
        const posAfter = findPosForAreas(out.areas);
        expect(out.buildings.length).toBe(bp.buildings.length);
        out.buildings.forEach((b, i) => {
            const oldB = bp.buildings[i];
            const absOld = localToAbs(posBefore.areas[oldB.areaIndex], oldB.localOffset[0]);
            const absNew = localToAbs(posAfter.areas[b.areaIndex], b.localOffset[0]);
            expect(absNew.row).toBeCloseTo(absOld.row, 6);
            let dLon = absNew.lonFrac - absOld.lonFrac;
            dLon = ((((dLon + 0.5) % 1) + 1) % 1) - 0.5;
            expect(Math.abs(dLon)).toBeLessThanOrEqual(0.5 / 800);
        });
        // 传送带节点仍分属两条带的区域（赤道带 + 160 段带）
        const segments = new Set(
            out.buildings
                .filter((b) => b.itemId === 2001)
                .map((b) => out.areas[b.areaIndex].areaSegments)
        );
        expect([...segments].sort((a, z) => z - a)).toEqual([200, 160]);
    });

    test("越出星球行范围的路径仍按边界截断", () => {
        // 起点 = 160 段带画布原点（行 81）；路径从行 130（带北边界）铺到行 140（越出星球）
        const belts = buildBeltLine(
            2001,
            35,
            { x: 5, y: 49 },
            { x: 5, y: 59 },
            0,
            "latFirst",
            null,
            null,
            800
        );
        const groups = splitBeltPathToBands(
            belts,
            { latitude: 81, longitude: 0, segment: 160 },
            0,
            () => null
        );
        // 行 131 起越出星球 → 该格及其后全部丢弃，只剩行 130 一格
        expect(groups.length).toBe(1);
        expect(groups[0].belts.length).toBe(1);
        expect(groups[0].belts[0].localOffset[0].y).toBe(49);
    });
});
