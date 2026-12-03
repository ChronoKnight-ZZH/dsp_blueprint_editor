/**
 * 建筑模型解析器：**外部 GLB 优先，元数据表回退**。
 *
 * 输入：`modelIndex`（游戏协议里的模型号，也是 `buildingMeta` 的键）
 * 输出：`ResolvedBuildingModel`，其中
 *   - `glb`     已加载的外部模型（null = 没有 / 未加载 / 加载失败）
 *   - `placement` GLB 模型空间 → 建筑局部空间（z 轴向上）的矩阵
 *   - `meta`    `@/data/building` 的元数据（始终保留，供 GLB 缺失时回退）
 *
 * 解析链：modelIndex → Item（itemsData 的 models 数组） → Item.icon → 别名表/变形 → 磁盘上的 .glb
 * 任何一步失败都只是 `glb === null`，绝不抛错。
 */

import { Matrix4, Vector3 } from "three";
import { buildingMeta } from "@/data/building";
import type { BuildingMeta } from "@/data/building";
import { itemsMap } from "@/data/items";
import { modelTransformOf } from "@/data/modelTransform";
import type {
    ModelAlign,
    ModelTransform,
    ModelUpAxis,
} from "@/data/modelTransform";
import {
    availableModelNames,
    modelNameCandidates,
    resolveModelName,
} from "./glbAssets";
import type {
    BlueprintBuilding,
    EnergyExchangerParameters,
} from "@/blueprint/parser";
import {
    getLoadedGlbModel,
    loadGlbModel,
    onGlbModelLoaded,
    glbFailedModels,
} from "./glbLoader";
import type { LoadedGlbModel } from "./glbLoader";
import { GRID_HORIZONTAL, HEIGHT_GRID_SIZE } from "@/planet/planetConstants";

/** 模型来源：'glb' 外部模型，'meta' 元数据表回退，'unknown' 两边都没有 */
export type ModelSource = "glb" | "meta" | "unknown";

export interface ResolvedBuildingModel {
    readonly modelIndex: number;
    /** 解析出的 GLB 模型名（不含扩展名）；null = 该建筑没有外部模型 */
    readonly glbName: string | null;
    /** 已加载完成的 GLB；null = 未加载 / 加载失败 / 无外部模型 */
    readonly glb: LoadedGlbModel | null;
    /** 元数据表条目（回退基准） */
    readonly meta: BuildingMeta | undefined;
    /** 真实模型着色（`modelTransform.color`）；null = 不着色，保留模型自身材质 */
    readonly tint: number | null;
    /** GLB 模型空间 → 建筑局部空间（z 轴向上）的放置矩阵；无 GLB 时为单位矩阵 */
    readonly placement: Matrix4;
    readonly source: ModelSource;
}

// ---------------------------------------------------------------- modelIndex → Item

interface ModelItemRef {
    itemId: number;
    itemName: string;
    icon: string;
    /** 该 modelIndex 在 `Item.models` 里的下标，用于四向分流器这类“一个物品多变形”的模型 */
    variantIndex: number;
}

const modelIndexItems = new Map<number, ModelItemRef[]>();

for (const item of itemsMap.values()) {
    for (
        let variantIndex = 0;
        variantIndex < item.models.length;
        variantIndex++
    ) {
        const modelIndex = item.models[variantIndex];
        const ref: ModelItemRef = {
            itemId: item.id,
            itemName: item.name,
            icon: item.icon,
            variantIndex,
        };
        const list = modelIndexItems.get(modelIndex);
        if (list === undefined) modelIndexItems.set(modelIndex, [ref]);
        else list.push(ref);
    }
}

/** modelIndex → GLB 模型名（经 itemsData 的 icon 与别名表）；无匹配返回 null */
export function buildingModelName(modelIndex: number): string | null {
    const refs = modelIndexItems.get(modelIndex);
    if (refs === undefined) return null;
    for (const ref of refs) {
        const name = resolveModelName(ref.icon, ref.variantIndex);
        if (name !== null) return name;
    }
    return null;
}

// ---------------------------------------------------------------- 运行模式变体

/** 能量枢纽的 itemId（itemsData 2209 / modelIndex 45） */
export const ENERGY_EXCHANGER_ITEM_ID = 2209;

