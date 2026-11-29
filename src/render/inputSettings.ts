/**
 * 键鼠操作设置（设置面板与渲染层共享的全局响应式单例）。
 *
 * 保存位置是 **localStorage**：刷新、重开标签页都保留 —— 键鼠习惯属于长期偏好，
 * 与渲染设置的 sessionStorage（刷新即清）刻意不同。
 * 存档沿用扁平的 `{ pan, rotate, rotateSpeed }` 结构（与首版一致，老存档直接可读）。
 *
 * 生效方式是**立即生效**：`PlanetMapControls` 在按下鼠标时才读 `bindings`，
 * 灵敏度也是控件字段本身，既不重建场景，也不需要重新导入蓝图。
 * `BlueprintEditor.vue` 用 `watchEffect` 把这里的值快照推给控件。
 */

import { reactive } from "vue";
import {
    clampRotateSpeed,
    createDefaultBindings,
    findBindingConflict,
    normalizeBindings,
    snapshotBindings,
    ROTATE_SPEED_DEFAULT,
    type InputBindings,
} from "./inputBindings";

/** 面板与控件看到的完整设置项 */
export interface InputSettingsState {
    /** 相机 / 地图的按键绑定 */
    bindings: InputBindings;
    /** 视角操作灵敏度（倍率，区间见 `ROTATE_SPEED_MIN / MAX`） */
    rotateSpeed: number;
}

// 键鼠设置保存键名
const STORAGE_KEY = "dsp-blueprint-editor:input-settings";

/** 校验并补齐外部数据：按键绑定交给 `normalizeBindings`，灵敏度单独夹范围 */
export function normalizeInputSettings(raw: unknown): InputSettingsState {
    const source = (raw !== null && typeof raw === "object"
        ? raw
        : {}) as { pan?: unknown; rotate?: unknown; rotateSpeed?: unknown };
    return {
        bindings: normalizeBindings(source),
        rotateSpeed: clampRotateSpeed(source.rotateSpeed),
    };
}

function loadSettings(): InputSettingsState {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw === null)
            return {
                bindings: createDefaultBindings(),
                rotateSpeed: ROTATE_SPEED_DEFAULT,
            };
        return normalizeInputSettings(JSON.parse(raw));
    } catch {
        // localStorage 不可用（隐私模式等）或数据损坏 → 静默使用默认值
        return {
            bindings: createDefaultBindings(),
            rotateSpeed: ROTATE_SPEED_DEFAULT,
        };
    }
}

/** 全局共享的响应式设置；模块导入时即从 localStorage 恢复 */
export const inputSettings = reactive(loadSettings());

/**
 * 按键绑定（= `inputSettings.bindings`，同一份响应式对象）。
 *
 * 单独导出是为了让设置面板的 `v-model` 直接绑到 `pan` / `rotate` 对象上，
 * 写回后仍会被下面的持久化 watch 捕获。
 */
export const inputBindings = inputSettings.bindings;

/** 当前是否存在「两个动作撞在同一输入 + 修饰键」的冲突（设置面板提示用） */
export function hasBindingConflict(): boolean {
    return findBindingConflict(inputSettings.bindings);
}

/** 写回 localStorage；失败只影响「下次打开还保留」，不影响当前会话生效 */
export function persistInputSettings(): void {
    try {
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                ...snapshotBindings(inputSettings.bindings),
                rotateSpeed: inputSettings.rotateSpeed,
            })
        );
    } catch {
        // 配额或隐私模式写入失败：忽略
    }
}

/** 恢复出厂设置（按住滚轮 = 拖动、右键 = 视角、灵敏度 1.0）并立即落盘 */
export function resetInputSettings(): void {
    const defaults = createDefaultBindings();
    inputSettings.bindings.pan.device = defaults.pan.device;
    inputSettings.bindings.pan.modifier = defaults.pan.modifier;
    inputSettings.bindings.rotate.device = defaults.rotate.device;
    inputSettings.bindings.rotate.modifier = defaults.rotate.modifier;
    inputSettings.rotateSpeed = ROTATE_SPEED_DEFAULT;
    persistInputSettings();
}

/** 推给控件的快照（普通对象 + 数值，planet 层不碰 Vue 代理） */
export interface InputSettingsSnapshot {
    bindings: InputBindings;
    rotateSpeed: number;
}

export function inputSettingsSnapshot(): InputSettingsSnapshot {
    return {
        bindings: snapshotBindings(inputSettings.bindings),
        rotateSpeed: inputSettings.rotateSpeed,
    };
}
