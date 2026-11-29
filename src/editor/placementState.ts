import { reactive } from "vue";
import { variantsOf } from "@/data/buildingCategories";

export type EditorMode = "idle" | "placing" | "deleting" | "reforming";

export type AppMode = "preview" | "edit";

export interface PlacementState {
    appMode: AppMode;
    mode: EditorMode;
    categoryIndex: number; // 1-9
    selectedItemId: number | null;
    selectedModelIndex: number | null;
    yaw: number; // rotation in degrees (0, 90, 180, 270)
    freePlacement: boolean; // Shift held
    /** 地基模式当前使用的颜色槽位（0..31，16..31 为自定义色） */
    reformColorSlot: number;
    /**
     * 传送带建造高度（终点高度，高度格，0 = 地面层）。
     * ↑/↓ 每次 ±1（步进量取自 `data/阶梯高度传送带.json` 的 z 轴步进）；
     * A 点落在建筑口/已有传送带上时继承其高度并写入本字段，
     * 之后 ↑/↓ 改的是**终点**高度，起点与终点不同时自动生成坡度（见 beltLine 的 slopeProfile）。
     */
    beltZ: number;
    /** 传送带终点拧转角度（度），→ 方向为正；建造时由 A 点角度插值到该角度。 */
    beltTilt: number;
}

/** 传送带高度范围：游戏样本 `data/传送带最高49层.json` 最高 z=48（共 49 层） */
export const BELT_Z_MIN = 0;
export const BELT_Z_MAX = 48;

const state = reactive<PlacementState>({
    appMode: "preview",
    mode: "idle",
    categoryIndex: 1,
    selectedItemId: null,
    selectedModelIndex: null,
    yaw: 0,
    freePlacement: false,
    reformColorSlot: 0,
    beltZ: 0,
    beltTilt: 0,
});

export function enterEditMode() {
    state.appMode = "edit";
    state.mode = "idle";
    state.selectedItemId = null;
    state.selectedModelIndex = null;
}

export function exitEditMode() {
    state.appMode = "preview";
    state.mode = "idle";
    state.selectedItemId = null;
    state.selectedModelIndex = null;
    state.yaw = 0;
    state.freePlacement = false;
    state.beltZ = 0;
    state.beltTilt = 0;
}
export function usePlacement() {
    return state;
}

export function resetToIdle() {
    state.mode = "idle";
    state.selectedItemId = null;
    state.selectedModelIndex = null;
}

export function selectBuilding(itemId: number, modelIndex: number) {
    state.mode = "placing";
    state.selectedItemId = itemId;
    state.selectedModelIndex = modelIndex;
    state.yaw = 0;
    state.beltZ = 0;
    state.beltTilt = 0;
}

/** 设置传送带放置高度（层）：夹在 [BELT_Z_MIN, BELT_Z_MAX]，保留 0.1 精度 */
export function setBeltZ(z: number): number {
    const v = Math.min(BELT_Z_MAX, Math.max(BELT_Z_MIN, z));
    state.beltZ = Math.round(v * 10) / 10;
    return state.beltZ;
}

/** ↑/↓：按整层调整传送带放置高度，返回调整后的高度 */
export function adjustBeltZ(delta: number): number {
    return setBeltZ(state.beltZ + delta);
}

/** 设置传送带拧转角度：夹在 [-180°, 180°]，保留正负方向。 */
export function setBeltTilt(tilt: number): number {
    state.beltTilt = Math.max(-180, Math.min(180, tilt));
    return state.beltTilt;
}

/**
 * ←/→：每次按 15° 调整传送带拧转角度。
 * 越界后循环（不回弹到 0）：180° 再加 → -165°，-180° 再减 → +165°，
 * 与游戏一致（0 → -180 → 0 → +180 → 0 的连续拧转）。
 */
export function adjustBeltTilt(delta: number): number {
    let v = state.beltTilt + delta;
    while (v > 180) v -= 360;
    while (v < -180) v += 360;
    state.beltTilt = Math.round(v * 10) / 10;
    return state.beltTilt;
}

/** 选择地基：进入地基模式（铺/涂一格），不做建筑放置 */
export function selectFoundation() {
    state.mode = "reforming";
    state.selectedItemId = 1131; // 地基 itemId
    state.selectedModelIndex = null;
    state.yaw = 0;
}

export function enterDeleteMode() {
    state.mode = "deleting";
    state.selectedItemId = null;
    state.selectedModelIndex = null;
}

export function rotateBuilding() {
    state.yaw = (state.yaw + 90) % 360;
}

/**
 * 切换到下一个"变形样式"（四向分流器的三种形态等）。
 * 形态就是模型序号，直接改 selectedModelIndex，预览与放置都会用新模型。
 * @returns 切换后的模型序号；该建筑没有变形（或未选建筑）返回 null
 */
export function cycleBuildingVariant(): number | null {
    if (state.selectedItemId === null) return null;
    const variants = variantsOf(state.selectedItemId);
    if (variants.length === 0) return null;
    const i = variants.indexOf(state.selectedModelIndex ?? -1);
    const next = variants[(i + 1) % variants.length];
    state.selectedModelIndex = next;
    return next;
}
