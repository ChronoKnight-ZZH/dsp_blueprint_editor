import { Color } from "three";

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
 * 默认货物颜色。
 *
 * 与 `cargos.ts` 导出的 `CARGO_COLOR` 保持同值（0xf5e6c8）。
 * 之所以不直接 import `CARGO_COLOR`：cargo-config 需要在模块顶层
 * 构造 CARGO_APPEARANCE_MAP，而 `cargos.ts` 又 import 本文件，
 * 直接引用会形成 ESM 循环依赖。这里用数值常量解耦，注释负责对齐。
 */
const DEFAULT_CARGO_COLOR = 0xf5e6c8;

const VALID_MATERIALS: readonly CargoMaterialType[] = [
    "solid",
    "gas",
    "liquid",
    "metal",
    "other",
];

interface NormalizedAppearance {
    icon: number;
    color: number;
    arrows: number;
    stack: number;
    material: CargoMaterialType;
}

const DEFAULT_CARGO_APPEARANCE: NormalizedAppearance = {
    icon: 0,
    color: DEFAULT_CARGO_COLOR,
    arrows: 0,
    stack: 1,
    material: "solid",
};

/**
 * 货物外观配置表：货物 ID → 配置。
 *
 * 新增货物只需在这里加一行；调用方仍可以直接传对象覆盖。
 */
export const CARGO_APPEARANCE_MAP: Record<number, CargoAppearanceConfig> = {
    1101: {
        icon: 1101,
        color: 0x397eb5,
        arrows: 3,
        stack: 4,
        material: "metal",
    },
    1102: {
        icon: 1102,
        color: 0x55aadd,
        arrows: 2,
        stack: 3,
        material: "solid",
    },
    1103: {
        icon: 1103,
        color: 0x65b9d0,
        arrows: 1,
        stack: 2,
        material: "liquid",
    },
};

function isValidMaterial(value: unknown): value is CargoMaterialType {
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