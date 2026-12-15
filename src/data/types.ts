/** 图标分组，对应 icons.tsv 的「组别」 */
export type ItemCategory = "item" | "building";

export interface Item {
    id: number;
    models: number[];
    name: string;
    icon: string;
    /** 纯图标码，对应 icons.tsv 的「纯图标码」，形如 \tiek;（反斜杠与分号都属于码本身） */
    tag: string;
    /** 图标分组，对应 icons.tsv 的「组别」 */
    category: ItemCategory;
    /** page, row, column */
    grid: [number, number, number];
    productive?: boolean;
}

export interface ItemStack {
    item: Item;
    count: number;
}

export interface Recipe {
    id: number;
    name: string;
    /** 纯图标码，对应 icons.tsv 的「纯图标码」，形如 \dlzjl;；标记「游戏数据无 IconTag」时为空串 */
    tag: string;
    /** 图标分组 */
    category: "recipe";
    icon?: string;
    /** in 1/60 sec */
    time: number;
    from: ItemStack[];
    to: ItemStack[];
    /** page, row, column */
    grid: [number, number, number];
    nonProductive?: boolean;
}

export interface Tech {
    id: number;
    /** 纯图标码，对应 icons.tsv 的「纯图标码」，形如 \ttech;；标记「游戏数据无 IconTag」时为空串 */
    tag?: string;
    /** 显示名，对应 icons.tsv 的「显示名」 */
    name?: string;
    /** 图标分组 */
    category: "tech";
}

export interface Signal {
    id: number;
    gridPos: [row: number, column: number];
    /** 纯图标码，对应 icons.tsv 的「纯图标码」，形如 \s401; */
    tag: string;
    /** 英文名，对应 icons.tsv 的「英文名」，形如 SIGNAL-401 */
    name: string;
    /** 图标分组 */
    category: "signal";
}

export interface MIDI {
    id: number;
    isInstrument: boolean;
    pitchRange: [number, number];
}

/**
 * 货物渲染材质类型。
 *
 * 定义放在数据层，`src/Animation/cargo-types.ts` 只做 re-export：
 * 货物材质表是本类型的消费方，不能反过来依赖 Animation。
 */
export type CargoMaterialType =
    | "solid"
    | "gas"
    | "liquid"
    | "metal"
    | "other";

/**
 * 货物材质表条目：只描述「长什么样」的颜色与材质。
 *
 * 堆叠层数、箭头数量属于渲染参数，不写进数据表，由调用方在
 * appearance 里覆盖（见 `src/Animation/cargo-config.ts`）。
 */
export interface CargoMaterialData {
    /** 主色，0xRRGGBB */
    color: number;
    /** 渲染材质类型 */
    material: CargoMaterialType;
}

export interface Vein {
    /** 图标 ID，对应 icons.tsv 的「统一ID」，形如 12001 */
    id: number;
    /** 显示名，对应 icons.tsv 的「显示名」，形如 铁矿脉 */
    name: string;
    /** 纯图标码，对应 icons.tsv 的「纯图标码」，形如 \tiekm; */
    tag: string;
    /** 图标分组 */
    category: "vein";
    /** 图标文件名（不含目录与扩展名），对应 src/assets/icons/vein/<icon>.png */
    icon: string;
}
