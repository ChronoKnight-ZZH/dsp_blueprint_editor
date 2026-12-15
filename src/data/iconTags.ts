import { items } from "./itemsData";
import { recipes } from "./recipesData";
import { signal } from "./signalIconsData";
import { tech } from "./techIconsData";
import { vein } from "./veinData";

/**
 * 文本图标码注册表。
 *
 * 「蓝图信息」里的文字字段可以用 `\tag;`（纯图标）或 `\tag-;`（图标 + 名称）
 * 内联图标。本文件把各图标数据表收敛成一份统一清单，供输入框、只读渲染和
 * 图标选择器共用：
 * - `key` 去掉反斜杠与分号，作为解析/查表的键；
 * - `tag` 保留完整码，插入文本时原样写回（蓝图是纯文本，字节级 round-trip）；
 * - `cell` 是选择器 14×10 网格里的位置，按数据表顺序回填，保证同分类内不重叠。
 *
 * 选择器只需要「有独立图」的分类：配方表里大量 tag 与物品 tag 重复且没有
 * 独立图片（`icon` 为空），它们走物品图标即可，因此配方分类只收 `icon` 非空项。
 */

export const TAG_GRID_COLUMNS = 14;
export const TAG_GRID_ROWS = 10;
export const TAG_GRID_SIZE = TAG_GRID_COLUMNS * TAG_GRID_ROWS;

export type TagCategory =
    | "signal"
    | "vein"
    | "item"
    | "building"
    | "recipe"
    | "tech"
    | "upgrade1"
    | "upgrade2";

export interface TagIconEntry {
    /** 解析用的键：`\tiek;` → `tiek` */
    key: string;
    /** 完整图标码，含反斜杠与分号 */
    tag: string;
    /** 显示名（数据表原文，展示时再走 i18n） */
    name: string;
    category: TagCategory;
    /** 数值图标 ID，交给 `iconUrl()` 解析 */
    iconId: number;
    /** 选择器网格位置 0～139 */
    cell: number;
}

export interface TagCategoryInfo {
    id: TagCategory;
    /** i18n key */
    label: string;
    /** `src/assets/icons/ui/` 下的分类图标文件名 */
    uiIcon: string;
}

/** 参考游戏内图标选择器的分类顺序 */
export const tagCategories: TagCategoryInfo[] = [
    { id: "signal", label: "信号", uiIcon: "ui-warning-icon.png" },
    { id: "vein", label: "矿脉", uiIcon: "ui-vein-icon-256.png" },
    { id: "item", label: "物品", uiIcon: "ui-component-icon.png" },
    { id: "building", label: "建筑", uiIcon: "ui-factory-icon.png" },
    { id: "recipe", label: "配方", uiIcon: "ui-select-recipe.png" },
    { id: "tech", label: "科技", uiIcon: "ui-tech-icon.png" },
    { id: "upgrade1", label: "升级 I", uiIcon: "ui-upgrade-icon.png" },
    { id: "upgrade2", label: "升级 II", uiIcon: "ui-upgrade-icon.png" },
];

/** `\tiek;` → `tiek`；不合法时返回空串 */
export function tagKeyOf(tag: string): string {
    const m = /^\\([^\\;\s]+);$/u.exec(tag);
    return m ? m[1] : "";
}

function makeEntry(
    tag: string,
    name: string,
    category: TagCategory,
    iconId: number
): TagIconEntry | null {
    const key = tagKeyOf(tag);
    if (!key) return null;
    return { key, tag, name, category, iconId, cell: 0 };
}

/** 同一分类内按数据表顺序去重（科技表里有少量重复 tag） */
function dedupe(entries: TagIconEntry[]): TagIconEntry[] {
    const seen = new Set<string>();
    return entries.filter((e) => {
        if (seen.has(e.key)) return false;
        seen.add(e.key);
        return true;
    });
}

function placeCells(entries: TagIconEntry[], preferred: number[]) {
    const used = new Set<number>();
    entries.forEach((entry, i) => {
        const p = preferred[i];
        if (p >= 0 && p < TAG_GRID_SIZE && !used.has(p)) {
            entry.cell = p;
            used.add(p);
            return;
        }
        for (let c = 0; c < TAG_GRID_SIZE; c++) {
            if (!used.has(c)) {
                entry.cell = c;
                used.add(c);
                return;
            }
        }
        // 数据量超过网格容量（当前最多 162 项，分类已拆到 140 以内）；
        // 真溢出时保持 0，至少不会越界。
        entry.cell = 0;
    });
}

