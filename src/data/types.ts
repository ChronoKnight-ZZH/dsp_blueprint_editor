export interface Item {
    id: number;
    models: number[];
    name: string;
    icon: string;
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
}

export interface Signal {
    id: number;
    gridPos: [row: number, column: number];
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
