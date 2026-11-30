import { CARGO_APPEARANCE_MAP } from "@/Animation/cargo-config";
import { CARGO_MATERIAL_MAP } from "@/data/cargoMaterialsData";
import { itemsMap } from "@/data/items";

const MATERIALS = new Set(["solid", "gas", "liquid", "metal", "other"]);

describe("货物材质表", () => {
    it("覆盖 itemsData 里登记过图标的全部物品", () => {
        for (const item of itemsMap.values()) {
            expect(CARGO_MATERIAL_MAP[item.id]).toBeDefined();
        }
    });

    it("颜色是合法的 0xRRGGBB，材质是已知类型", () => {
        for (const [id, entry] of Object.entries(CARGO_MATERIAL_MAP)) {
            expect(Number(id)).toBeGreaterThan(0);
            expect(Number.isInteger(entry.color)).toBe(true);
            expect(entry.color).toBeGreaterThanOrEqual(0);
            expect(entry.color).toBeLessThanOrEqual(0xffffff);
            expect(MATERIALS.has(entry.material)).toBe(true);
        }
    });

    it("关键货物与图鉴颜色表一致", () => {
        // 铁矿 / 水 / 煤
        expect(CARGO_MATERIAL_MAP[1001]).toEqual({
            color: 0x375d7c,
            material: "metal",
        });
        expect(CARGO_MATERIAL_MAP[1000]).toEqual({
            color: 0x4e656f,
            material: "liquid",
        });
        expect(CARGO_MATERIAL_MAP[1006]).toEqual({
            color: 0x222231,
            material: "solid",
        });
    });

    it("CARGO_APPEARANCE_MAP 由材质表生成，图标 ID 等于货物 ID", () => {
        for (const [id, entry] of Object.entries(CARGO_MATERIAL_MAP)) {
            const cargoId = Number(id);
            expect(CARGO_APPEARANCE_MAP[cargoId]).toEqual({
                icon: cargoId,
                color: entry.color,
                material: entry.material,
            });
        }
    });
});
