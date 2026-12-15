import {
    buildProperties,
    parseIconTagText,
    parseProperties,
    serializeIconTagText,
    truncateIconTagText,
} from "@/blueprint/iconTagText";

describe("文本图标 token 解析", () => {
    it("拆出文本与图标，并保留完整原始码", () => {
        const segs = parseIconTagText("前\\tiek;后");
        expect(segs).toHaveLength(3);
        expect(segs[0]).toEqual({ type: "text", text: "前" });
        expect(segs[1].type).toBe("icon");
        if (segs[1].type === "icon") {
            expect(segs[1].raw).toBe("\\tiek;");
            expect(segs[1].entry?.key).toBe("tiek");
            expect(segs[1].includeName).toBe(false);
        }
        expect(segs[2]).toEqual({ type: "text", text: "后" });
    });

    it("支持 `-` 的图标 + 名称形式", () => {
        const seg = parseIconTagText("\\tiek-;")[0];
        expect(seg.type).toBe("icon");
        if (seg.type === "icon") {
            expect(seg.includeName).toBe(true);
            expect(seg.raw).toBe("\\tiek-;");
            expect(seg.entry?.name).toBe("铁矿");
        }
    });

    it("未知 tag 保留原样，序列化可 round-trip", () => {
        const text = "a\\unknown_tag;b\\tiek;c";
        const segs = parseIconTagText(text);
        const icon = segs.find((s) => s.type === "icon");
        expect(icon && icon.type === "icon" ? icon.entry : null).toBeNull();
        expect(serializeIconTagText(segs)).toBe(text);
    });

    it("非法片段（缺分号/含空白）按普通文本处理", () => {
        for (const text of ["\\tiek", "\\tie k;"]) {
            expect(parseIconTagText(text)).toEqual([{ type: "text", text }]);
        }
    });
});

describe("属性字符串解析", () => {
    it("按 token 之外的 `;` 与 `:` 切分", () => {
        const raw = "名称:\\tiek;内容;作者:foo\\tiek-;bar;";
        expect(parseProperties(raw)).toEqual([
            { name: "名称", value: "\\tiek;内容" },
            { name: "作者", value: "foo\\tiek-;bar" },
        ]);
    });

    it("没有冒号的项保留为名称、内容为空", () => {
        expect(parseProperties("只有名称;")).toEqual([
            { name: "只有名称", value: "" },
        ]);
    });

    it("空字符串 / 空项返回空列表", () => {
        expect(parseProperties("")).toEqual([]);
        expect(parseProperties(";;;")).toEqual([]);
    });

    it("重建后再次解析结果一致，且格式为 `名称:内容;`", () => {
        const pairs = [
            { name: "\\tiek;金属", value: "铁\\tongk;" },
            { name: "作者", value: "a:b" },
        ];
        const raw = buildProperties(pairs);
        expect(raw).toBe("\\tiek;金属:铁\\tongk;;作者:a:b;");
        expect(parseProperties(raw)).toEqual(pairs);
    });
});

describe("截断", () => {
    it("不在图标码中间截断", () => {
        const text = "abc\\tiek;def";
        expect(truncateIconTagText(text, 3)).toBe("abc…");
        expect(truncateIconTagText(text, 4)).toBe("abc\\tiek;…");
        expect(truncateIconTagText(text, 100)).toBe(text);
    });
});
