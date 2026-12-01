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
import { CARGO_MATERIAL_MAP } from "@/data/cargoMaterialsData";
import type { CargoMaterialData } from "@/data/types";
import { buildingMeta, noIconBuildings } from "@/data/building";
import { isBelt, isInserter, isSplitter, isStation } from "@/data/items";
import { itemIconId } from "@/data/icons";
import { recipesMap } from "@/data/recipes";
import type {
    BlueprintBuilding,
    BeltParameters,
    StationParameters,
} from "@/blueprint/parser";
import {
    resolveBuildingModel,
    requestBuildingModel,
} from "@/models/buildingModel";
import type { ResolvedBuildingModel } from "@/models/buildingModel";
import { GlbModelInstances } from "@/models/glbInstances";
import { reapplyLoadedModelMaterials } from "@/models/glbLoader";
import type {
    TextureSettings,
    ViewerRenderSettings,
} from "@/render/renderSettingsTypes";
import { AllBuildings } from "./AllBuildings";
import type { BuildStats, BuildingModelRef } from "./types";
import {
    buildingIconId,
    buildingIconPos,
    beltIconPos,
    beltIconScale,
    sorterIconPos,
    sorterIconScale,
} from "./iconHelpers";
import { buildBelts } from "./buildBelts";
import { buildInserters } from "./buildInserters";
import { UNKNOWN_BUILDING_COLOR } from "./buildingColor";
import { Inserters } from "@/Animation/inserter";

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

