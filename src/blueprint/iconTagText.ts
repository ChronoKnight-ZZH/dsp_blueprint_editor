import { findTagIcon, TagIconEntry } from "@/data/iconTags";

/**
 * 蓝图文本里的内联图标 token 解析/序列化。
 *
 * 协议来自游戏：`\tag;` 是纯图标，`\tag-;` 是图标 + 名称。蓝图头部字段
 * （缩略图文字 / 作者 / 版本 / 属性 / 介绍）都是普通字符串，图标码本身
 * 含 `;`，所以任何按 `;` / `:` 的朴素切分都会把 token 截断。
 *
 * 这里只做纯文本处理，不碰 DOM，供输入组件、只读渲染和属性栏共用。
 */

/** 合法 token：反斜杠开头，内层不含反斜杠/分号/空白，分号结尾 */
const TOKEN_RE = /\\([^\\;\s]+);/gu;

export interface IconTagTextSegment {
    type: "text";
    text: string;
}

export interface IconTagIconSegment {
    type: "icon";
    /** 完整 token，含反斜杠与分号（未知图标原样保留） */
    raw: string;
    /** 内层，可能带结尾 `-` */
    inner: string;
    /** 注册表命中项；未命中为 null，渲染时回退成原文 */
    entry: TagIconEntry | null;
    includeName: boolean;
}

export type IconTagSegment = IconTagTextSegment | IconTagIconSegment;

interface TokenRange {
    start: number;
    end: number;
}

function tokenRanges(text: string): TokenRange[] {
    const ranges: TokenRange[] = [];
    for (const m of text.matchAll(TOKEN_RE)) {
        const start = m.index!;
        ranges.push({ start, end: start + m[0].length });
    }
    return ranges;
}

/** 把文本切成普通文本与图标节点；未知 tag 也保留为图标节点（entry=null） */
export function parseIconTagText(text: string): IconTagSegment[] {
    const segments: IconTagSegment[] = [];
    let last = 0;
    for (const m of text.matchAll(TOKEN_RE)) {
        const start = m.index!;
        if (start > last)
            segments.push({ type: "text", text: text.slice(last, start) });
        const inner = m[1];
        const hit = findTagIcon(inner);
        segments.push({
            type: "icon",
            raw: m[0],
            inner,
            entry: hit?.entry ?? null,
            includeName: hit?.includeName ?? inner.endsWith("-"),
        });
        last = start + m[0].length;
    }
    if (last < text.length)
        segments.push({ type: "text", text: text.slice(last) });
    return segments;
}

/** 分段还原成原始字符串；不认识的 token 用 raw 原样写回 */
export function serializeIconTagText(segments: IconTagSegment[]): string {
    return segments
        .map((s) => (s.type === "text" ? s.text : s.raw))
        .join("");
}

/**
 * 按「显示字符数」截断，但绝不在图标码中间切。
 *
 * 图标按 1 个字符计；带名称形式按 1 + 名称长度计。用于缩略图文字的
 * `title` 兜底（视觉截断仍交给 CSS）。
 */
export function truncateIconTagText(text: string, max: number): string {
    if (max <= 0) return "";
    let used = 0;
    let out = "";
    for (const seg of parseIconTagText(text)) {
        if (seg.type === "text") {
            const room = max - used;
            if (seg.text.length <= room) {
                out += seg.text;
                used += seg.text.length;
                continue;
            }
            out += seg.text.slice(0, Math.max(0, room));
            return out + "…";
        }
        const cost = seg.entry && seg.includeName ? 1 + seg.entry.name.length : 1;
        if (used + cost > max) return out + "…";
        out += seg.raw;
        used += cost;
    }
    return out;
}

/** 在 token 之外切分（`;` 用于属性项，`:` 用于名称/内容） */
function splitOutsideTokens(text: string, separator: string): string[] {
    const ranges = tokenRanges(text);
    const parts: string[] = [];
    let start = 0;
    let r = 0;
    for (let i = 0; i < text.length; i++) {
        while (r < ranges.length && i >= ranges[r].end) r++;
        const inside = r < ranges.length && i >= ranges[r].start;
        if (inside) {
            i = ranges[r].end - 1;
            continue;
        }
        if (text[i] === separator) {
            parts.push(text.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(text.slice(start));
    return parts;
}

export interface PropertyPair {
    name: string;
    value: string;
}

/**
 * 解析 `名称:内容;名称:内容;`。
 *
 * 属性内容里可以出现图标 token（`\tiek;`），其中的 `;` 不是分隔符；
 * 名称里也允许 token。空项忽略，未编辑时调用方不要重建原文。
 */
export function parseProperties(raw: string): PropertyPair[] {
    if (!raw) return [];
    return splitOutsideTokens(raw, ";")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .map((s) => {
            const [name, ...rest] = splitOutsideTokens(s, ":");
            if (rest.length === 0) return { name: s, value: "" };
            return { name, value: rest.join(":") };
        });
}

/** 与 parser.ts 的存储格式保持一致：`名称:内容;` 连续拼接 */
export function buildProperties(pairs: PropertyPair[]): string {
    return pairs.map((p) => `${p.name}:${p.value};`).join("");
}

/**
 * 判断字符串里是否有未闭合/非法 token 片段。
 *
 * 输入框粘贴文本时用来提示，而不是静默吞掉；当前先保留能力，UI 暂不强提示。
 */
export function hasIconTag(text: string): boolean {
    return /\\([^\\;\s]+);/u.test(text);
}