function itemEntries(category: "item" | "building") {
    const list = items.filter((i) => i.category === category && i.tag);
    const entries = list
        .map((i) => makeEntry(i.tag, i.name, category, i.id))
        .filter((e): e is TagIconEntry => e !== null);
    placeCells(
        entries,
        list.map((i) => (i.grid[1] - 1) * TAG_GRID_COLUMNS + i.grid[2] - 1)
    );
    return dedupe(entries);
}

function signalEntries() {
    const list = signal.filter((s) => s.tag);
    const entries = list
        .map((s) => makeEntry(s.tag, s.name, "signal", s.id))
        .filter((e): e is TagIconEntry => e !== null);
    placeCells(
        entries,
        list.map((s) => (s.gridPos[0] - 1) * TAG_GRID_COLUMNS + s.gridPos[1])
    );
    return dedupe(entries);
}

function veinEntries() {
    const entries = vein
        .map((v) => makeEntry(v.tag, v.name, "vein", v.id))
        .filter((e): e is TagIconEntry => e !== null);
    placeCells(
        entries,
        entries.map((_, i) => i)
    );
    return dedupe(entries);
}

function recipeEntries() {
    const list = recipes.filter((r) => r.tag && r.icon);
    const entries = list
        .map((r) => makeEntry(r.tag, r.name, "recipe", r.id + 20000))
        .filter((e): e is TagIconEntry => e !== null);
    placeCells(
        entries,
        list.map((r) => (r.grid[1] - 1) * TAG_GRID_COLUMNS + r.grid[2] - 1)
    );
    return dedupe(entries);
}

function techEntries(category: "tech" | "upgrade1" | "upgrade2") {
    const list = tech.filter(
        (t) =>
            t.tag &&
            (category === "tech"
                ? t.id < 2000
                : category === "upgrade1"
                ? t.id >= 2000 && t.id < 3000
                : t.id >= 3000)
    );
    const entries = list
        .map((t) => makeEntry(t.tag!, t.name ?? t.tag!, category, t.id + 40000))
        .filter((e): e is TagIconEntry => e !== null);
    placeCells(
        entries,
        entries.map((_, i) => i)
    );
    return dedupe(entries);
}

/** 各分类的图标清单（选择器直接消费） */
export const tagIconsByCategory: Record<TagCategory, TagIconEntry[]> = {
    signal: signalEntries(),
    vein: veinEntries(),
    item: itemEntries("item"),
    building: itemEntries("building"),
    recipe: recipeEntries(),
    tech: techEntries("tech"),
    upgrade1: techEntries("upgrade1"),
    upgrade2: techEntries("upgrade2"),
};

/**
 * 解析键 → 图标。
 *
 * 数据表之间存在重复 tag（配方复用物品码、科技表少量重复），这里按
 * 「物品/建筑 → 信号/矿脉 → 科技 → 配方」的优先级取第一条：
 * 重复码的图在游戏里指向同一张物品图，优先取物品能保证最接近原图。
 */
export const tagIconsByKey = new Map<string, TagIconEntry>();
for (const category of [
    "item",
    "building",
    "signal",
    "vein",
    "tech",
    "upgrade1",
    "upgrade2",
    "recipe",
] as TagCategory[]) {
    for (const entry of tagIconsByCategory[category]) {
        if (!tagIconsByKey.has(entry.key)) tagIconsByKey.set(entry.key, entry);
    }
}

/** 按完整 token 的内层（可带 `-` 表示图标 + 名称）查找 */
export function findTagIcon(
    inner: string
): { entry: TagIconEntry; includeName: boolean } | null {
    const includeName = inner.endsWith("-");
    const key = includeName ? inner.slice(0, -1) : inner;
    const entry = tagIconsByKey.get(key);
    return entry ? { entry, includeName } : null;
}

/** 分类内按网格位置取项，空位返回 null */
export function tagAtCell(
    category: TagCategory,
    cell: number
): TagIconEntry | null {
    if (cell < 0 || cell >= TAG_GRID_SIZE) return null;
    return tagIconsByCategory[category].find((e) => e.cell === cell) ?? null;
}

/** 选择器可展示的分类（无数据的分类自动隐藏） */
export const availableTagCategories = tagCategories.filter(
    (c) => tagIconsByCategory[c.id].length > 0
);
