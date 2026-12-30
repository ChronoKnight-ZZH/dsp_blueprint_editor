import {
    InstancedMesh,
    Matrix4,
    Vector3,
    Vector2,
    Object3D,
    BoxGeometry,
    MeshLambertMaterial,
} from "three";
import type { TextureSink } from "@/icon/iconTexture";
import { IconTexture } from "@/icon/iconTexture";
import { IconGeometry, Icons } from "@/icon/icons";
import { IconSubscript } from "@/icon/iconSubscript";
import type { TextStyle } from "@/icon/iconSubscript";
import { Cargos } from "@/Animation/cargos";
import type { CargoAppearanceConfig } from "@/Animation/cargo-types";
import { PLAIN_CARGO_APPEARANCE } from "@/Animation/cargo-config";
import { CARGO_MATERIAL_MAP } from "@/data/cargoMaterialsData";
import type { CargoMaterialData } from "@/data/types";
import { buildingMeta, noIconBuildings } from "@/data/building";
import {
    isBelt,
    isEnergyExchanger,
    isFractionator,
    isInserter,
    isRayReciver,
    isSplitter,
    isStation,
} from "@/data/items";
import { itemIconId } from "@/data/icons";
import { recipesMap } from "@/data/recipes";
import { EnergyExchangerMode } from "@/blueprint/parser";
import type {
    BlueprintBuilding,
    BeltParameters,
    EnergyExchangerParameters,
    PowerGeneratorParameters,
    StationParameters,
} from "@/blueprint/parser";
import {
    resolveBuildingModel,
    requestBuildingModel,
    buildingModelVariant,
} from "@/models/buildingModel";
import type { ResolvedBuildingModel } from "@/models/buildingModel";
import { GlbModelInstances } from "@/models/glbInstances";
import { reapplyLoadedModelMaterials } from "@/models/glbLoader";
import type {
    TextureSettings,
    ViewerRenderSettings,
} from "@/render/renderSettingsTypes";
import { AllBuildings, disposeRenderObjects } from "./AllBuildings";
import type { BuildStats, BuildingModelRef } from "./types";
import {
    buildingIconId,
    buildingIconPos,
    beltIconPos,
    beltIconScale,
    sorterIconPos,
    sorterIconScale,
} from "./iconHelpers";
import { buildBelts, type BeltRenderAnchor } from "./buildBelts";
import { buildInserters } from "./buildInserters";
import { UNKNOWN_BUILDING_COLOR } from "./buildingColor";
import { Inserters } from "@/Animation/inserter";
import type { RenderDelta } from "@/blueprint/renderDelta";

/**
 * 货物外观的构建期全局开关，由 `config/persistence.config.js` 的
 * `cargoAppearance` 字段注入（见 `vue.config.js` / `scripts/lib-build/build.js`
 * 的 DefinePlugin 与 `jest.config.js` 的 globals）。
 *
 * 未注入时（Node CLI / 未配置的宿主）`typeof` 守卫返回 undefined，按默认开启处理。
 */
declare const __DSP_CARGO_APPEARANCE_ENABLED__: boolean | undefined;

/** 构建期开关；未注入或注入 null 时返回 null */
function readCargoAppearanceSwitch(): boolean | null {
    try {
        if (
            typeof __DSP_CARGO_APPEARANCE_ENABLED__ === "undefined" ||
            __DSP_CARGO_APPEARANCE_ENABLED__ === null
        )
            return null;
        return __DSP_CARGO_APPEARANCE_ENABLED__ === true;
    } catch {
        return null;
    }
}

/** 模块加载时算一次，避免每次重建都做 typeof 探测 */
const BUILD_CARGO_APPEARANCE_ENABLED = readCargoAppearanceSwitch();

export interface BuildBuildingsOptions {
    /** 渲染设置：`showRealModels` / `maxInstancesPerModel` 决定 GLB 与白模的划分 */
    settings: ViewerRenderSettings;
    /** 图标图集 sink（真实 renderer 或测试 stub） */
    textureSink: TextureSink;
    /**
     * 可复用的图标图集。省略时新建一个（调用方负责 dispose）。
     * RenderCore 会跨重建复用它，避免每次重建都重新分配 1920×1920 纹理并重发图标请求。
     */
    iconTexture?: IconTexture;
    /** 是否为图集补挂通道贴图（reapply）。默认 true */
    reapplyMaterials?: boolean;
    /** 完整贴图设置（含 7 通道开关）；省略时由 glbLoader 的 provider 决定 */
    textureSettings?: TextureSettings;
    /** 角标文字配色（来自主题）；省略时用旧版硬编码的白色 + 深灰描边 */
    textStyle?: TextStyle;
    /**
     * 是否启用货物外观（传送带 parameters.iconId → CARGO_MATERIAL_MAP）。
     *
     * 优先级：本选项 > 构建期全局开关（`config/persistence.config.js` 的
     * `cargoAppearance` 字段）> 默认开启。
     * 关闭时跳过映射，所有货物一律使用默认外观。
     */
    enableCargoAppearance?: boolean;
}

export interface BuildBuildingsResult {
    buildings: AllBuildings;
    stats: BuildStats;
    /** 本次构建实际使用的图标图集（可能是传入的，也可能是新建的） */
    iconTexture: IconTexture;
}

/** 一个 GLB 模型组的渲染句柄：删除后按新建筑列表原地压缩实例 */
interface GlbGroupLayer {
    instances: GlbModelInstances;
    modelIndex: number;
    buildings: BlueprintBuilding[];
}

/** 元数据盒回退 mesh 的句柄 */
interface FallbackLayer {
    mesh: InstancedMesh;
    buildings: BlueprintBuilding[];
}

/** 建筑盒层（GLB + 元数据盒）的渲染句柄 */
interface BoxRenderLayer {
    objects: Object3D[];
    glbGroups: GlbGroupLayer[];
    fallback: FallbackLayer | null;
    /** glbName → 构建时的实例数（判断删除后是否跨过 maxInstancesPerModel 阈值） */
    glbCounts: Map<string, number>;
}

/** 传送带 + 分拣器 + 货物层的句柄 */
interface TransportLayer {
    objects: Object3D[];
    cargos: Cargos;
    inserters: Inserters | null;
    /** 本层负责的 modelRef（建筑 → 引用），增量时不依赖数组下标 */
    refs: Map<BlueprintBuilding, BuildingModelRef>;
}

