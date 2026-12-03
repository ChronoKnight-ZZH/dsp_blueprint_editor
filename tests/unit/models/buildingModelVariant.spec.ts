import type { BlueprintBuilding } from "@/blueprint/parser";
import { EnergyExchangerMode } from "@/blueprint/parser";
import {
    ENERGY_EXCHANGER_ITEM_ID,
    buildingModelVariant,
    resolveBuildingModel,
} from "@/models/buildingModel";

/** 只填 variant 判定需要的字段，其余与运行时无关 */
function building(
    itemId: number,
    mode: number | null | undefined
): BlueprintBuilding {
    return {
        itemId,
        parameters: mode === null || mode === undefined ? null : { mode },
    } as unknown as BlueprintBuilding;
}

describe("能量枢纽按模式换模型 buildingModelVariant", () => {
    it("三个模式分别映射到 energy-exchanger-0/1/2", () => {
        expect(buildingModelVariant(building(ENERGY_EXCHANGER_ITEM_ID, EnergyExchangerMode.Charge))).toBe(
            "energy-exchanger-0"
        );
        expect(buildingModelVariant(building(ENERGY_EXCHANGER_ITEM_ID, EnergyExchangerMode.StandBy))).toBe(
            "energy-exchanger-1"
        );
        expect(buildingModelVariant(building(ENERGY_EXCHANGER_ITEM_ID, EnergyExchangerMode.Discharge))).toBe(
            "energy-exchanger-2"
        );
    });

    it("其它建筑不换模型", () => {
        expect(buildingModelVariant(building(2302, EnergyExchangerMode.Charge))).toBeNull();
    });

    it("参数缺失或模式无法识别时回退默认模型", () => {
        expect(buildingModelVariant(building(ENERGY_EXCHANGER_ITEM_ID, null))).toBeNull();
        expect(buildingModelVariant(building(ENERGY_EXCHANGER_ITEM_ID, 7))).toBeNull();
    });

    it("解析结果带形态名，且不影响默认模型", () => {
        const variant = resolveBuildingModel(45, "energy-exchanger-1");
        expect(variant.glbName).toBe("energy-exchanger-1");

        const fallback = resolveBuildingModel(45);
        expect(fallback.glbName).toBe("energy-exchanger");
    });
});