/**
 * 能量枢纽模式 → 形态模型（`energy-exchanger-0/1/2`）。
 *
 * 数值对应 `EnergyExchangerMode`：Charge = 1 / StandBy = 0 / Discharge = -1。
 * 三个文件是同一建筑的三套机翼姿态：0 上扬、1 收拢、2 展开。
 * 它们共用 modelIndex 45，只是文件名不同，所以放置矩阵与元数据仍按 45 取。
 * 想换映射只改这张表；文件缺失时 `buildingModelVariant` 返回 null，回退默认模型。
 */
const ENERGY_EXCHANGER_MODE_MODELS: Readonly<Record<number, string>> = {
    1: "energy-exchanger-0",
    0: "energy-exchanger-1",
    [-1]: "energy-exchanger-2",
};

/**
 * itemId + parameters → 形态模型名（目前只有能量枢纽用）。
 * 参数缺失、模式无法识别或文件缺失时返回 null，调用方回退默认模型。
 */
export function energyExchangerVariant(
    itemId: number,
    parameters: unknown
): string | null {
    if (itemId !== ENERGY_EXCHANGER_ITEM_ID) return null;
    const mode = (parameters as EnergyExchangerParameters | null)?.mode;
    if (mode === undefined || mode === null) return null;
    const name = ENERGY_EXCHANGER_MODE_MODELS[mode];
    if (name === undefined || !availableModelNames.has(name)) return null;
    return name;
}

/**
 * 建筑是否要按运行模式换模型（目前只有能量枢纽）。
 * 返回模型名（`resolveBuildingModel` 的第 2 个参数），不需要换时返回 null。
 */
export function buildingModelVariant(
    building: BlueprintBuilding
): string | null {
    return energyExchangerVariant(building.itemId, building.parameters);
}

// ---------------------------------------------------------------- 放置参数

const DEG_TO_RAD = Math.PI / 180;

const DEFAULT_UP_AXIS: ModelUpAxis = "y";
const DEFAULT_ALIGN: ModelAlign = "height";
/**
 * 按高度自动缩放时的收紧区间。
 *
 * `buildingMeta` 里的 box 高度是**近似值**（部分条目只是占位盒），而个别 GLB 的实测高度
 * 与它差了数倍。若不加限制，等比缩放到元数据盒高度会把这些模型压成一个点。
 * 实测多数模型与元数据盒高度在 1:1 附近（制造台 4.65/4.6、熔炉 3.98/3.8、
 * 射线接收站 10.4/10.0），因此 1/3 ~ 3 倍足以覆盖正常偏差，超出的用
 * `src/data/modelTransform.ts` 里的 `scale` 逐条修正。
 */
const AUTO_SCALE_MIN = 1 / 3;
const AUTO_SCALE_MAX = 3;

const _size = new Vector3();
const _center = new Vector3();

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/**
 * 计算 GLB 模型空间 → 建筑局部空间（z 向上）的放置矩阵。
 *
 * 建筑局部空间约定（与 `buildingMeta.unitBoxTrans` 完全一致）：
 *   x / y 是水平方向，+z 指向星球法线（向上）。
 *   `meta.boxSize = [x 宽, y 深, 高度]`，`meta.boxCenter = [x, y, z]`。
 *
 * 变换顺序：等比缩放 → 旋转（Roll 绕 Y → Pitch 绕 X → Yaw 绕 Z）→ 平移到盒心 → 叠加偏移。
 * 偏移乘在最后一步的平移量上，因此**不受旋转影响**（永远沿建筑格子的 x/y/z 走）。
 */
