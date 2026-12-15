import { vein } from "./veinData";
import { Vein } from "./types";

/**
 * 矿脉映射表
 * 用于根据图标 ID（12001 起）快速查找矿脉数据
 */
export const veinsMap = new Map<number, Vein>();

for (const v of vein) {
    veinsMap.set(v.id, v);
}