/**
 * 沿连接链解析每个建筑的货物类型（上游 → 下游）。
 *
 * 规则：
 *   1. 显式来源（传送带 iconId / 物流塔 storage / 配方产出）直接成为种子，
 *      且不会被上游覆盖 —— 建筑产出物和输入物料本来就不是同一种货物；
 *   2. 类型沿 `outputObjIdx`（以及反向的 `inputObjIdx` 连接）向下游传播；
 *   3. 传送带连通段内做一次无向补全，保留「整条带链统一外观」的旧行为；
 *   4. 四向分流器作为无向汇聚点：任一口拿到类型，其它口连接的带子 / 分拣器
 *      也会拿到（支持一进多出；多进时先到者优先）；
 *   5. 分拣器 `filterId` 仅在上游链仍无类型时兜底；
 *   6. 兜底之后再做一次完整传播，让分拣器 / 分流器后面的带子也能拿到类型。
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
    const addEdge = (from: number, to: number) => {
        if (from < 0 || to < 0 || from === to) return;
        if (!byIndex.has(from) || !byIndex.has(to)) return;
        const list = targets.get(from);
        if (list === undefined) targets.set(from, [to]);
        else if (!list.includes(to)) list.push(to);
    };
    for (const b of buildings) {
        // 正向连接：outputObjIdx 指向下游
        if (b.outputObjIdx >= 0) addEdge(b.index, b.outputObjIdx);
        // 反向兼容：目标记录的 inputObjIdx 也当作一条上游 → 当前 的边。
        // 分拣器 / 物流塔的多出口只登记在目标一侧，单靠 outputObjIdx 会漏。
        if (b.inputObjIdx >= 0) addEdge(b.inputObjIdx, b.index);
    }

    const types = new Map<number, number>();

    /** 从给定种子出发，沿连接链向下游补全类型（只写未定节点） */
    const propagate = (seeds: Iterable<number>) => {
        const queue = [...seeds];
        for (let head = 0; head < queue.length; head++) {
            const source = queue[head];
            const type = types.get(source);
            if (type === undefined) continue;
            for (const next of targets.get(source) ?? []) {
                if (types.has(next)) continue;
                types.set(next, type);
                queue.push(next);
            }
        }
    };

    // 1) 显式来源
    for (const b of buildings) {
        const type = explicitCargoType(b);
        if (type !== null) types.set(b.index, type);
    }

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
    // 容量沿用旧实现：只有带子与分拣器会产生货物
    const cargosMesh = new Cargos(belts.length + inserters.length);
    cargosMesh.setIconTexture(iconTexture);

    // 外观映射：开关关闭时显式 undefined，buildBelts / buildInserters
    // 收到 undefined 后不会往 addTrack 传 appearance → 全部走默认外观。
    // 优先级：调用方选项 > 构建期全局开关 > 默认开启；用 ?? 兜底，
    // 避免显式 false 被 || 吃掉（经验 100005918）。
    const enableCargoAppearance =
        options.enableCargoAppearance ?? BUILD_CARGO_APPEARANCE_ENABLED ?? true;
    const cargoAppearanceMap = enableCargoAppearance
        ? buildCargoAppearanceMap(resolveCargoTypes(buildings))
        : undefined;

    // 其他建筑（元数据盒或 GLB）
    const buildBoxes = (boxes: BlueprintBuilding[]) => {
        const objects: Object3D[] = [];
        const unknownModelIndexes = new Set<number>();

        // 1) 解析每个建筑的模型来源：已加载的外部 GLB 优先，其余回退元数据表
        const resolved: (ResolvedBuildingModel | null)[] = boxes.map((b) => {
            try {
                return resolveBuildingModel(b.modelIndex);
            } catch {
                return null; // resolver 内部已兜底，这里只是双保险
            }
        });

        // 2) 同一模型的实例数过多时整组回退（高模 × 上千实例会明显掉帧）。
        //    **计数口径（方案 D7）**：按「存在 glbName 的建筑数」而不是「已加载 GLB 的建筑数」，
        //    这样 GLB 未到达时不会先把整组判成白模，加载完成后再整组跳回 GLB，
        //    同一蓝图同一设置的渲染结果因此与加载时序无关。
        const glbInstanceCounts = new Map<number, number>();
        if (settings.showRealModels) {
            for (const r of resolved) {
                if (r !== null && r.glbName !== null && r.meta !== undefined)
                    glbInstanceCounts.set(
                        r.modelIndex,
                        (glbInstanceCounts.get(r.modelIndex) ?? 0) + 1
                    );
            }
        }

        // 3) 分组：外部 GLB 组 / 元数据盒回退组
        const glbGroups = new Map<
            number,
            {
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
                (glbInstanceCounts.get(r.modelIndex) ?? 0) <=
                settings.maxInstancesPerModel;
            if (
                settings.showRealModels &&
                withinLimit &&
                r.glb !== null &&
                r.meta !== undefined
            ) {
                let group = glbGroups.get(r.modelIndex);
                if (group === undefined) {
                    group = {
                        model: r.glb,
                        placement: r.placement,
                        tint: r.tint,
                        buildings: [],
                    };
                    glbGroups.set(r.modelIndex, group);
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
                requestBuildingModel(b.modelIndex);
        }

        // 4) GLB 实例化渲染；任一环节出错都整组退回元数据盒，不影响其余建筑
        const anchor = new Matrix4();
        const anchorPos = new Vector3();
        const anchorTrans = new Matrix4();
        const perModelGlbCounts: Record<number, number> = {};
        for (const [modelIndex, group] of glbGroups) {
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
            perModelGlbCounts[modelIndex] = group.buildings.length;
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
        }

        return {
            objects,
            perModelGlbCounts,
            unknownModelIndexes,
            fallbackCount: fallback.length,
        };
    };

    // 图标
    const buildIcons = (
        iconBuildings: BlueprintBuilding[],
        iconBelts: BlueprintBuilding[],
        iconInserters: BlueprintBuilding[],
        iconTexture: IconTexture
    ) => {
        const subscripts = new Map<BlueprintBuilding, string>();
        for (const b of iconBelts) {
            if (b.parameters === null) continue;
            const p = b.parameters as BeltParameters;
            if (p.count === 0) continue;
            let s;
            if (p.count >= 100000)
                s = Math.floor(p.count / 1000).toFixed(0) + "k";
            else s = p.count.toFixed(0);
            subscripts.set(b, s);
        }

        const count =
            iconBuildings.length + iconBelts.length + iconInserters.length;
        const icons = new IconGeometry(count);

        let subscriptsMesh: null | IconSubscript = null;
        const subscriptMap = new Map<
            BlueprintBuilding,
            { startIdx: number; length: number }
        >();
        if (subscripts.size > 0) {
            let numChars = 0;
            for (const s of subscripts.values()) {
                numChars += s.length;
            }
            subscriptsMesh = new IconSubscript(numChars, options.textStyle);
        }
        const pos = new Vector3();

        let subscriptIdx = 0;
        for (let i = 0; i < iconBelts.length; i++) {
            const b = iconBelts[i];
            beltIconPos(b, transforms[b.index][0], pos);
            const iconId = iconTexture.requestIcon(
                (b.parameters as BeltParameters).iconId
            );
            icons.addIcon(b, iconId, pos, beltIconScale);

            const sub = subscripts.get(b);
            if (sub !== undefined) {
                subscriptsMesh!.setText(subscriptIdx, pos, beltIconScale, sub);
                subscriptMap.set(b, {
                    startIdx: subscriptIdx,
                    length: sub.length,
                });
                subscriptIdx += sub.length;
            }
        }

        for (let i = 0; i < iconInserters.length; i++) {
            const b = iconInserters[i];
            sorterIconPos(b, transforms[b.index][0], pos);
            const iconId = iconTexture.requestIcon(itemIconId(b.filterId));
            icons.addIcon(b, iconId, pos, sorterIconScale);
        }

        const buildingIconScale = new Vector2();
        for (let i = 0; i < iconBuildings.length; i++) {
            const b = iconBuildings[i];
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
            icons.addIcon(b, iconId, pos, buildingIconScale);
        }

        if (subscriptsMesh !== null) {
            subscriptsMesh.needsUpdate();
        }
        return {
            icons,
            subscriptsMesh,
            subscriptMap,
            iconCount: count,
            subscriptCount: subscriptIdx,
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
    const built = buildBoxes(boxes);

    if (belts.length)
        meshes.push(
            ...buildBelts(
                transforms,
                belts,
                cargosMesh,
                modelRef,
                cargoAppearanceMap
            )
        );

    // 横梁 mesh 还要交给 `AllBuildings`，帧循环才能每帧写 `cargoMove`
    let insertersMesh: Inserters | null = null;

    if (inserters.length) {
        const [beam, ...parts] = buildInserters(
            transforms,
            inserters,
            cargosMesh,
            modelRef,
            cargoAppearanceMap
        );
        insertersMesh = beam;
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

    return { buildings: buildings3d, stats, iconTexture };
}
