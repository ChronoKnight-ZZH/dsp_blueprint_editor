import {
    fromStr,
    toStr,
    EnergyExchangerMode,
    EnergyExchangerParameters,
    PowerGeneratorParameters,
    TankParameters,
} from "@/blueprint/parser";
import { CommandQueue } from "@/render/command";
import {
    CreateBuildingCommand,
    createBuilding,
    createEmptyBlueprint,
} from "@/blueprint/create";
import {
    SetTankIoCommand,
    SetRayReceiverProductCommand,
    SetEnergyExchangerModeCommand,
    RAY_RECEIVER_PHOTON_ID,
} from "@/blueprint/setBuildingMode";

/** 用 createEmptyBlueprint + createBuilding 造一个含指定建筑的可导出蓝图 */
function makeBlueprint(itemId: number) {
    const bp = createEmptyBlueprint();
    const building = createBuilding(itemId, 1, { x: 0, y: 0 }, 0);
    new CreateBuildingCommand(building).do(bp);
    return { bp, building };
}

describe("SetTankIoCommand", () => {
    test("do/undo 切换 output，silent 只 bump stateVersion", () => {
        const { bp, building } = makeBlueprint(2106);
        const p = building.parameters as TankParameters;
        // defaultParamsFor(2106) = { output: true, input: true }
        expect(p.output).toBe(true);

        const q = new CommandQueue(bp);
        const sv0 = q.stateVersion.value;
        const ev0 = q.execVersion.value;

        q.push(new SetTankIoCommand(building, "output", false));
        expect(p.output).toBe(false);
        expect(q.stateVersion.value).toBeGreaterThan(sv0);
        expect(q.execVersion.value).toBe(ev0); // silent

        q.undo();
        expect(p.output).toBe(true);
        expect(q.execVersion.value).toBe(ev0);

        q.redo();
        expect(p.output).toBe(false);
    });

    test("连续切换每次都在 stateVersion 上留痕（不合并），撤销逐步回退", () => {
        const { bp, building } = makeBlueprint(2106);
        const q = new CommandQueue(bp);
        const before = q.stateVersion.value;
        q.push(new SetTankIoCommand(building, "input", false));
        expect(q.stateVersion.value).toBe(before + 1);
        q.push(new SetTankIoCommand(building, "input", true));
        // 不合并：第二次点击也必须 bump，App 才会把蓝图代码标记为过期并重新生成
        expect(q.stateVersion.value).toBe(before + 2);
        expect((building.parameters as TankParameters).input).toBe(true);
        q.undo(); // 回到第二次之前
        expect((building.parameters as TankParameters).input).toBe(false);
        q.undo(); // 回到最初
        expect((building.parameters as TankParameters).input).toBe(true);
    });

    test("不同字段各自独立推进 stateVersion", () => {
        const { bp, building } = makeBlueprint(2106);
        const q = new CommandQueue(bp);
        q.push(new SetTankIoCommand(building, "output", false));
        const afterFirst = q.stateVersion.value;
        q.push(new SetTankIoCommand(building, "input", false));
        expect(q.stateVersion.value).toBe(afterFirst + 1);
    });

    test("round-trip：output=false 经 toStr→fromStr 保留", () => {
        const { bp, building } = makeBlueprint(2106);
        (building.parameters as TankParameters).output = false;
        const parsed = fromStr(toStr(bp));
        const b = parsed.buildings.find((x) => x.itemId === 2106)!;
        expect((b.parameters as TankParameters).output).toBe(false);
    });
});

