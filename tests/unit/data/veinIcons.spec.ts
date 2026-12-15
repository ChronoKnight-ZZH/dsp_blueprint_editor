import fs from "fs";
import path from "path";
import { iconUrl } from "@/data/icons";
import { vein } from "@/data/veinData";
import { veinsMap } from "@/data/veins";

/** 数据表的 icon 字段直接映射到 src/assets/icons/vein/<icon>.png */
const VEIN_ICON_DIR = path.resolve(
    __dirname,
    "../../../src/assets/icons/vein"
);

describe("矿脉图标数据表", () => {
    it("条目数与图标 ID 段对齐 icons.tsv（统一ID 12001 起）", () => {
        expect(vein).toHaveLength(14);
        expect(vein.map((v) => v.id)).toEqual([
            12001, 12002, 12003, 12004, 12005, 12006, 12007,
            12008, 12009, 12010, 12011, 12012, 12013, 12014,
        ]);
    });

    it("id / tag / icon 唯一，且 category 固定为 vein", () => {
        expect(new Set(vein.map((v) => v.id)).size).toBe(vein.length);
        expect(new Set(vein.map((v) => v.tag)).size).toBe(vein.length);
        expect(new Set(vein.map((v) => v.icon)).size).toBe(vein.length);
        for (const v of vein) expect(v.category).toBe("vein");
    });

    it("图标码保留反斜杠与分号（蓝图里是纯文本 token）", () => {
        for (const v of vein) {
            expect(v.tag.startsWith("\\")).toBe(true);
            expect(v.tag.endsWith(";")).toBe(true);
        }
    });

    it("每条数据都能在 src/assets/icons/vein 找到对应图片", () => {
        for (const v of vein) {
            expect(
                fs.existsSync(path.join(VEIN_ICON_DIR, `${v.icon}.png`))
            ).toBe(true);
        }
    });

    it("veinsMap 与数据表一致，iconUrl 能解析 12000 段", async () => {
        for (const v of vein) expect(veinsMap.get(v.id)).toBe(v);
        await expect(iconUrl(12001)).resolves.toContain("iron-vein");
    });
});
