import { Color } from "three";

import { CARGO_MATERIAL_MAP } from "@/data/cargoMaterialsData";

import type {
    CargoAppearanceConfig,
    CargoMaterialType,
    ResolvedCargoAppearance,
} from "./cargo-types";

/**
 * 堆叠层数上限。
 *
 * 与 `cargos.ts` 中 `CargoGeometry` 的合并层数严格一致：
 * 几何按此常量一次性生成 MAX_CARGO_STACK 个立方体，运行时只通过
 * `aCargoStack` 控制"显示到第几层"。改这个常量必须同时重建几何。
 */
export const MAX_CARGO_STACK = 4;

/** 每侧箭头数量上限（左右各自） */
export const MAX_CARGO_ARROWS_PER_SIDE = 3;

/**
 * 全局货物层叠层数（构建期全局渲染开关）。
 *
 * 所有**没有显式指定 `stack`** 的货物都使用这个值；1 = 单层（关闭层叠）。
 * 取值范围 1..MAX_CARGO_STACK，超出时由 `resolveCargoAppearance` 回退。
 * 改完需要重新构建对应产物才生效。
 */
export const GLOBAL_CARGO_STACK = 4;

/**
 * 全局侧边箭头数量（构建期全局渲染开关，左右各自）。
 *
 * 所有**没有显式指定 `arrows`** 的货物都使用这个值；0 = 不渲染侧边箭头。
 * 取值范围 0..MAX_CARGO_ARROWS_PER_SIDE，超出时由 `resolveCargoAppearance` 回退。
 * 改完需要重新构建对应产物才生效。
 */
export const GLOBAL_CARGO_ARROWS = 3;

/**
 * 货物外观主开关关闭时的兜底外观：单层、无侧边箭头。
 *
 * 主开关是 `config/persistence.config.js` 的 `cargoAppearance`（web / lib 各一份），
 * 关闭后 `buildBuildings` 不再查材质表，并把本配置作为所有货物的外观，
 * 因此堆叠层数与侧边箭头也随主开关一起关闭；颜色 / 图标 / 材质仍走默认值。
 */
export const PLAIN_CARGO_APPEARANCE: CargoAppearanceConfig = {
    stack: 1,
    arrows: 0,
};

/**
 * 默认货物颜色。
 *
 * 与 `cargos.ts` 导出的 `CARGO_COLOR` 保持同值（0xf5e6c8）。
 * 之所以不直接 import `CARGO_COLOR`：cargo-config 需要在模块顶层
 * 构造 CARGO_APPEARANCE_MAP，而 `cargos.ts` 又 import 本文件，
 * 直接引用会形成 ESM 循环依赖。这里用数值常量解耦，注释负责对齐。
 */
const DEFAULT_CARGO_COLOR = 0xf5e6c8;

// 有效货物材质
const VALID_MATERIALS: readonly CargoMaterialType[] = [
    "solid",
    "gas",
    "liquid",
    "metal",
    "other",
];

// 规范化货物外观配置
interface NormalizedAppearance {
    icon: number;
    color: number;
    arrows: number;
    stack: number;
    material: CargoMaterialType;
}

// 默认货物外观配置（层叠 / 箭头由全局开关决定）
const DEFAULT_CARGO_APPEARANCE: NormalizedAppearance = {
    icon: 0,
    color: DEFAULT_CARGO_COLOR,
    arrows: GLOBAL_CARGO_ARROWS,
    stack: GLOBAL_CARGO_STACK,
    material: "solid",
};

/**
 * 货物外观配置表：货物 ID → 配置。
 *
 * 颜色 / 材质来自 `src/data/cargoMaterialsData.ts`（由
 * data/item_recipe_colors.xlsx 生成）；图标 ID 默认取货物 ID
 * （物品图标与物品 ID 同空间）。
 *
 * 堆叠层数、箭头数量不写进数据表：这里不填，交给
 * `resolveCargoAppearance` 回退到默认值；需要定制的调用方在
 * `addTrack` 的 `appearance` 里显式覆盖。
 */
export const CARGO_APPEARANCE_MAP: Record<number, CargoAppearanceConfig> = {};

for (const [id, material] of Object.entries(CARGO_MATERIAL_MAP)) {
    const cargoId = Number(id);
    CARGO_APPEARANCE_MAP[cargoId] = {
        icon: cargoId,
        color: material.color,
        material: material.material,
    };
}

// 验证货物材质是否有效
export function isValidMaterial(value: unknown): value is CargoMaterialType {
    return (
        typeof value === "string" &&
        (VALID_MATERIALS as readonly string[]).includes(value)
    );
}

/**
 * 颜色解析：非法输入一律回退到 fallback，绝不抛错。
 *
 * 支持：
 *   - Color 实例（克隆一份，避免调用方后续修改污染实例颜色）
 *   - 十进制数值（0xRRGGBB）
 *   - HEX 字符串（"#RRGGBB" / "RRGGBB"）
 */
function parseColor(value: unknown, fallback: Color): Color {
    try {
        if (value instanceof Color) {
            if (
                Number.isFinite(value.r) &&
                Number.isFinite(value.g) &&
                Number.isFinite(value.b)
            ) {
                return value.clone();
            }
            return fallback.clone();
        }
        if (typeof value === "number" || typeof value === "string") {
            const candidate = new Color(value);
            if (
                Number.isFinite(candidate.r) &&
                Number.isFinite(candidate.g) &&
                Number.isFinite(candidate.b)
            ) {
                return candidate;
            }
        }
    } catch {
        // 颜色字符串非法：走下面的 fallback
    }
    return fallback.clone();
}

/**
 * 解析货物外观配置：逐字段回退，整体非法回退到完整默认值。
 *
 * 保证返回的 ResolvedCargoAppearance 一定可用，调用方不需要再检查。
 */
export function resolveCargoAppearance(
    config?: CargoAppearanceConfig | null
): ResolvedCargoAppearance {
    const defaults = DEFAULT_CARGO_APPEARANCE;
    const fallbackColor = new Color(DEFAULT_CARGO_COLOR);

    // 整体非法（数组 / 原始值）：直接返回完整默认配置
    if (
        config !== undefined &&
        config !== null &&
        (typeof config !== "object" || Array.isArray(config))
    ) {
        return {
            icon: defaults.icon,
            color: fallbackColor,
            arrows: defaults.arrows,
            stack: defaults.stack,
            material: defaults.material,
        };
    }

    const c = config ?? {};

    const stack =
        typeof c.stack === "number" &&
        Number.isInteger(c.stack) &&
        c.stack >= 1 &&
        c.stack <= MAX_CARGO_STACK
            ? c.stack
            : defaults.stack;

    const arrows =
        typeof c.arrows === "number" &&
        Number.isInteger(c.arrows) &&
        c.arrows >= 0 &&
        c.arrows <= MAX_CARGO_ARROWS_PER_SIDE
            ? c.arrows
            : defaults.arrows;

    const icon =
        typeof c.icon === "number" &&
        Number.isInteger(c.icon) &&
        c.icon > 0
            ? c.icon
            : defaults.icon;

    return {
        icon,
        color: parseColor(c.color, fallbackColor),
        arrows,
        stack,
        material: isValidMaterial(c.material)
            ? c.material
            : defaults.material,
    };
}

/** 按货物 ID 查询配置；ID 未登记时返回默认外观 */
export function getCargoAppearance(
    cargoId: number
): ResolvedCargoAppearance {
    return resolveCargoAppearance(CARGO_APPEARANCE_MAP[cargoId]);
}