/** 单个 `AllBuildings` 的增量刷新上下文（不对外暴露） */
interface BuildLayers {
    boxes: BoxRenderLayer;
    /** 建筑盒的 modelRef（建筑 → 引用） */
    boxRefs: Map<BlueprintBuilding, BuildingModelRef>;
    transport: TransportLayer;
    textStyle?: TextStyle;
    enableCargoAppearance: boolean;
}

const layersByBuildings = new WeakMap<AllBuildings, BuildLayers>();

/**
 * 建筑自身的「显式货物类型」——不考虑上游传递。
 *
 * 优先级：
 *   1. 传送带 `parameters.iconId`（监控/换货点，允许中途覆盖上游）
 *   2. 物流塔 / 大矿机 `parameters.storage[*].itemId`（第一个有效物品）
 *   3. 配方建筑 `recipeId` 的第一个产出物
 *
 * 分拣器的 `filterId` **不在这里**：它只是过滤设置，按方案要求仅在
 * 上游链解析不出类型时兜底（见 `resolveCargoTypes`）。
 */
function explicitCargoType(b: BlueprintBuilding): number | null {
    if (isBelt(b.itemId) && b.parameters !== null) {
        const iconId = (b.parameters as BeltParameters).iconId;
        if (Number.isInteger(iconId) && iconId > 0) return iconId;
    }

    // 物流塔 / 星际物流塔 / 大矿机：storage 里配置的物品就是货物类型。
    // 多物品槽时取第一个有效 itemId；空槽 itemId = 0 自动跳过。
    if (isStation(b.itemId) && b.parameters !== null) {
        const storage = (b.parameters as StationParameters).storage;
        for (const entry of storage) {
            if (Number.isInteger(entry.itemId) && entry.itemId > 0)
                return entry.itemId;
        }
    }

    if (b.recipeId > 0) {
        const productId = recipesMap.get(b.recipeId)?.to[0]?.item.id;
        if (
            productId !== undefined &&
            Number.isInteger(productId) &&
            productId > 0
        )
            return productId;
    }

    return null;
}

/** 蓄电器（空）：能量枢纽输出端 / 充电输入端 */
const EMPTY_ACCUMULATOR_ID = 2206;
/** 蓄电器（满）：能量枢纽输出端 / 放电输入端 */
const FULL_ACCUMULATOR_ID = 2207;

/** 氢：分馏塔的两个贯穿口 */
const HYDROGEN_ID = 1120;
/** 重氢：分馏塔的正面中间口的产出 */
const DEUTERIUM_ID = 1121;

/**
 * 特定建筑的「固定输出物」——与输入物料不同，不能靠上游传播得到。
 *
 *   1. 能量枢纽（2209）：放电输出空蓄电器、充电输出满蓄电器；
 *      待机不输出，返回 null（不写入类型，避免给待机产出赋外观）。
 *   2. 射线接收站（2208）：`parameters.productId` 就是输出物，
 *      0 表示不接收 / 不输出。
 *
 * 返回的 ID 写在该建筑自身，再由 `resolveCargoTypes` 沿连接传给下游带子。
 */
function outputCargoType(b: BlueprintBuilding): number | null {
    if (b.parameters === null) return null;

    if (isEnergyExchanger(b.itemId)) {
        const mode = (b.parameters as EnergyExchangerParameters).mode;
        if (mode === EnergyExchangerMode.Discharge) return EMPTY_ACCUMULATOR_ID;
        if (mode === EnergyExchangerMode.Charge) return FULL_ACCUMULATOR_ID;
        return null;
    }

    if (isRayReciver(b.itemId)) {
        const productId = (b.parameters as PowerGeneratorParameters).productId;
        if (Number.isInteger(productId) && productId > 0) return productId;
    }

    return null;
}

/**
 * 能量枢纽输入端一定是蓄电器：放电进满电池、充电进空电池。
 *
 * 只在输入带**尚未解析出类型**时补写，不覆盖上游链已经得到的类型
 * （例如上游物流塔 storage 已配置蓄电器，或传送带显式挂了监控图标）。
 */
function applyEnergyExchangerInputTypes(
    byIndex: ReadonlyMap<number, BlueprintBuilding>,
    feeders: ReadonlyMap<number, number[]>,
    types: Map<number, number>
): void {
    for (const b of byIndex.values()) {
        if (!isEnergyExchanger(b.itemId) || b.parameters === null) continue;

        const mode = (b.parameters as EnergyExchangerParameters).mode;
        let inputType: number;
        if (mode === EnergyExchangerMode.Discharge)
            inputType = FULL_ACCUMULATOR_ID;
        else if (mode === EnergyExchangerMode.Charge)
            inputType = EMPTY_ACCUMULATOR_ID;
        else continue;

        for (const from of feeders.get(b.index) ?? []) {
            const belt = byIndex.get(from);
            if (belt === undefined || !isBelt(belt.itemId)) continue;
            if (!types.has(belt.index)) types.set(belt.index, inputType);
        }
    }
}

/**
 * 分馏塔（2314）的货物外观。
 *
 * 真实蓝图里分馏塔有 3 个传送带口（0.9.24 / 0.10.33 样本一致）：
 *   - 口 0（正面中间口）：重氢出口 → 重氢；
 *   - 口 1 / 口 2（一对贯穿口）：氢，一进一出，方向随环线走向变化 → 氢；
 *   - 送入分馏塔的货物一定是氢。
 *
 * 只写尚未定型的节点：传送带显式 iconId / 上游链已解析出的类型优先。
 */
function applyFractionatorCargoTypes(
    byIndex: ReadonlyMap<number, BlueprintBuilding>,
    targets: ReadonlyMap<number, number[]>,
    feeders: ReadonlyMap<number, number[]>,
    types: Map<number, number>
): void {
    const setIfAbsent = (index: number, type: number) => {
        if (types.has(index)) return;
        const b = byIndex.get(index);
        if (b === undefined) return;
        if (!isBelt(b.itemId) && !isInserter(b.itemId)) return;
        types.set(index, type);
    };

    for (const b of byIndex.values()) {
        if (!isFractionator(b.itemId)) continue;

        // 从分馏塔取货：口 0 = 重氢，口 1 / 2 = 氢（贯穿口）
        for (const to of targets.get(b.index) ?? []) {
            const carrier = byIndex.get(to);
            if (carrier === undefined) continue;
            setIfAbsent(
                to,
                carrier.inputFromSlot === 0 ? DEUTERIUM_ID : HYDROGEN_ID
            );
        }

        // 送入分馏塔：氢
        for (const from of feeders.get(b.index) ?? []) {
            setIfAbsent(from, HYDROGEN_ID);
        }
    }
}

