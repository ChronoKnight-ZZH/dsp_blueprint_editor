import {
    TAG_GRID_SIZE,
    availableTagCategories,
    findTagIcon,
    tagAtCell,
    tagCategories,
    tagIconsByCategory,
    tagIconsByKey,
    tagKeyOf,
} from "@/data/iconTags";

describe("文本图标码注册表", () => {
    it("8 个分类都有数据，顺序与游戏内选择器一致", () => {
        expect(tagCategories.map((c) => c.id)).toEqual([
            "signal",
            "vein",
            "item",
            "building",
            "recipe",
            "tech",
            "upgrade1",
            "upgrade2",
        ]);
        expect(availableTagCategories.map((c) => c.id)).toEqual(
            tagCategories.map((c) => c.id)
        );
    });

    it("分类条目数与数据表一致（配方只收有独立图片的项）", () => {
        const counts = Object.fromEntries(
            tagCategories.map((c) => [c.id, tagIconsByCategory[c.id].length])
        );
        expect(counts).toEqual({
            signal: 40,
            vein: 14,
            item: 112,
            building: 62,
            recipe: 14,
            tech: 109,
            upgrade1: 65,
            upgrade2: 135,
        });
    });

    it("每个分类内 key / cell 唯一，cell 落在 0～139", () => {
        for (const { id } of tagCategories) {
            const list = tagIconsByCategory[id];
            expect(new Set(list.map((e) => e.key)).size).toBe(list.length);
            expect(new Set(list.map((e) => e.cell)).size).toBe(list.length);
            for (const e of list) {
                expect(e.cell).toBeGreaterThanOrEqual(0);
                expect(e.cell).toBeLessThan(TAG_GRID_SIZE);
                expect(e.category).toBe(id);
            }
        }
    });

    it("完整码与键的转换保持反斜杠/分号语义", () => {
        expect(tagKeyOf("\\tiek;")).toBe("tiek");
        expect(tagKeyOf("tiek")).toBe("");
        expect(tagKeyOf("\\tiek")).toBe("");
        expect(tagKeyOf("\\tie k;")).toBe("");
    });

    it("按 key 查表，并支持 `-` 的图标 + 名称形式", () => {
        const hit = findTagIcon("tiek");
        expect(hit?.entry.iconId).toBe(1001);
        expect(hit?.includeName).toBe(false);

        const named = findTagIcon("tiek-");
        expect(named?.entry.key).toBe("tiek");
        expect(named?.includeName).toBe(true);

        expect(findTagIcon("not-exist")).toBeNull();
    });

    it("重复 tag 优先取物品图（配方复用物品码）", () => {
        const entry = tagIconsByKey.get("tieb");
        expect(entry?.category).toBe("item");
        expect(entry?.iconId).toBe(1101);
    });

    it("tagAtCell 与清单一致，越界返回 null", () => {
        const first = tagIconsByCategory.vein[0];
        expect(tagAtCell("vein", first.cell)).toBe(first);
        expect(tagAtCell("vein", -1)).toBeNull();
        expect(tagAtCell("vein", TAG_GRID_SIZE)).toBeNull();
    });

    it("图标 ID 能走现有 iconUrl 段（物品 / 矿脉 / 科技）", () => {
        expect(tagIconsByCategory.vein[0].iconId).toBeGreaterThanOrEqual(12000);
        expect(tagIconsByCategory.vein[0].iconId).toBeLessThan(13000);
        expect(tagIconsByCategory.tech[0].iconId).toBeGreaterThanOrEqual(40000);
    });
});
