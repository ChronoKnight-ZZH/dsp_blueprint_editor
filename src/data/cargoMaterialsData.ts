import type { CargoMaterialData } from "./types";

/**
 * 货物材质表：货物 ID → 主色 + 渲染材质。
 *
 * 数据来源：data/item_recipe_colors.xlsx（图鉴颜色表）。
 * 生成脚本：src/data/gen/gen_cargo_materials.py；不要手改本文件。
 *
 * 只收录 itemsData.ts 里登记过图标的物品；表格中未登记图标的条目
 * （部分升级物品 / 科技图标）没有货物 ID，不在这里。
 *
 * 本表只描述「长什么样」：颜色与材质。堆叠层数、箭头数量属于渲染参数，
 * 由调用方在 appearance 里覆盖（见 src/Animation/cargo-config.ts）。
 */
export const CARGO_MATERIAL_MAP: Readonly<
    Record<number, CargoMaterialData>
> = {
    1000: { color: 0x4e656f, material: "liquid" }, // 水
    1001: { color: 0x375d7c, material: "metal" }, // 铁矿
    1002: { color: 0x4f2e36, material: "metal" }, // 铜矿
    1003: { color: 0x318957, material: "solid" }, // 硅石
    1004: { color: 0x637986, material: "metal" }, // 钛石
    1005: { color: 0x7c8289, material: "solid" }, // 石矿
    1006: { color: 0x222231, material: "solid" }, // 煤矿
    1007: { color: 0x494d5e, material: "liquid" }, // 原油
    1011: { color: 0x8790b2, material: "solid" }, // 可燃冰
    1012: { color: 0x7b7f91, material: "solid" }, // 金伯利矿石
    1013: { color: 0x306c5d, material: "solid" }, // 分形硅石
    1014: { color: 0x593a6c, material: "solid" }, // 光栅石
    1015: { color: 0x499295, material: "solid" }, // 刺笋结晶
    1016: { color: 0x201b15, material: "metal" }, // 单极磁石
    1030: { color: 0x7f574c, material: "solid" }, // 木材
    1031: { color: 0x48642a, material: "solid" }, // 植物燃料
    1101: { color: 0x929599, material: "metal" }, // 铁块
    1102: { color: 0x626261, material: "metal" }, // 磁铁
    1103: { color: 0x777576, material: "metal" }, // 钢材
    1104: { color: 0xaa6953, material: "metal" }, // 铜块
    1105: { color: 0x7bb2a7, material: "solid" }, // 高纯硅块
    1106: { color: 0x5b7389, material: "metal" }, // 钛块
    1107: { color: 0xa09fa1, material: "metal" }, // 钛合金
    1108: { color: 0x4c4a48, material: "solid" }, // 石材
    1109: { color: 0x60687a, material: "solid" }, // 高能石墨
    1110: { color: 0x3a7d75, material: "solid" }, // 玻璃
    1111: { color: 0x666691, material: "solid" }, // 棱镜
    1112: { color: 0x485d7d, material: "solid" }, // 金刚石
    1113: { color: 0x378a6a, material: "solid" }, // 晶格硅
    1114: { color: 0x5f4d3d, material: "liquid" }, // 精炼油
    1115: { color: 0x8b8886, material: "solid" }, // 塑料
    1116: { color: 0x968726, material: "liquid" }, // 硫酸
    1117: { color: 0x5c6728, material: "solid" }, // 有机晶体
    1118: { color: 0x536480, material: "solid" }, // 钛晶石
    1119: { color: 0x4076a3, material: "solid" }, // 钛化玻璃
    1120: { color: 0x4f8193, material: "gas" }, // 氢
    1121: { color: 0x4f7c8c, material: "gas" }, // 重氢
    1122: { color: 0x5c8094, material: "solid" }, // 反物质
    1123: { color: 0x2a2837, material: "solid" }, // 石墨烯
    1124: { color: 0x9d9ea5, material: "solid" }, // 碳纳米管
    1125: { color: 0x60737b, material: "metal" }, // 框架材料
    1126: { color: 0x874586, material: "solid" }, // 卡西米尔晶体
    1127: { color: 0x3e7455, material: "solid" }, // 奇异物质
    1128: { color: 0x666a6f, material: "solid" }, // 燃烧单元
    1129: { color: 0x745e50, material: "solid" }, // 爆破单元
    1130: { color: 0x807f88, material: "solid" }, // 晶石爆破单元
    1131: { color: 0x6f5b36, material: "solid" }, // 地基
    1141: { color: 0xca8215, material: "solid" }, // 增产剂 Mk.I
    1142: { color: 0x14b282, material: "solid" }, // 增产剂 Mk.II
    1143: { color: 0x0c81c6, material: "solid" }, // 增产剂 Mk.III
    1201: { color: 0x77787d, material: "metal" }, // 齿轮
    1202: { color: 0x4b4d4e, material: "metal" }, // 磁线圈
    1203: { color: 0x4b4d56, material: "metal" }, // 电动机
    1204: { color: 0x25554d, material: "metal" }, // 电磁涡轮
    1205: { color: 0x295481, material: "metal" }, // 超级磁场环
    1206: { color: 0x7f7295, material: "solid" }, // 粒子容器
    1208: { color: 0x4b7b85, material: "solid" }, // 临界光子
    1209: { color: 0x417b69, material: "solid" }, // 引力透镜
    1210: { color: 0x596f81, material: "solid" }, // 空间翘曲器
    1211: { color: 0x3b487c, material: "solid" }, // 黑雾引力透镜
    1301: { color: 0x4c8d69, material: "solid" }, // 电路板
    1302: { color: 0x4e7790, material: "solid" }, // 微晶元件
    1303: { color: 0x896355, material: "solid" }, // 处理器
    1304: { color: 0x67affc, material: "solid" }, // 位面过滤器
    1305: { color: 0x2d4578, material: "solid" }, // 量子芯片
    1401: { color: 0x858dd9, material: "solid" }, // 电浆激发器
    1402: { color: 0x3d529f, material: "solid" }, // 粒子宽带
    1403: { color: 0x355996, material: "solid" }, // 湮灭约束球
    1404: { color: 0xc93543, material: "solid" }, // 光子合并器
    1405: { color: 0x4e5e74, material: "metal" }, // 推进器2
    1406: { color: 0x52648b, material: "metal" }, // 加力推进器
    1407: { color: 0xba833a, material: "metal" }, // 动力引擎
    1501: { color: 0x065faf, material: "solid" }, // 太阳帆
    1502: { color: 0x10375f, material: "solid" }, // 戴森球组件
    1503: { color: 0x244260, material: "solid" }, // 小型运载火箭
    1601: { color: 0x5a291e, material: "metal" }, // 机枪弹箱
    1602: { color: 0x61687b, material: "metal" }, // 钛化弹箱
    1603: { color: 0x9a6915, material: "metal" }, // 超合金弹箱
    1604: { color: 0x5b5e62, material: "metal" }, // 炮弹组
    1605: { color: 0x7a6957, material: "metal" }, // 高爆炮弹组
    1606: { color: 0x61486b, material: "metal" }, // 晶石炮弹组
    1607: { color: 0x236a47, material: "solid" }, // 等离子胶囊
    1608: { color: 0x362550, material: "solid" }, // 反物质胶囊
    1609: { color: 0x743130, material: "metal" }, // 导弹组
    1610: { color: 0x89857d, material: "metal" }, // 超音速导弹组
    1611: { color: 0x659180, material: "metal" }, // 引力导弹组
    1612: { color: 0x225e9e, material: "solid" }, // 电磁干扰胶囊
    1613: { color: 0x5c3508, material: "solid" }, // 电磁压制胶囊
    1801: { color: 0x708286, material: "solid" }, // 氢燃料棒
    1802: { color: 0x5a8722, material: "solid" }, // 氘核燃料棒
    1803: { color: 0x475666, material: "solid" }, // 反物质燃料棒
    1804: { color: 0x645c4a, material: "solid" }, // 奇异湮灭燃料棒
    2001: { color: 0x575857, material: "solid" }, // 低速传送带
    2002: { color: 0x54aa99, material: "solid" }, // 高速传送带
    2003: { color: 0x565857, material: "solid" }, // 极速传送带
    2011: { color: 0x687b88, material: "solid" }, // 低速分拣器
    2012: { color: 0x588787, material: "solid" }, // 高速分拣器
    2013: { color: 0x2a4f6c, material: "solid" }, // 极速分拣器
    2014: { color: 0x70828e, material: "solid" }, // 集装分拣器
    2020: { color: 0x2e3943, material: "solid" }, // 四向分流器
    2030: { color: 0x55836b, material: "solid" }, // 流速器
    2040: { color: 0x2f3d82, material: "solid" }, // 自动集装机
    2101: { color: 0x354352, material: "solid" }, // 小型储物仓
    2102: { color: 0x47668a, material: "solid" }, // 大型储物仓
    2103: { color: 0x627181, material: "solid" }, // 物流运输站
    2104: { color: 0x3e526b, material: "solid" }, // 星际物流运输站
    2105: { color: 0x3f4c5e, material: "solid" }, // 轨道采集器
    2106: { color: 0x3a627e, material: "solid" }, // 储液罐
    2107: { color: 0x46617b, material: "solid" }, // 物流配送器
    2201: { color: 0xa03f3b, material: "solid" }, // 电力感应塔
    2202: { color: 0x082b9b, material: "solid" }, // 无线输电塔
    2203: { color: 0x973e49, material: "solid" }, // 风力涡轮机
    2204: { color: 0xb03c3a, material: "solid" }, // 火力发电厂
    2205: { color: 0x333b5c, material: "solid" }, // 太阳能板
    2206: { color: 0x778185, material: "solid" }, // 蓄电器
    2207: { color: 0x444b73, material: "solid" }, // 蓄电器（满）
    2208: { color: 0x3f4c6f, material: "solid" }, // 射线接收站
    2209: { color: 0x2b63a7, material: "solid" }, // 能量枢纽
    2210: { color: 0x8c4503, material: "solid" }, // 人造恒星
    2211: { color: 0x5b97c4, material: "solid" }, // 微型聚变发电站
    2212: { color: 0x3d6599, material: "solid" }, // 卫星配电站
    2213: { color: 0x4e556b, material: "solid" }, // 地热发电站
    2301: { color: 0x7f8aa7, material: "solid" }, // 采矿机
    2302: { color: 0x606361, material: "solid" }, // 电弧熔炉
    2303: { color: 0xde9b4b, material: "solid" }, // 制造台 Mk.I
    2304: { color: 0x3bafaa, material: "solid" }, // 制造台 Mk.II
    2305: { color: 0x39424f, material: "solid" }, // 制造台 Mk.III
    2306: { color: 0x0fbbb6, material: "solid" }, // 抽水站
    2307: { color: 0x232f4b, material: "solid" }, // 原油萃取站
    2308: { color: 0x4265a7, material: "solid" }, // 原油精炼厂
    2309: { color: 0x366393, material: "solid" }, // 化工厂
    2310: { color: 0x3a5177, material: "solid" }, // 微型粒子对撞机
    2311: { color: 0x424970, material: "solid" }, // 电磁轨道弹射器
    2312: { color: 0x3f5d7a, material: "solid" }, // 垂直发射井
    2313: { color: 0x4a6176, material: "solid" }, // 喷涂机
    2314: { color: 0x646c74, material: "solid" }, // 分馏塔
    2315: { color: 0xab3a42, material: "solid" }, // 位面熔炉
    2316: { color: 0x5e667a, material: "solid" }, // 大型采矿机
    2317: { color: 0x364f71, material: "solid" }, // 化工厂 Mk.II
    2318: { color: 0x3a787e, material: "solid" }, // 制造台 Mk.IV
    2319: { color: 0x5a8c8f, material: "solid" }, // 熔炉 Mk.III
    2401: { color: 0x65765b, material: "solid" }, // 全息信标
    2901: { color: 0x394f6a, material: "solid" }, // 矩阵研究站
    2902: { color: 0x40646b, material: "solid" }, // 矩阵研究站 Mk.II
    3001: { color: 0x929794, material: "solid" }, // 高斯机枪塔
    3002: { color: 0x69728a, material: "solid" }, // 高频激光塔
    3003: { color: 0x803326, material: "solid" }, // 聚爆加农炮
    3004: { color: 0x5b5f6c, material: "solid" }, // 磁化电浆炮
    3005: { color: 0xabae8c, material: "solid" }, // 导弹防御塔
    3006: { color: 0x294066, material: "solid" }, // 干扰塔
    3007: { color: 0x597697, material: "solid" }, // 信标
    3008: { color: 0x5f6c72, material: "solid" }, // 护盾发生器
    3009: { color: 0x746a69, material: "solid" }, // 战场分析基站
    3010: { color: 0x856fe3, material: "solid" }, // 地面电浆炮
    5001: { color: 0x345277, material: "solid" }, // 物流运输机
    5002: { color: 0x415a6d, material: "solid" }, // 星际物流运输船
    5003: { color: 0x697790, material: "solid" }, // 配送运输机
    5101: { color: 0x622326, material: "solid" }, // 原型机
    5102: { color: 0x627d98, material: "solid" }, // 精准无人机
    5103: { color: 0x561414, material: "solid" }, // 攻击无人机
    5111: { color: 0x2d4465, material: "solid" }, // 护卫舰
    5112: { color: 0x303c55, material: "solid" }, // 驱逐舰
    5201: { color: 0x0f6f66, material: "solid" }, // 黑雾矩阵
    5202: { color: 0x355f5d, material: "solid" }, // 硅基神经元
    5203: { color: 0x3d585f, material: "solid" }, // 物质重组器
    5204: { color: 0x062f30, material: "solid" }, // 负熵奇点
    5205: { color: 0x947524, material: "solid" }, // 虚粒子
    5206: { color: 0x67858b, material: "solid" }, // 能量碎片
    6001: { color: 0x1f5bb0, material: "solid" }, // 电磁矩阵
    6002: { color: 0xb93849, material: "solid" }, // 能量矩阵
    6003: { color: 0xda8800, material: "solid" }, // 结构矩阵
    6004: { color: 0x6335ba, material: "solid" }, // 信息矩阵
    6005: { color: 0x2b8f2d, material: "solid" }, // 引力矩阵
    6006: { color: 0x92a0bb, material: "solid" }, // 宇宙矩阵
};