/**
 * 沿连接链解析每个建筑的货物类型（上游 → 下游）。
 *
 * 规则：
 *   1. 显式来源（传送带 iconId / 物流塔 storage / 配方产出 / 能量枢纽、
 *      射线接收站与分馏塔的固有产出）直接成为种子，且不会被上游覆盖 ——
 *      建筑产出物和输入物料本来就不是同一种货物；
 *   2. 类型沿 `outputObjIdx`（以及反向的 `inputObjIdx` 连接）向下游传播；
 *   3. 传送带连通段内做一次无向补全，保留「整条带链统一外观」的旧行为；
 *   4. 四向分流器作为无向汇聚点：任一口拿到类型，其它口连接的带子 / 分拣器
 *      也会拿到（支持一进多出；多进时先到者优先）；
 *   5. 分拣器 `filterId` 仅在上游链仍无类型时兜底；
 *   6. 兜底之后再做一次完整传播，让分拣器 / 分流器后面的带子也能拿到类型；
 *   7. 最后补能量枢纽输入端（蓄电器），只写仍无类型的输入带。
 *
 * 环天然安全：传播只写入尚未有类型的节点，不会无限展开。
 */
function resolveCargoTypes(
    buildings: BlueprintBuilding[]
): Map<number, number> {
    const byIndex = new Map<number, BlueprintBuilding>();
    for (const b of buildings) byIndex.set(b.index, b);

    /** 下游邻接：source → 它会把货物送到的目标 */
    const targets = new Map<number, number[]>();
    /** 上游邻接：target → 把货物送过来的源（能量枢纽反查输入带） */
    const feeders = new Map<number, number[]>();
    const addEdge = (from: number, to: number) => {
        if (from < 0 || to < 0 || from === to) return;
        if (!byIndex.has(from) || !byIndex.has(to)) return;
        const list = targets.get(from);
        if (list === undefined) targets.set(from, [to]);
        else if (!list.includes(to)) list.push(to);
        const back = feeders.get(to);
        if (back === undefined) feeders.set(to, [from]);
        else if (!back.includes(from)) back.push(from);
    };
    for (const b of buildings) {
        // 正向连接：outputObjIdx 指向下游
        if (b.outputObjIdx >= 0) addEdge(b.index, b.outputObjIdx);
        // 反向兼容：目标记录的 inputObjIdx 也当作一条上游 → 当前 的边。
        // 分拣器 / 物流塔的多出口只登记在目标一侧，单靠 outputObjIdx 会漏。
        if (b.inputObjIdx >= 0) addEdge(b.inputObjIdx, b.index);
    }

    const types = new Map<number, number>();

    /**
     * 待机的能量枢纽不产出电池，阻断它向下游的类型传播：
     * 上游输入类型可以写进枢纽自身，但不应该漏到下游空带上。
     */
    const blockedOutputs = new Set<number>();
    for (const b of buildings) {
        if (!isEnergyExchanger(b.itemId) || b.parameters === null) continue;
        const mode = (b.parameters as EnergyExchangerParameters).mode;
        if (mode === EnergyExchangerMode.StandBy) blockedOutputs.add(b.index);
    }

    /** 从给定种子出发，沿连接链向下游补全类型（只写未定节点） */
    const propagate = (seeds: Iterable<number>) => {
        const queue = [...seeds];
        for (let head = 0; head < queue.length; head++) {
            const source = queue[head];
            if (blockedOutputs.has(source)) continue;
            const type = types.get(source);
            if (type === undefined) continue;
            for (const next of targets.get(source) ?? []) {
                if (types.has(next)) continue;
                types.set(next, type);
                queue.push(next);
            }
        }
    };

    // 1) 显式来源；没有显式来源时再看建筑自身的固有输出物。
    //    储液罐（2106）不在这里：它只存液体，输入端类型沿普通有向连接
    //    传到罐体后自然继续流向输出带，不需要额外规则。
    for (const b of buildings) {
        const type = explicitCargoType(b) ?? outputCargoType(b);
        if (type !== null) types.set(b.index, type);
    }

    // 2) 分馏塔：输出口决定氢 / 重氢，输入端固定为氢
    applyFractionatorCargoTypes(byIndex, targets, feeders, types);

    /**
     * 把类型沿三类关系扩散到收敛：
     *   - 有向连接（outputObjIdx / inputObjIdx）：上游 → 下游；
     *   - 传送带连通段（无向）：整条带链统一；
     *   - 分流器（无向）：同一分流器各口共享货物类型。
     */
    const propagateAll = () => {
        propagate(types.keys());
        propagateBeltTypes(buildings, types);
        propagate(types.keys());
        propagateSplitterTypes(buildings, types);
        propagate(types.keys());
    };

    propagateAll();

    // 3) 分拣器 filterId 兜底：上游链没解析出类型时才使用
    let filterAdded = false;
    for (const b of buildings) {
        if (!isInserter(b.itemId)) continue;
        if (types.has(b.index)) continue;
        if (!Number.isInteger(b.filterId) || b.filterId <= 0) continue;
        types.set(b.index, b.filterId);
        filterAdded = true;
    }

    // 4) 兜底值继续顺流传递（分拣器 → 带子 / 分流器 / 后续带链）
    if (filterAdded) propagateAll();

    // 5) 能量枢纽输入端：只在输入带仍无类型时补蓄电器，
    //    不覆盖上游链已经解析出的更具体类型。
    applyEnergyExchangerInputTypes(byIndex, feeders, types);

    return types;
}

/**
 * 传送带连通段内补全类型。
 *
 * 传送带链内部只有 `outputObjIdx` 串联（游戏里后续带子的 `inputObjIdx` 常为 -1），
 * 因此这里用无向邻接：种子在任意一段都能覆盖整条带链，不要求种子在起点。
 */
