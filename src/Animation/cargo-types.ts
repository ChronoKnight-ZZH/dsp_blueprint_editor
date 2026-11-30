import type { Color, Texture } from "three";

import type { CargoMaterialType } from "@/data/types";

/**
 * 货物材质类型。
 *
 * 唯一定义在 `src/data/types.ts`，这里 re-export 保持渲染侧既有 import 路径；
 * 数据层（货物材质表）不能反向依赖 Animation，所以类型只能留在数据层。
 */
export type { CargoMaterialType };

/**
 * 调用方提供的货物外观配置。
 *
 * 全部字段可选：不传时由 resolveCargoAppearance 回退到默认值。
 * 颜色支持 Three.js Color 实例、十进制数值、HEX 字符串三种写法。
 */
export interface CargoAppearanceConfig {
    /** 图标资源 ID；0 = 不显示图标 */
    icon?: number;

    /** 货物颜色 */
    color?: Color | number | string;

    /** 左右两侧**各自**显示的箭头数量（0～MAX_CARGO_ARROWS_PER_SIDE） */
    arrows?: number;

    /** 堆叠层数（1～MAX_CARGO_STACK） */
    stack?: number;

    /** 材质类型 */
    material?: CargoMaterialType;
}

/**
 * 解析后的货物外观：所有字段都已填好，可以直接用于渲染。
 *
 * 与 CargoAppearanceConfig 的区别只有两点：
 *   - color 一定是 Color 实例；
 *   - 非法字段已经被回退成默认值。
 */
export interface ResolvedCargoAppearance {
    icon: number;
    color: Color;
    arrows: number;
    stack: number;
    material: CargoMaterialType;
}

/** 图标资源（由业务侧注册进 CargoIconRegistry） */
export interface CargoIconResource {
    id: number;
    texture: Texture;
}