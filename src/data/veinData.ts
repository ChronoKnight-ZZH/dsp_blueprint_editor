import { Vein } from "./types";

/**
 * 矿脉图标数据表
 * 包含所有矿脉图标的详细信息，包括图标 ID、显示名、纯图标码、分组和图标文件名
 *
 * - `id` 取 icons.tsv 的「统一ID」（12001 起），与参考实现的图标 ID 段一致；
 * - `icon` 对应 `src/assets/icons/vein/<icon>.png`，由 `@lib/asset-resolver` 解析成 URL；
 * - 矿脉只有图标与名称，没有物品/建筑那样的模型、堆叠和生产性字段。
 */
export const vein: Vein[] = [
    { id: 12001, name: "铁矿脉", tag: "\\tiekm;", category: "vein", icon: "iron-vein" },
    { id: 12002, name: "铜矿脉", tag: "\\tongkm;", category: "vein", icon: "copper-vein" },
    { id: 12003, name: "硅矿脉", tag: "\\guikm;", category: "vein", icon: "silicium-vein" },
    { id: 12004, name: "钛矿脉", tag: "\\taikm;", category: "vein", icon: "titanium-vein" },
    { id: 12005, name: "石矿脉", tag: "\\shikm;", category: "vein", icon: "stone-vein" },
    { id: 12006, name: "煤矿脉", tag: "\\meikm;", category: "vein", icon: "coal-vein" },
    { id: 12007, name: "原油涌泉", tag: "\\yyyq;", category: "vein", icon: "oil-vein" },
    { id: 12008, name: "可燃冰矿", tag: "\\krbkm;", category: "vein", icon: "fireice-vein" },
    { id: 12009, name: "金伯利矿", tag: "\\jblkm;", category: "vein", icon: "diamond-vein" },
    { id: 12010, name: "分形硅矿", tag: "\\fxgkm;", category: "vein", icon: "fractal-vein" },
    { id: 12011, name: "有机晶体矿", tag: "\\yjjtkm;", category: "vein", icon: "crysrub-vein" },
    { id: 12012, name: "光栅石矿", tag: "\\gsskm;", category: "vein", icon: "grat-vein" },
    { id: 12013, name: "刺笋矿脉", tag: "\\cskm;", category: "vein", icon: "bamboo-vein" },
    { id: 12014, name: "单极磁矿", tag: "\\djcskm;", category: "vein", icon: "mag-vein" },
];