function propagateBeltTypes(
    buildings: BlueprintBuilding[],
    types: Map<number, number>
): void {
    const belts = buildings.filter((b) => isBelt(b.itemId));
    const beltByIndex = new Set<number>();
    for (const b of belts) beltByIndex.add(b.index);

    const neighbors = new Map<number, number[]>();
    const link = (a: number, b: number) => {
        if (a < 0 || b < 0 || a === b) return;
        const list = neighbors.get(a);
        if (list === undefined) neighbors.set(a, [b]);
        else if (!list.includes(b)) list.push(b);
    };
    for (const b of belts) {
        if (beltByIndex.has(b.outputObjIdx))
            link(b.index, b.outputObjIdx);
        if (beltByIndex.has(b.inputObjIdx))
            link(b.index, b.inputObjIdx);
    }

    const queue: number[] = [];
    for (const b of belts) {
        if (types.has(b.index)) queue.push(b.index);
    }
    for (let head = 0; head < queue.length; head++) {
        const index = queue[head];
        const type = types.get(index);
        if (type === undefined) continue;
        for (const next of neighbors.get(index) ?? []) {
            if (types.has(next)) continue;
            types.set(next, type);
            queue.push(next);
        }
    }
}

/**
 * 四向分流器：任意一个口拿到货物类型后，同分流器其它口连接的建筑共享它。
 *
 * 游戏里分流器各口的连接方向并不对称登记：
 *   - 输入侧：传送带 `outputObjIdx = splitter`，口号在 `outputToSlot`；
 *   - 输出侧：传送带 `inputObjIdx = splitter`，口号在 `inputFromSlot`。
 * 只沿有向边传播时，从输出侧种子（或分拣器 filter 兜底值）回不到分流器。
 * 这里额外建一张**只经过分流器**的无向邻接表：任一口有类型，
 * 就会传播到同一分流器的其它三个口；不会跨普通传送带反向传播。
 */
function propagateSplitterTypes(
    buildings: BlueprintBuilding[],
    types: Map<number, number>
): void {
    const splitterIndexes = new Set<number>();
    for (const b of buildings) {
        if (isSplitter(b.itemId)) splitterIndexes.add(b.index);
    }
    if (splitterIndexes.size === 0) return;

    const links = new Map<number, number[]>();
    const connect = (a: number, b: number) => {
        if (a < 0 || b < 0 || a === b) return;
        const forward = links.get(a);
        if (forward === undefined) links.set(a, [b]);
        else if (!forward.includes(b)) forward.push(b);
        const backward = links.get(b);
        if (backward === undefined) links.set(b, [a]);
        else if (!backward.includes(a)) backward.push(a);
    };
    for (const b of buildings) {
        if (splitterIndexes.has(b.outputObjIdx))
            connect(b.index, b.outputObjIdx);
        if (splitterIndexes.has(b.inputObjIdx))
            connect(b.index, b.inputObjIdx);
    }

    const queue: number[] = [];
    for (const index of types.keys()) {
        if (links.has(index)) queue.push(index);
    }
    for (let head = 0; head < queue.length; head++) {
        const index = queue[head];
        const type = types.get(index);
        if (type === undefined) continue;
        for (const next of links.get(index) ?? []) {
            if (types.has(next)) continue;
            types.set(next, type);
            queue.push(next);
        }
    }
}

/**
 * 货物类型 ID → 渲染外观配置。
 *
 * 只保留材质表收录的类型；未收录时回退默认外观。映射按建筑 index 索引，
 * `buildBelts` / `buildInserters` 各自查自己那批建筑，其它条目是惰性数据。
 */
function buildCargoAppearanceMap(
    cargoTypes: ReadonlyMap<number, number>
): Map<number, CargoAppearanceConfig> {
    const map = new Map<number, CargoAppearanceConfig>();

    for (const [buildingIndex, cargoTypeId] of cargoTypes) {
        const materialData: CargoMaterialData | undefined =
            CARGO_MATERIAL_MAP[cargoTypeId];
        if (materialData === undefined) continue;

        map.set(buildingIndex, {
            icon: cargoTypeId,
            color: materialData.color,
            material: materialData.material,
            // stack / arrows 留空：交给 resolveCargoAppearance 回退默认，
            // 或由全局设置日后在此合并。
        });
    }

    return map;
}

/**
 * 按 `buildBuildings` 的固定顺序拆分需要图标的建筑：
 * 传送带（带传送带图标）→ 分拣器（带筛选图标）→ 其余建筑（元数据盒 / GLB）。
 *
 * 增量刷新按同一顺序重写图标实例属性，保证实例槽与建筑一一对应。
 */
function splitIconBuildings(buildings: BlueprintBuilding[]) {
    const iconBelts: BlueprintBuilding[] = [];
    const iconInserters: BlueprintBuilding[] = [];
    const iconBuildings: BlueprintBuilding[] = [];
    for (const b of buildings) {
        if (isBelt(b.itemId)) {
            if (
                b.parameters !== null &&
                (b.parameters as BeltParameters).iconId > 0
            )
                iconBelts.push(b);
        } else if (isInserter(b.itemId)) {
            if (b.filterId > 0) iconInserters.push(b);
        } else if (!noIconBuildings.has(b.itemId)) {
            iconBuildings.push(b);
        }
    }
    return { iconBuildings, iconBelts, iconInserters };
}

/** 把图标写进（可复用的）`IconGeometry`；调用方负责容量与最终 `instanceCount` */
function writeIconGeometry(
    geometry: IconGeometry,
    iconBuildings: BlueprintBuilding[],
    iconBelts: BlueprintBuilding[],
    iconInserters: BlueprintBuilding[],
    transforms: Matrix4[][],
    iconTexture: IconTexture
) {
    const pos = new Vector3();
    for (const b of iconBelts) {
        beltIconPos(b, transforms[b.index][0], pos);
        const iconId = iconTexture.requestIcon(
            (b.parameters as BeltParameters).iconId
        );
        geometry.addIcon(b, iconId, pos, beltIconScale);
    }

    for (const b of iconInserters) {
        sorterIconPos(b, transforms[b.index][0], pos);
        const iconId = iconTexture.requestIcon(itemIconId(b.filterId));
        geometry.addIcon(b, iconId, pos, sorterIconScale);
    }

    const buildingIconScale = new Vector2();
    for (const b of iconBuildings) {
        if (
            !buildingIconPos(
                b,
                transforms[b.index][0],
                pos,
                buildingIconScale
            )
        )
            continue;
        const iconId = iconTexture.requestIcon(buildingIconId(b));
        geometry.addIcon(b, iconId, pos, buildingIconScale);
    }
}

/**
 * 构建带数量角标的字符池。
 *
 * 从 `buildIcons` 中拆出，供增量刷新在「删除了带角标的传送带」时单独重建：
 * 字符池是连续排布，长度变化后无法局部替换，只能按新列表整体重写。
 */