export function buildModelPlacement(
    glb: LoadedGlbModel,
    meta: BuildingMeta | undefined,
    modelIndex: number,
    /** 仅用于单测注入固定变换，避免测试依赖表里可随时调整的调参值 */
    transformOverride?: Readonly<ModelTransform>
): Matrix4 {
    const t = transformOverride ?? modelTransformOf(modelIndex);
    const upAxis = t.upAxis ?? DEFAULT_UP_AXIS;
    const align = t.align ?? DEFAULT_ALIGN;

    // 1) glTF 空间 → 建筑局部空间：glTF 是 y-up，绕 X 轴 +90° 把 +y 映射到 +z
    const orient = new Matrix4();
    if (upAxis === "y") orient.makeRotationX(Math.PI / 2);

    glb.bbox.getSize(_size);
    glb.bbox.getCenter(_center);
    // 旋转前，模型在“上”方向上的原始尺寸
    const modelHeight = upAxis === "y" ? _size.y : _size.z;

    let scale = t.scale ?? 1;
    let targetX = 0;
    let targetY = 0;
    let targetZ: number;

    if (meta !== undefined) {
        const boxHeight = meta.boxSize[2];
        const [centerX, centerY, centerZ] = meta.boxCenter;
        if (align === "height" && modelHeight > 1e-6)
            scale *= clamp(
                boxHeight / modelHeight,
                AUTO_SCALE_MIN,
                AUTO_SCALE_MAX
            );
        targetX = centerX;
        targetY = centerY;
        targetZ = centerZ;
    } else {
        // 没有元数据：把模型底面贴到原点平面（仅当调用方明确允许时才用）
        targetZ = (modelHeight * scale) / 2;
    }

    // 2) 朝向修正：Roll(绕 Y) → Pitch(绕 X) → Yaw(绕 Z)
    const rotation = new Matrix4();
    if (t.roll)
        rotation.multiply(new Matrix4().makeRotationY(t.roll * DEG_TO_RAD));
    if (t.pitch)
        rotation.premultiply(new Matrix4().makeRotationX(t.pitch * DEG_TO_RAD));
    if (t.yaw)
        rotation.premultiply(new Matrix4().makeRotationZ(t.yaw * DEG_TO_RAD));

    // 3) 模型自身的变换：旋转 · 缩放 · 轴向转换（缩放是等比的，与旋转可交换）
    const entity = new Matrix4()
        .multiply(rotation)
        .multiply(new Matrix4().makeScale(scale, scale, scale))
        .multiply(orient);

    // 4) 平移：把变换后的盒心对到「元数据盒心 + 格单位偏移」
    const offsetCenter = _center.clone().applyMatrix4(entity);
    const placement = new Matrix4().makeTranslation(
        targetX + t.x * GRID_HORIZONTAL - offsetCenter.x,
        targetY + t.y * GRID_HORIZONTAL - offsetCenter.y,
        targetZ + t.z * HEIGHT_GRID_SIZE - offsetCenter.z
    );
    placement.multiply(entity);
    return placement;
}

// ---------------------------------------------------------------- 解析缓存

const resolvedCache = new Map<string, ResolvedBuildingModel>();
const requested = new Set<string>();
const changeListeners = new Set<() => void>();

/** 解析缓存键：同一个 modelIndex 可能有多个形态（能量枢纽），按模型名区分 */
function resolveCacheKey(
    modelIndex: number,
    variantName: string | null
): string {
    return variantName === null
        ? String(modelIndex)
        : `${modelIndex}::${variantName}`;
}

/**
 * 解析某个模型号对应的最终渲染模型（GLB 优先 + 元数据回退），结果按
 * `modelIndex + 形态名` 缓存。
 *
 * `variantName` 用于「同一个 modelIndex 按状态换模型」的建筑（目前只有能量枢纽，
 * 见 `buildingModelVariant`）：放置矩阵与元数据仍按 modelIndex 取，只有 GLB 文件不同。
 */
export function resolveBuildingModel(
    modelIndex: number,
    variantName: string | null = null
): ResolvedBuildingModel {
    const cacheKey = resolveCacheKey(modelIndex, variantName);
    const cached = resolvedCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const meta = buildingMeta.get(modelIndex);
    let glbName: string | null = null;
    let glb: LoadedGlbModel | null = null;
    let placement = new Matrix4();

    try {
        glbName = variantName ?? buildingModelName(modelIndex);
        if (glbName !== null) {
            glb = getLoadedGlbModel(glbName);
            if (glb !== null)
                placement = buildModelPlacement(glb, meta, modelIndex);
        }
    } catch (e) {
        // 解析/放置任何异常 → 保持 meta 回退
        console.warn(
            `[glb] modelIndex ${modelIndex} 解析失败，回退元数据表`,
            e
        );
        glb = null;
        placement = new Matrix4();
    }

    const source: ModelSource =
        glb !== null && meta !== undefined
            ? "glb"
            : meta !== undefined
            ? "meta"
            : "unknown";
    const result: ResolvedBuildingModel = {
        modelIndex,
        glbName,
        glb,
        meta,
        tint: modelTransformOf(modelIndex).color ?? null,
        placement,
        source,
    };
    resolvedCache.set(cacheKey, result);
    return result;
}

/**
 * 按需请求某个建筑的 GLB（fire-and-forget）。
 *
 * - 只在“有外部模型但还没加载”时才真正发请求；同一个「modelIndex + 形态」只请求一次
 * - 加载器内部再做并发去重、超时和失败负缓存
 * - 成功后触发 `onBuildingModelsChanged`，渲染层据此重建场景
 */
