/**
 * 相机键鼠绑定的纯数据层（无 Vue / 无 DOM 依赖）。
 *
 * 拆成两个文件的原因：`src/planet/**` 与 `src/lib/**` 必须保持 Vue-free，
 * `PlanetMapControls` 只能吃普通对象与纯函数；响应式单例与 localStorage
 * 在 `@/render/inputSettings`，由编辑器设置面板与 `BlueprintEditor.vue` 使用。
 *
 * 约定：
 * - **滚轮滚动恒为缩放**（走 `onMouseWheel`），不参与绑定、也不可改；
 * - 绑定里的 `wheel` 指**按住滚轮拖动**（`event.button === 1`，即中键按下）；
 * - 每个动作只绑一个「输入 + 修饰键」组合；两个动作撞上同一组合时，
 *   由设置面板提示冲突并让用户添加修饰键（`findBindingConflict`）。
 */

/** 可绑定的输入；`none` = 不绑定（保留给「清除某个动作」与恢复默认时使用） */
export type InputDevice = "none" | "left" | "wheel" | "right";

/** 按住哪个修饰键才触发；`none` = 不按住任何修饰键才触发 */
export type InputModifier = "none" | "ctrl" | "shift" | "alt";

/** 可绑定的相机动作（设置面板「区域一：相机 / 地图」的两行） */
export type CameraAction = "pan" | "rotate";

export interface InputBinding {
    device: InputDevice;
    modifier: InputModifier;
}

export interface InputBindings {
    /** 拖动：沿球面平移视线锚点 */
    pan: InputBinding;
    /** 视角：绕锚点转方位 + 改俯仰 */
    rotate: InputBinding;
}

/** 下拉可选的输入（顺序即 UI 顺序；`none` 不在下拉里出现） */
export const INPUT_DEVICES: readonly InputDevice[] = ["left", "wheel", "right"];

/** 下拉可选的修饰键（`none` 是默认项） */
export const INPUT_MODIFIERS: readonly InputModifier[] = [
    "none",
    "ctrl",
    "shift",
    "alt",
];

/** 动作顺序：按下同一个键且绑定冲突时，靠前的动作优先 */
export const CAMERA_ACTIONS: readonly CameraAction[] = ["pan", "rotate"];

/**
 * 视角操作灵敏度（`PlanetMapControls.rotateSpeed` 的倍率）。
 *
 * 每像素转角 = `fov / 画布高度 × rotateSpeed`，所以 1.0 = 「竖直拖满一屏正好转 50°」。
 * 下限 0.5 防止慢到点不动，上限 2.5 防止一小段抖动就把视角甩飞。
 */
export const ROTATE_SPEED_MIN = 0.5;
export const ROTATE_SPEED_MAX = 2.5;
export const ROTATE_SPEED_STEP = 0.1;
export const ROTATE_SPEED_DEFAULT = 1.0;

/** 把外部值（localStorage / 宿主注入）收敛到合法区间；非有限数回落到默认 */
export function clampRotateSpeed(value: unknown): number {
    if (typeof value !== "number" || !Number.isFinite(value))
        return ROTATE_SPEED_DEFAULT;
    return Math.min(ROTATE_SPEED_MAX, Math.max(ROTATE_SPEED_MIN, value));
}

/** 出厂默认：按住滚轮拖动 = 平移地图，右键拖动 = 改视角 */
export function createDefaultBindings(): InputBindings {
    return {
        pan: { device: "wheel", modifier: "none" },
        rotate: { device: "right", modifier: "none" },
    };
}

/** 鼠标的按下键 → 输入设备（1 = 中键 = 按住滚轮）；其余键不识别 */
export function buttonToDevice(button: number): InputDevice | null {
    switch (button) {
        case 0:
            return "left";
        case 1:
            return "wheel";
        case 2:
            return "right";
        default:
            return null;
    }
}

/** 事件上的修饰键状态；MouseEvent / PointerEvent 都满足该结构 */
export interface ModifierFlags {
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
}

/**
 * 修饰键是否匹配：
 * - `none` 要求**一个修饰键都没按**，这样「Ctrl + 某键」还能留给别的绑定；
 * - 指定修饰键时只要求该键按下（同时按下其他修饰键不额外追究）。
 */
function modifierMatches(modifier: InputModifier, e: ModifierFlags): boolean {
    if (modifier === "none")
        return !e.ctrlKey && !e.shiftKey && !e.altKey;
    if (modifier === "ctrl") return e.ctrlKey;
    if (modifier === "shift") return e.shiftKey;
    return e.altKey;
}

/**
 * 解析「按下某个鼠标键」应当执行的相机动作。
 *
 * @returns 命中的动作；`null` 表示该键（在当前修饰键状态下）没有绑定，控件不做任何事
 */
export function resolveCameraAction(
    bindings: InputBindings,
    button: number,
    e: ModifierFlags
): CameraAction | null {
    const device = buttonToDevice(button);
    if (device === null) return null;

    for (const action of CAMERA_ACTIONS) {
        const binding = bindings[action];
        if (binding.device !== device) continue;
        if (modifierMatches(binding.modifier, e)) return action;
    }
    return null;
}

/** 两个动作是否绑到了完全相同的「输入 + 修饰键」（设置面板据此提示冲突） */
export function findBindingConflict(bindings: InputBindings): boolean {
    const seen = new Set<string>();
    for (const action of CAMERA_ACTIONS) {
        const binding = bindings[action];
        if (binding.device === "none") continue;
        const key = `${binding.device}+${binding.modifier}`;
        if (seen.has(key)) return true;
        seen.add(key);
    }
    return false;
}

/** 深拷贝成普通对象：传给控件用，避免把 Vue 代理漏进 planet 层 */
export function snapshotBindings(bindings: InputBindings): InputBindings {
    return {
        pan: {
            device: bindings.pan.device,
            modifier: bindings.pan.modifier,
        },
        rotate: {
            device: bindings.rotate.device,
            modifier: bindings.rotate.modifier,
        },
    };
}

const DEVICE_SET = new Set<InputDevice>(["none", ...INPUT_DEVICES]);
const MODIFIER_SET = new Set<InputModifier>(["none", ...INPUT_MODIFIERS]);

function readBinding(raw: unknown, fallback: InputBinding): InputBinding {
    if (raw === null || typeof raw !== "object") return fallback;
    const source = raw as { device?: unknown; modifier?: unknown };
    const device =
        typeof source.device === "string" &&
        DEVICE_SET.has(source.device as InputDevice)
            ? (source.device as InputDevice)
            : fallback.device;
    const modifier =
        typeof source.modifier === "string" &&
        MODIFIER_SET.has(source.modifier as InputModifier)
            ? (source.modifier as InputModifier)
            : fallback.modifier;
    return { device, modifier };
}

/**
 * 校验并补齐外部数据（localStorage 恢复、宿主注入都走这里）。
 *
 * 未知字段静默忽略并回落到默认值：旧版本存档 / 手改的 localStorage
 * 不应该让相机键鼠失灵。
 */
export function normalizeBindings(raw: unknown): InputBindings {
    const defaults = createDefaultBindings();
    if (raw === null || typeof raw !== "object") return defaults;
    const source = raw as { pan?: unknown; rotate?: unknown };
    return {
        pan: readBinding(source.pan, defaults.pan),
        rotate: readBinding(source.rotate, defaults.rotate),
    };
}