function writeSubscriptLayer(
    iconBelts: BlueprintBuilding[],
    transforms: Matrix4[][],
    textStyle?: TextStyle
): {
    mesh: IconSubscript | null;
    map: Map<BlueprintBuilding, { startIdx: number; length: number }>;
    count: number;
} {
    const subscripts = new Map<BlueprintBuilding, string>();
    for (const b of iconBelts) {
        if (b.parameters === null) continue;
        const p = b.parameters as BeltParameters;
        if (p.count === 0) continue;
        const s =
            p.count >= 100000
                ? Math.floor(p.count / 1000).toFixed(0) + "k"
                : p.count.toFixed(0);
        subscripts.set(b, s);
    }

    const map = new Map<
        BlueprintBuilding,
        { startIdx: number; length: number }
    >();
    if (subscripts.size === 0) return { mesh: null, map, count: 0 };

    let numChars = 0;
    for (const s of subscripts.values()) numChars += s.length;
    const mesh = new IconSubscript(numChars, textStyle);

    const pos = new Vector3();
    let index = 0;
    for (const b of iconBelts) {
        const s = subscripts.get(b);
        if (s === undefined) continue;
        beltIconPos(b, transforms[b.index][0], pos);
        mesh.setText(index, pos, beltIconScale, s);
        map.set(b, { startIdx: index, length: s.length });
        index += s.length;
    }
    mesh.needsUpdate();
    return { mesh, map, count: index };
}

/** 每节带最多一条出边；仅有建筑输入的带需要额外预留入口轨迹。 */
function transportCargoCapacity(belts: BlueprintBuilding[], inserters: BlueprintBuilding[]): number {
    const ids = new Set(belts.map(belt => belt.index));
    return inserters.length + belts.length +
        belts.filter(belt => belt.inputObjIdx >= 0 && !ids.has(belt.inputObjIdx)).length;
}

/**
 * 按建筑列表装配一个完整的 `AllBuildings`。
 *
 * 从 `BlueprintEditor.vue` 的 `buildBuildings` 下沉，**不依赖 Vue**。
 * 相对原实现的行为修正（方案 D4 / D7）：
 *   1. 未知 `modelIndex` 的配色改用占位色，不再因 `!` 断言抛错（白屏修复）
 *   2. `maxInstancesPerModel` 的计数口径改为「存在 glbName 的实例数」，
 *      不再依赖 GLB 是否已加载 → 同一蓝图同一设置的渲染结果变得确定
 */