export function requestBuildingModel(
    modelIndex: number,
    variantName: string | null = null
): void {
    const resolved = resolveBuildingModel(modelIndex, variantName);
    if (resolved.glbName === null || resolved.glb !== null) return;
    const cacheKey = resolveCacheKey(modelIndex, variantName);
    if (requested.has(cacheKey)) return;
    requested.add(cacheKey);
    // 失败也只会 resolve(null)，渲染继续保持元数据表回退
    void loadGlbModel(resolved.glbName);
}

/** 外部模型加载完成（导致解析结果变化）时回调；返回取消订阅函数 */
export function onBuildingModelsChanged(cb: () => void): () => void {
    changeListeners.add(cb);
    return () => {
        changeListeners.delete(cb);
    };
}

onGlbModelLoaded(() => {
    // 有模型到达 → 解析缓存失效，通知渲染层重建
    resolvedCache.clear();
    for (const cb of changeListeners) {
        try {
            cb();
        } catch (e) {
            console.warn("[glb] 模型变更监听器抛错（已忽略）", e);
        }
    }
});

// ---------------------------------------------------------------- 映射报告（可复核）

export interface ModelMappingEntry {
    modelIndex: number;
    itemId: number | null;
    itemName: string;
    icon: string;
    variantIndex: number;
    /** 解析出的 GLB 模型名；null = 未匹配 */
    glbName: string | null;
    /** 该图标名下的所有候选文件名（含别名与 LOD 回退） */
    candidates: string[];
}

export interface ModelMappingReport {
    /** 磁盘上实际存在的 GLB 数量与文件名 */
    availableFiles: string[];
    /** 已匹配到 GLB 的模型号 */
    mapped: ModelMappingEntry[];
    /** 未匹配（回退元数据表）的模型号 */
    unmappedBuildings: ModelMappingEntry[];
    /** 有 GLB 但缺少元数据、目前无法渲染的模型号 */
    missingMetaModels: ModelMappingEntry[];
    /** 磁盘上存在但没有被任何模型使用的文件 */
    unusedFiles: string[];
    /** 加载失败的模型名 */
    failedModels: string[];
}

/**
 * 生成映射报告（运行时权威版本）。
 * 实现报告里的静态表格就是用它核对出来的。
 */
export function getModelMappingReport(): ModelMappingReport {
    const mapped: ModelMappingEntry[] = [];
    const unmapped: ModelMappingEntry[] = [];
    const registered = new Set<string>();

    const toEntry = (modelIndex: number): ModelMappingEntry => {
        const refs = modelIndexItems.get(modelIndex) ?? [];
        // 同一 modelIndex 可能被多个 Item 引用（例如蓄电器 / 蓄电器（满）共用 model 46），
        // 所有引用图标名下的候选文件都要登记，否则会误报“未使用文件”
        for (const r of refs) {
            for (const c of modelNameCandidates(r.icon, r.variantIndex)) {
                if (availableModelNames.has(c)) registered.add(c);
            }
        }
        const ref = refs[0];
        const icon = ref?.icon ?? "";
        const variantIndex = ref?.variantIndex ?? 0;
        const candidates =
            icon === "" ? [] : modelNameCandidates(icon, variantIndex);
        return {
            modelIndex,
            itemId: ref?.itemId ?? null,
            itemName: ref?.itemName ?? "(itemsData 未登记)",
            icon,
            variantIndex,
            glbName: buildingModelName(modelIndex),
            candidates,
        };
    };

    const modelIndexes = Array.from(buildingMeta.keys()).sort((a, b) => a - b);
    for (const modelIndex of modelIndexes) {
        const entry = toEntry(modelIndex);
        if (entry.glbName === null) unmapped.push(entry);
        else mapped.push(entry);
    }

    const missingMeta: ModelMappingEntry[] = [];
    for (const modelIndex of Array.from(modelIndexItems.keys()).sort(
        (a, b) => a - b
    )) {
        if (buildingMeta.has(modelIndex)) continue;
        const entry = toEntry(modelIndex);
        if (entry.glbName !== null) missingMeta.push(entry);
    }

    // 别名表里登记的备选文件（例如 assembler-mk-1-lod2_0）在 toEntry 里已随候选加入 registered，
    // 因此这里不需要再处理别名。
    const unusedFiles = Array.from(availableModelNames)
        .filter((name) => !registered.has(name))
        .sort();

    return {
        availableFiles: Array.from(availableModelNames).sort(),
        mapped,
        unmappedBuildings: unmapped,
        missingMetaModels: missingMeta,
        unusedFiles,
        failedModels: Array.from(glbFailedModels()).sort(),
    };
}