describe("SetRayReceiverProductCommand", () => {
    test("do/undo 切换 productId（0 ↔ 临界光子），silent", () => {
        const { bp, building } = makeBlueprint(2208);
        const p = building.parameters as PowerGeneratorParameters;
        expect(p.productId).toBe(0);

        const q = new CommandQueue(bp);
        const sv0 = q.stateVersion.value;
        const ev0 = q.execVersion.value;

        q.push(new SetRayReceiverProductCommand(building, RAY_RECEIVER_PHOTON_ID));
        expect(p.productId).toBe(RAY_RECEIVER_PHOTON_ID);
        expect(q.stateVersion.value).toBeGreaterThan(sv0);
        expect(q.execVersion.value).toBe(ev0);

        q.undo();
        expect(p.productId).toBe(0);

        q.redo();
        expect(p.productId).toBe(RAY_RECEIVER_PHOTON_ID);
    });

    test("连续切换每次都在 stateVersion 上留痕（不合并），保证蓝图代码同步", () => {
        const { bp, building } = makeBlueprint(2208);
        const q = new CommandQueue(bp);
        const before = q.stateVersion.value;
        q.push(new SetRayReceiverProductCommand(building, RAY_RECEIVER_PHOTON_ID));
        expect(q.stateVersion.value).toBe(before + 1);
        q.push(new SetRayReceiverProductCommand(building, 0));
        expect(q.stateVersion.value).toBe(before + 2);
        expect(
            (building.parameters as PowerGeneratorParameters).productId
        ).toBe(0);
        q.undo(); // 回到第二次之前
        expect(
            (building.parameters as PowerGeneratorParameters).productId
        ).toBe(RAY_RECEIVER_PHOTON_ID);
    });

    test("round-trip：productId=临界光子 经 toStr→fromStr 保留", () => {
        const { bp, building } = makeBlueprint(2208);
        (building.parameters as PowerGeneratorParameters).productId =
            RAY_RECEIVER_PHOTON_ID;
        const parsed = fromStr(toStr(bp));
        const b = parsed.buildings.find((x) => x.itemId === 2208)!;
        expect((b.parameters as PowerGeneratorParameters).productId).toBe(
            RAY_RECEIVER_PHOTON_ID
        );
    });
});

describe("SetEnergyExchangerModeCommand", () => {
    test("do/undo 切换 mode（待机 ↔ 放电），非 silent（3D 换形态模型）", () => {
        const { bp, building } = makeBlueprint(2209);
        const p = building.parameters as EnergyExchangerParameters;
        expect(p.mode).toBe(EnergyExchangerMode.StandBy);

        const q = new CommandQueue(bp);
        const sv0 = q.stateVersion.value;
        const ev0 = q.execVersion.value;

        q.push(
            new SetEnergyExchangerModeCommand(building, EnergyExchangerMode.Discharge)
        );
        expect(p.mode).toBe(EnergyExchangerMode.Discharge);
        expect(q.stateVersion.value).toBeGreaterThan(sv0);
        // 模式决定渲染哪个 energy-exchanger-0/1/2，必须触发场景重建
        expect(q.execVersion.value).toBeGreaterThan(ev0);

        q.undo();
        expect(p.mode).toBe(EnergyExchangerMode.StandBy);

        q.redo();
        expect(p.mode).toBe(EnergyExchangerMode.Discharge);
    });

    test("连续切换每次都在 stateVersion 上留痕（不合并），保证蓝图代码同步", () => {
        const { bp, building } = makeBlueprint(2209);
        const q = new CommandQueue(bp);
        const before = q.stateVersion.value;
        q.push(
            new SetEnergyExchangerModeCommand(building, EnergyExchangerMode.Charge)
        );
        expect(q.stateVersion.value).toBe(before + 1);
        q.push(
            new SetEnergyExchangerModeCommand(building, EnergyExchangerMode.Discharge)
        );
        expect(q.stateVersion.value).toBe(before + 2);
        q.undo(); // 回到第二次之前
        expect(
            (building.parameters as EnergyExchangerParameters).mode
        ).toBe(EnergyExchangerMode.Charge);
        q.undo(); // 回到最初
        expect(
            (building.parameters as EnergyExchangerParameters).mode
        ).toBe(EnergyExchangerMode.StandBy);
    });

    test("round-trip：mode=充电 经 toStr→fromStr 保留", () => {
        const { bp, building } = makeBlueprint(2209);
        (building.parameters as EnergyExchangerParameters).mode =
            EnergyExchangerMode.Charge;
        const parsed = fromStr(toStr(bp));
        const b = parsed.buildings.find((x) => x.itemId === 2209)!;
        expect((b.parameters as EnergyExchangerParameters).mode).toBe(
            EnergyExchangerMode.Charge
        );
    });
});