export function buildBuildings(
    transforms: Matrix4[][],
    buildings: BlueprintBuilding[],
    options: BuildBuildingsOptions
): BuildBuildingsResult {
    const { settings } = options;

    // 设置变更（texturesEnabled）后重挂通道贴图；材质是共享对象，原地生效。
    // 传入完整贴图设置，避免依赖 glbLoader 的全局 provider（Viewer 场景下没有注入）。
    if (options.reapplyMaterials !== false)
        reapplyLoadedModelMaterials(options.textureSettings);

    // 建筑分类：带子 / 分拣器 / 其余（元数据盒或 GLB）
    const belts = buildings.filter((b) => isBelt(b.itemId));
    const inserters = buildings.filter((b) => isInserter(b.itemId));
    const boxes = buildings.filter(
        (b) => !isInserter(b.itemId) && !isBelt(b.itemId)
    );

    const modelRef = new Array<BuildingModelRef>(buildings.length);
    // 图标图集在货物之前解析：货物顶面图标要在 addTrack / finish 阶段写入槽位。
    // 未传入时新建一个图集；**释放责任交给调用方**（结果里的 `iconTexture` 字段
    // 就是实际使用的这一个，调用方在场景销毁时调它的 `dispose()`）。
    const iconTexture =
        options.iconTexture ?? new IconTexture(options.textureSink);
    // 每节带至多有一条出边及一条独立建筑入口边。
    const cargosMesh = new Cargos(transportCargoCapacity(belts, inserters));
    cargosMesh.setIconTexture(iconTexture);

    // 外观映射：开关关闭时显式 undefined，buildBelts / buildInserters
    // 收到 undefined 后改传兜底外观（单层、无侧边箭头），而不是回退默认堆叠。
    // 优先级：调用方选项 > 构建期全局开关 > 默认开启；用 ?? 兜底，
    // 避免显式 false 被 || 吃掉（经验 100005918）。
    const enableCargoAppearance =
        options.enableCargoAppearance ?? BUILD_CARGO_APPEARANCE_ENABLED ?? true;
    const cargoAppearanceMap = enableCargoAppearance
        ? buildCargoAppearanceMap(resolveCargoTypes(buildings))
        : undefined;
    // 主开关一并控制堆叠与侧边箭头：关闭时所有货物退化为单层、无箭头。
    const cargoAppearanceFallback = enableCargoAppearance
        ? undefined
        : PLAIN_CARGO_APPEARANCE;

    // 其他建筑（元数据盒或 GLB）
    const buildBoxes = (boxes: BlueprintBuilding[]) => {
        const objects: Object3D[] = [];
        const unknownModelIndexes = new Set<number>();

        // 1) 解析每个建筑的模型来源：已加载的外部 GLB 优先，其余回退元数据表。
        //    能量枢纽按 `parameters.mode` 换形态模型（充电/待机/放电 → mcl-0/1/2），
        //    形态名只影响 GLB 文件，modelIndex 仍是 45。
        const resolved: (ResolvedBuildingModel | null)[] = boxes.map((b) => {
            try {
                return resolveBuildingModel(
                    b.modelIndex,
                    buildingModelVariant(b)
                );
            } catch {
                return null; // resolver 内部已兜底，这里只是双保险
            }
        });

        // 2) 同一模型的实例数过多时整组回退（高模 × 上千实例会明显掉帧）。
        //    **计数口径（方案 D7）**：按「存在 glbName 的建筑数」而不是「已加载 GLB 的建筑数」，
        //    这样 GLB 未到达时不会先把整组判成白模，加载完成后再整组跳回 GLB，
        //    同一蓝图同一设置的渲染结果因此与加载时序无关。
        //    键用 glbName 而不是 modelIndex：能量枢纽的三个形态是三个不同的 GLB 文件。
        const glbInstanceCounts = new Map<string, number>();
        if (settings.showRealModels) {
            for (const r of resolved) {
                if (r !== null && r.glbName !== null && r.meta !== undefined)
                    glbInstanceCounts.set(
                        r.glbName,
                        (glbInstanceCounts.get(r.glbName) ?? 0) + 1
                    );
            }
        }

        // 3) 分组：外部 GLB 组 / 元数据盒回退组
        const glbGroups = new Map<
            string,
            {
                modelIndex: number;
                model: NonNullable<ResolvedBuildingModel["glb"]>;
                placement: Matrix4;
                tint: number | null;
                buildings: BlueprintBuilding[];
            }
        >();
        const fallback: BlueprintBuilding[] = [];
        for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i];
            const r = resolved[i];
            if (r !== null && r.meta === undefined) {
                // 未知建筑：既定位不了也画不了，更不该下载 GLB
                unknownModelIndexes.add(r.modelIndex);
                fallback.push(b);
                continue;
            }
            const withinLimit =
                r !== null &&
                r.glbName !== null &&
                (glbInstanceCounts.get(r.glbName) ?? 0) <=
                    settings.maxInstancesPerModel;
            if (
                settings.showRealModels &&
                withinLimit &&
                r.glb !== null &&
                r.meta !== undefined
            ) {
                const groupKey = r.glbName ?? String(r.modelIndex);
                let group = glbGroups.get(groupKey);
                if (group === undefined) {
                    group = {
                        modelIndex: r.modelIndex,
                        model: r.glb,
                        placement: r.placement,
                        tint: r.tint,
                        buildings: [],
                    };
                    glbGroups.set(groupKey, group);
                }
                group.buildings.push(b);
                continue;
            }
            fallback.push(b);
            // 有外部模型但还没加载 → 按需触发懒加载（加载器内部并发去重 + 缓存 + 超时）
            // 没有元数据就既定位不了也画不了，因此不为它下载 GLB
            if (
                r !== null &&
                r.glbName !== null &&
                r.glb === null &&
                r.meta !== undefined
            )
                requestBuildingModel(b.modelIndex, buildingModelVariant(b));
        }

        // 4) GLB 实例化渲染；任一环节出错都整组退回元数据盒，不影响其余建筑
        const anchor = new Matrix4();
        const anchorPos = new Vector3();
        const anchorTrans = new Matrix4();
        const perModelGlbCounts: Record<number, number> = {};
        const glbLayers: GlbGroupLayer[] = [];
        let fallbackLayer: FallbackLayer | null = null;
        for (const group of glbGroups.values()) {
            let instances: GlbModelInstances | null = null;
            try {
                instances = new GlbModelInstances(
                    group.model,
                    group.placement,
                    group.buildings.map((b) => transforms[b.index][0]),
                    group.tint
                );
            } catch (e) {
                console.warn("[glb] 实例化渲染失败，该模型组回退元数据表", e);
                instances = null;
            }
            if (instances === null || instances.meshes.length === 0) {
                fallback.push(...group.buildings);
                continue;
            }
            objects.push(instances);
            glbLayers.push({
                instances,
                modelIndex: group.modelIndex,
                buildings: group.buildings,
            });
            // 同一 modelIndex 的多个形态（能量枢纽）在统计里合并计数
            perModelGlbCounts[group.modelIndex] =
                (perModelGlbCounts[group.modelIndex] ?? 0) +
                group.buildings.length;
            for (const b of group.buildings) {
                // modelRef 沿用旧语义：建筑中心的世界矩阵（供 SpitterInfo 等做投影）
                anchor.copy(transforms[b.index][0]);
                const meta = buildingMeta.get(b.modelIndex);
                if (meta !== undefined) {
                    anchorPos.setFromMatrixPosition(meta.selectUnitBoxTrans);
                    anchor.multiply(
                        anchorTrans.makeTranslation(
                            anchorPos.x,
                            anchorPos.y,
                            anchorPos.z
                        )
                    );
                }
                modelRef[b.index] = { matrix: anchor.clone() };
            }
        }

        // 5) 元数据盒回退：与改动前一致的渲染方式
        if (fallback.length) {
            const geometry = new BoxGeometry(1.0, 1.0, 1.0);
            const material = new MeshLambertMaterial();
            const mesh = new InstancedMesh(geometry, material, fallback.length);
            // 白模是纯色不透明盒：投影 + 接收，和真实模型保持同一套光照
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            const trans = new Matrix4();
            const hidden = new Matrix4().makeScale(0, 0, 0);
            for (let i = 0; i < fallback.length; i++) {
                const b = fallback[i];
                const meta = buildingMeta.get(b.modelIndex);
                if (meta === undefined) {
                    // 未知建筑：放退化矩阵占位（不可见），保持「不抛错、不白屏」的旧行为
                    mesh.setMatrixAt(i, hidden);
                    mesh.setColorAt(i, UNKNOWN_BUILDING_COLOR);
                    continue;
                }
                trans.multiplyMatrices(
                    transforms[b.index][0],
                    meta.unitBoxTrans
                );
                mesh.setMatrixAt(i, trans);
                mesh.setColorAt(i, meta.color);
                modelRef[b.index] = { mesh, instance: i };
            }
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor!.needsUpdate = true;
            objects.push(mesh);
            fallbackLayer = { mesh, buildings: fallback };
        }

        return {
            objects,
            perModelGlbCounts,
            unknownModelIndexes,
            fallbackCount: fallback.length,
            layer: {
                objects,
                glbGroups: glbLayers,
                fallback: fallbackLayer,
                glbCounts: glbInstanceCounts,
            } as BoxRenderLayer,
        };
    };

    // 图标
    const buildIcons = (
        iconBuildings: BlueprintBuilding[],
        iconBelts: BlueprintBuilding[],
        iconInserters: BlueprintBuilding[],
        iconTexture: IconTexture
    ) => {
        const count =
            iconBuildings.length + iconBelts.length + iconInserters.length;
        const icons = new IconGeometry(count);
        writeIconGeometry(
            icons,
            iconBuildings,
            iconBelts,
            iconInserters,
            transforms,
            iconTexture
        );
        const sub = writeSubscriptLayer(
            iconBelts,
            transforms,
            options.textStyle
        );
        return {
            icons,
            subscriptsMesh: sub.mesh,
            subscriptMap: sub.map,
            iconCount: count,
            subscriptCount: sub.count,
        };
    };

    // 图标建筑
    const iconBuildings = boxes.filter((b) => !noIconBuildings.has(b.itemId));
    // 图标带
    const iconBelts = belts.filter(
        (b) => b.parameters && (b.parameters as BeltParameters).iconId > 0
    );
    // 图标排序器
    const iconInserters = inserters.filter((b) => b.filterId > 0);

    const meshes: Object3D[] = [];
    /** 传送带 + 分拣器层单独记账，增量刷新时整层替换 */
    const transportObjects: Object3D[] = [];
    const built = buildBoxes(boxes);
    const glbBuildingIndexes = new Set<number>();
    for (const group of built.layer.glbGroups) {
        for (const b of group.buildings) glbBuildingIndexes.add(b.index);
    }

    const beltAnchors = new Map<number, BeltRenderAnchor>();
    if (belts.length) {
        const beltObjects = buildBelts(
            transforms,
            belts,
            cargosMesh,
            modelRef,
            cargoAppearanceMap,
            cargoAppearanceFallback,
            buildings,
            beltAnchors
        );
        transportObjects.push(...beltObjects);
        meshes.push(...beltObjects);
    }

    // 横梁 mesh 还要交给 `AllBuildings`，帧循环才能每帧写 `cargoMove`
    let insertersMesh: Inserters | null = null;

    if (inserters.length) {
        const [beam, ...parts] = buildInserters(
            transforms,
            inserters,
            cargosMesh,
            modelRef,
            cargoAppearanceMap,
            cargoAppearanceFallback,
            buildings,
            beltAnchors,
            glbBuildingIndexes
        );
        insertersMesh = beam;
        transportObjects.push(beam, ...parts);
        meshes.push(beam, ...parts);
    }

    // 货物提交（裁 count + 属性上传）由 `Cargos` 自己收口，装配代码不再逐属性置位
    cargosMesh.finish();

    if (built.objects.length) meshes.push(...built.objects);

    const iconBuilt = buildIcons(
        iconBuildings,
        iconBelts,
        iconInserters,
        iconTexture
    );
    if (iconBuilt.subscriptsMesh) {
        iconBuilt.subscriptsMesh.renderOrder = 11;
    }

    const iconMesh = new Icons(iconTexture.texture, iconBuilt.icons);
    iconMesh.renderOrder = 10;

    const buildings3d = new AllBuildings(
        meshes,
        iconMesh,
        iconTexture,
        cargosMesh,
        modelRef,
        iconBuilt.subscriptsMesh,
        iconBuilt.subscriptMap,
        // 条带没有独立的箭头驱动者（相位由 `Cargos` 自持），这里只把横梁接上
        insertersMesh
    );

    const glbInstanceCount = Object.values(built.perModelGlbCounts).reduce(
        (a, b) => a + b,
        0
    );
    const stats: BuildStats = {
        buildingCount: buildings.length,
        glbGroupCount: Object.keys(built.perModelGlbCounts).length,
        glbInstanceCount,
        fallbackBoxCount: built.fallbackCount,
        hiddenCount: built.unknownModelIndexes.size,
        unknownModelIndexes: Array.from(built.unknownModelIndexes).sort(
            (a, b) => a - b
        ),
        iconCount: iconBuilt.iconCount,
        subscriptCount: iconBuilt.subscriptCount,
        cargoCount: cargosMesh.cargoCount,
        perModelGlbCounts: built.perModelGlbCounts,
    };

    // 增量刷新句柄：按建筑对象（而不是下标）记账，删除后下标前移也不受影响
    const boxRefs = new Map<BlueprintBuilding, BuildingModelRef>();
    for (const b of boxes) {
        const ref = modelRef[b.index];
        if (ref !== undefined) boxRefs.set(b, ref);
    }
    const transportRefs = new Map<BlueprintBuilding, BuildingModelRef>();
    for (const b of belts) {
        const ref = modelRef[b.index];
        if (ref !== undefined) transportRefs.set(b, ref);
    }
    for (const b of inserters) {
        const ref = modelRef[b.index];
        if (ref !== undefined) transportRefs.set(b, ref);
    }
    layersByBuildings.set(buildings3d, {
        boxes: built.layer,
        boxRefs,
        transport: {
            objects: transportObjects,
            cargos: cargosMesh,
            inserters: insertersMesh,
            refs: transportRefs,
        },
        textStyle: options.textStyle,
        enableCargoAppearance,
    });

    return { buildings: buildings3d, stats, iconTexture };
}

