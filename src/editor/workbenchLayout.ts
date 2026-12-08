/**
 * 工作台布局（左侧栏 / 右侧栏 / 底部面板的显隐与尺寸）。
 *
 * 三块区域是**同一个应用的常驻骨架**，不再是「点按钮弹出的浮层」：
 * 显隐与宽高都写进 localStorage，刷新后保持；窄屏下由 CSS 切成浮层，
 * 这里只负责数据，不读 window（便于单测与 SSR 安全）。
 */

import { reactive } from "vue";

export type WorkbenchPanel = "left" | "right" | "bottom";

export interface WorkbenchLayout {
    left: { visible: boolean; width: number };
    right: { visible: boolean; width: number };
    bottom: { visible: boolean; height: number };
}

/** 尺寸边界：底部面板的上限依赖视口高度，由调用方传入 */
export const WORKBENCH_LIMITS = {
    left: { min: 200, max: 480, default: 260 },
    right: { min: 220, max: 560, default: 320 },
    bottom: { min: 120, default: 220 },
} as const;

export const WORKBENCH_STORAGE_KEY = "dsp-blueprint-editor:workbench-layout";

/** 只用到读写两个方法；单测直接传内存实现，不必依赖 jsdom */
type LayoutStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): LayoutStorage | null {
    try {
        return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
        // 隐私模式下访问 localStorage 可能直接抛错
        return null;
    }
}

export function defaultLayout(): WorkbenchLayout {
    return {
        // 左侧固定为资源管理器，右侧是属性/操作/统计，底部面板默认收起
        left: { visible: true, width: WORKBENCH_LIMITS.left.default },
        right: { visible: true, width: WORKBENCH_LIMITS.right.default },
        bottom: { visible: false, height: WORKBENCH_LIMITS.bottom.default },
    };
}

/** 把宽/高夹到合法区间；底部上限 = 视口高度的 60%，避免把 3D 视口挤没 */
export function clampLayoutSize(
    panel: WorkbenchPanel,
    value: number,
    viewportHeight = 0
): number {
    if (!Number.isFinite(value))
        return panel === "bottom"
            ? WORKBENCH_LIMITS.bottom.default
            : WORKBENCH_LIMITS[panel].default;
    const rounded = Math.round(value);
    if (panel === "bottom") {
        const limit = WORKBENCH_LIMITS.bottom;
        const max =
            viewportHeight > 0
                ? Math.max(limit.min, Math.round(viewportHeight * 0.6))
                : 640;
        return Math.min(max, Math.max(limit.min, rounded));
    }
    const limit = WORKBENCH_LIMITS[panel];
    return Math.min(limit.max, Math.max(limit.min, rounded));
}

export function loadLayout(store: LayoutStorage | null = defaultStorage()): WorkbenchLayout {
    const layout = defaultLayout();
    try {
        const raw = store?.getItem(WORKBENCH_STORAGE_KEY) ?? null;
        if (raw === null) return layout;
        const saved = JSON.parse(raw) as {
            left?: { visible?: unknown; width?: unknown };
            right?: { visible?: unknown; width?: unknown };
            bottom?: { visible?: unknown; height?: unknown };
        };

        for (const panel of ["left", "right"] as const) {
            const entry = saved[panel];
            if (!entry || typeof entry !== "object") continue;
            if (typeof entry.visible === "boolean")
                layout[panel].visible = entry.visible;
            if (typeof entry.width === "number")
                layout[panel].width = clampLayoutSize(panel, entry.width);
        }

        const bottom = saved.bottom;
        if (bottom && typeof bottom === "object") {
            if (typeof bottom.visible === "boolean")
                layout.bottom.visible = bottom.visible;
            if (typeof bottom.height === "number")
                layout.bottom.height = clampLayoutSize(
                    "bottom",
                    bottom.height
                );
        }
    } catch {
        // localStorage 不可用（隐私模式）或数据损坏 → 静默使用默认布局
    }
    return layout;
}

/** 全局共享的响应式布局；模块导入时即从 localStorage 恢复 */
export const layout = reactive(loadLayout());

export function persistLayout(store: LayoutStorage | null = defaultStorage()): void {
    try {
        store?.setItem(
            WORKBENCH_STORAGE_KEY,
            JSON.stringify({
                left: { ...layout.left },
                right: { ...layout.right },
                bottom: { ...layout.bottom },
            })
        );
    } catch {
        // 写失败只影响「刷新后保持」，不影响当前会话
    }
}

export function togglePanel(panel: WorkbenchPanel): void {
    layout[panel].visible = !layout[panel].visible;
}

export function resetLayout(): void {
    const next = defaultLayout();
    layout.left.visible = next.left.visible;
    layout.left.width = next.left.width;
    layout.right.visible = next.right.visible;
    layout.right.width = next.right.width;
    layout.bottom.visible = next.bottom.visible;
    layout.bottom.height = next.bottom.height;
}
