/**
 * 新旧布局开关。
 *
 * 两套布局（`src/App.vue` 工作台 / `src/legacy/AppLegacy.vue` 旧页面）**互斥挂载**：
 * `main.ts` 启动时读这里决定挂哪个，切换时写入后整页刷新。
 * 之所以不做无刷新热切换：两套壳各自初始化 WebGL、键盘监听与全局样式，
 * 卸载时序难以保证；刷新最稳，代价只是当前蓝图需要重新打开。
 *
 * 这里不读 window，storage 可注入，便于在 node 环境单测。
 */

export type LayoutMode = "workbench" | "legacy";

export const LAYOUT_MODE_STORAGE_KEY = "dsp-blueprint-editor:layout-mode";

/** 缺省与非法值都回落到旧布局，旧版仍是默认入口；新版需用户主动切换 */
export const DEFAULT_LAYOUT_MODE: LayoutMode = "legacy";

/** 只用到读写两个方法；单测直接传内存实现，不必依赖 jsdom */
type ModeStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): ModeStorage | null {
    try {
        return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
        // 隐私模式下访问 localStorage 可能直接抛错
        return null;
    }
}

/** 只认 `"workbench"`；缺省 / 被篡改 / 读取失败一律回到默认的旧布局 */
export function readLayoutMode(store: ModeStorage | null = defaultStorage()): LayoutMode {
    try {
        return store?.getItem(LAYOUT_MODE_STORAGE_KEY) === "workbench"
            ? "workbench"
            : DEFAULT_LAYOUT_MODE;
    } catch {
        return DEFAULT_LAYOUT_MODE;
    }
}

/** 返回是否写入成功；失败只影响「刷新后保持」，当前会话仍按传入值处理 */
export function writeLayoutMode(
    mode: LayoutMode,
    store: ModeStorage | null = defaultStorage()
): boolean {
    if (!store) return false;
    try {
        store.setItem(LAYOUT_MODE_STORAGE_KEY, mode);
        return true;
    } catch {
        return false;
    }
}

/** 切换布局：先落盘再整页刷新，由 `main.ts` 重新分流 */
export function applyLayoutMode(mode: LayoutMode): void {
    writeLayoutMode(mode);
    if (typeof location !== "undefined") location.reload();
}