/**
 * 增量刷新一个已经建好的 `AllBuildings`（P1：只支持删除）。
 *
 * 只重建脏层：盒层原地压缩实例、图标层重写实例属性、角标层按新列表重排、
 * 传送带层整层重建（条带批次是全局累积的，见 `buildBelts`），地基层完全不动。
 * BVH 不在本函数范围内，由调用方按新的 `transforms` 重建。
 *
 * @returns false 表示该增量无法安全处理（新增建筑 / 缺层句柄 / 容量不足等），
 *          调用方应退回整场重建，不要继续使用本对象的渲染结果。
 */
export function applyRenderDelta(
    buildings3d: AllBuildings,
    buildings: BlueprintBuilding[],
    transforms: Matrix4[][],
    delta: RenderDelta
): boolean {
    const layers = layersByBuildings.get(buildings3d);
    if (layers === undefined) return false;
    // 新增建筑会改变渲染分类，必须整场重建；删除是当前唯一支持的增量
    if (delta.added.length > 0) return false;
    if (delta.removed.length === 0) return true;

    const removed = new Set<BlueprintBuilding>(delta.removedBuildings);

    // 1) 盒层：按剩余建筑原地压缩实例，不重新创建 GLB / 白模网格
    if (delta.dirty.boxes && !refitBoxLayer(layers, transforms, removed))
        return false;

    const iconParts = delta.dirty.icons || delta.dirty.subscripts
        ? splitIconBuildings(buildings)
        : null;

    // 2) 图标层：槽位整体重写（实例数组容量只增不减，删除后一定放得下）
    if (delta.dirty.icons && iconParts !== null) {
        const geometry = buildings3d.iconsMesh.geometry;
        const total =
            iconParts.iconBuildings.length +
            iconParts.iconBelts.length +
            iconParts.iconInserters.length;
        if (total > geometry.getAttribute("iconId").count) return false;
        geometry.reset();
        writeIconGeometry(
            geometry,
            iconParts.iconBuildings,
            iconParts.iconBelts,
            iconParts.iconInserters,
            transforms,
            buildings3d.iconTexture
        );
        geometry.markDirty();
    }

    // 3) 角标层：字符池连续排布，数量变化后只能整体重排
    if (delta.dirty.subscripts && iconParts !== null) {
        const sub = writeSubscriptLayer(
            iconParts.iconBelts,
            transforms,
            layers.textStyle
        );
        if (sub.mesh !== null) sub.mesh.renderOrder = 11;
        const previous = buildings3d.subscriptMesh;
        if (previous !== null) {
            buildings3d.remove(previous);
            previous.geometry.dispose();
            (previous.material as MeshLambertMaterial).dispose();
        }
        buildings3d.subscriptMesh = sub.mesh;
        buildings3d.subscriptMap = sub.map;
        if (sub.mesh !== null) buildings3d.add(sub.mesh);
    }

    // 4) 传送带 / 货物层：整层重建（条带 batch 是全局累积的）
    if (
        delta.dirty.transport &&
        !rebuildTransportLayer(buildings3d, layers, buildings, transforms)
    )
        return false;

    // 5) `modelRef` 按新数组下标重排：幸存建筑复用原引用
    const refs = new Map<BlueprintBuilding, BuildingModelRef>();
    for (const [building, ref] of layers.boxRefs) {
        if (!removed.has(building)) refs.set(building, ref);
    }
    for (const [building, ref] of layers.transport.refs) refs.set(building, ref);
    const modelRef = buildings3d.modelRef;
    modelRef.length = buildings.length;
    for (let i = 0; i < buildings.length; i++) {
        const ref = refs.get(buildings[i]);
        // 未知 modelIndex 的占位建筑本来就没有 modelRef，保持稀疏
        if (ref !== undefined) modelRef[i] = ref;
    }

    return true;
}

/**
 * 盒层原地压缩：GLB 组 `refit`，回退白模重写实例矩阵与颜色。
 *
 * 回退 mesh 的容量在首次构建时已经等于当时的建筑数，删除后必然够用；
 * 若出现意外（数量变多）返回 false，由调用方整场重建。
 */
function refitBoxLayer(
    layers: BuildLayers,
    transforms: Matrix4[][],
    removed: ReadonlySet<BlueprintBuilding>
): boolean {
    const layer = layers.boxes;

    for (const group of layer.glbGroups) {
        const survivors = group.buildings.filter((b) => !removed.has(b));
        group.buildings = survivors;
        group.instances.refit(
            survivors.map((b) => transforms[b.index][0])
        );
    }

    const fallback = layer.fallback;
    if (fallback === null) return true;
    const survivors = fallback.buildings.filter((b) => !removed.has(b));
    if (survivors.length > fallback.mesh.instanceMatrix.count) return false;

    fallback.buildings = survivors;
    const mesh = fallback.mesh;
    const trans = new Matrix4();
    const hidden = new Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < survivors.length; i++) {
        const b = survivors[i];
        const meta = buildingMeta.get(b.modelIndex);
        const ref = layers.boxRefs.get(b);
        if (ref !== undefined && "instance" in ref) ref.instance = i;
        if (meta === undefined) {
            mesh.setMatrixAt(i, hidden);
            mesh.setColorAt(i, UNKNOWN_BUILDING_COLOR);
            continue;
        }
        trans.multiplyMatrices(transforms[b.index][0], meta.unitBoxTrans);
        mesh.setMatrixAt(i, trans);
        mesh.setColorAt(i, meta.color);
    }
    mesh.count = survivors.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true;
    return true;
}

/**
 * 传送带 / 分拣器 / 货物整层重建。
 *
 * 删除只会让货物轨迹数变少，因此优先复用现有 `Cargos`（容量足够时），
 * 避免重新分配逐实例缓冲；真正的条带 / 横梁网格按新列表重建并替换。
 */
function rebuildTransportLayer(
    buildings3d: AllBuildings,
    layers: BuildLayers,
    buildings: BlueprintBuilding[],
    transforms: Matrix4[][]
): boolean {
    const previous = layers.transport;
    buildings3d.remove(...previous.objects);
    disposeRenderObjects(previous.objects);

    const belts = buildings.filter((b) => isBelt(b.itemId));
    const inserters = buildings.filter((b) => isInserter(b.itemId));
    const needed = transportCargoCapacity(belts, inserters);

    let cargos = previous.cargos;
    if (!cargos.canReuse(needed)) {
        buildings3d.remove(cargos);
        cargos.dispose();
        cargos = new Cargos(needed);
        cargos.setIconTexture(buildings3d.iconTexture);
        buildings3d.add(cargos);
        buildings3d.cargos = cargos;
    } else {
        cargos.beginBuild();
    }

    const cargoAppearanceMap = layers.enableCargoAppearance
        ? buildCargoAppearanceMap(resolveCargoTypes(buildings))
        : undefined;
    // 与首次构建同源：主开关关闭时堆叠 / 箭头一并关闭
    const cargoAppearanceFallback = layers.enableCargoAppearance
        ? undefined
        : PLAIN_CARGO_APPEARANCE;

    // 传送带层自己的 modelRef 直接按新下标重写，不依赖盒层引用
    const modelRef = new Array<BuildingModelRef>(buildings.length);
    const objects: Object3D[] = [];
    const beltAnchors = new Map<number, BeltRenderAnchor>();
    if (belts.length) {
        objects.push(
            ...buildBelts(
                transforms,
                belts,
                cargos,
                modelRef,
                cargoAppearanceMap,
                cargoAppearanceFallback,
                buildings,
                beltAnchors
            )
        );
    }

    let insertersMesh: Inserters | null = null;
    if (inserters.length) {
        const glbBuildingIndexes = new Set<number>();
        for (const group of layers.boxes.glbGroups) {
            for (const b of group.buildings) glbBuildingIndexes.add(b.index);
        }
        const [beam, ...parts] = buildInserters(
            transforms,
            inserters,
            cargos,
            modelRef,
            cargoAppearanceMap,
            cargoAppearanceFallback,
            buildings,
            beltAnchors,
            glbBuildingIndexes
        );
        insertersMesh = beam;
        objects.push(beam, ...parts);
    }

    cargos.finish();
    if (objects.length) buildings3d.add(...objects);

    const refs = new Map<BlueprintBuilding, BuildingModelRef>();
    for (const b of belts) {
        const ref = modelRef[b.index];
        if (ref !== undefined) refs.set(b, ref);
    }
    for (const b of inserters) {
        const ref = modelRef[b.index];
        if (ref !== undefined) refs.set(b, ref);
    }

    layers.transport = {
        objects,
        cargos,
        inserters: insertersMesh,
        refs,
    };
    buildings3d.inserters = insertersMesh;
    return true;
}
