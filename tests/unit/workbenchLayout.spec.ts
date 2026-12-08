/**
 * 工作台布局只有「显隐 + 尺寸」两组状态，但边界夹取和持久化是最容易回归的部分：
 * 拖动分隔条时传进来的可能是 NaN、负数或超出视口的数值，localStorage 里也可能是
 * 上一版本留下的旧结构。这里用内存版 Storage 覆盖这些路径，测试本身不依赖 jsdom。
 */

import {
    WORKBENCH_LIMITS,
    WORKBENCH_STORAGE_KEY,
    clampLayoutSize,
    defaultLayout,
    loadLayout,
    persistLayout,
    resetLayout,
    layout,
    togglePanel,
} from "@/editor/workbenchLayout";

/** 最小可用的 Storage 替身：只实现工作台用到的两个方法 */
function memoryStorage(initial?: string) {
    const data = new Map<string, string>();
    if (initial !== undefined) data.set(WORKBENCH_STORAGE_KEY, initial);
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => {
            data.set(key, value);
        },
    };
}

describe("workbenchLayout", () => {
    beforeEach(() => resetLayout());

    it("默认值：左右侧栏可见，底部面板收起", () => {
        const defaults = defaultLayout();
        expect(defaults.left).toEqual({
            visible: true,
            width: WORKBENCH_LIMITS.left.default,
        });
        expect(defaults.right).toEqual({
            visible: true,
            width: WORKBENCH_LIMITS.right.default,
        });
        expect(defaults.bottom).toEqual({
            visible: false,
            height: WORKBENCH_LIMITS.bottom.default,
        });
    });

    it("宽度夹到 200–480，底部高度夹到 120–60% 视口", () => {
        expect(clampLayoutSize("left", 10)).toBe(WORKBENCH_LIMITS.left.min);
        expect(clampLayoutSize("left", 9999)).toBe(WORKBENCH_LIMITS.left.max);
        expect(clampLayoutSize("right", 300.4)).toBe(300);

        expect(clampLayoutSize("bottom", 10)).toBe(WORKBENCH_LIMITS.bottom.min);
        // 1000px 视口的 60% = 600
        expect(clampLayoutSize("bottom", 9999, 1000)).toBe(600);
        // 视口过矮时保底 min，不能把面板压没
        expect(clampLayoutSize("bottom", 9999, 100)).toBe(
            WORKBENCH_LIMITS.bottom.min
        );
    });

    it("非法数字回落到该面板的默认尺寸", () => {
        expect(clampLayoutSize("left", Number.NaN)).toBe(
            WORKBENCH_LIMITS.left.default
        );
        expect(clampLayoutSize("bottom", Number.POSITIVE_INFINITY)).toBe(
            WORKBENCH_LIMITS.bottom.default
        );
    });

    it("togglePanel 只翻转显隐，不动尺寸", () => {
        togglePanel("bottom");
        expect(layout.bottom.visible).toBe(true);
        expect(layout.bottom.height).toBe(WORKBENCH_LIMITS.bottom.default);

        togglePanel("bottom");
        expect(layout.bottom.visible).toBe(false);
    });

    it("loadLayout 读取并夹取已保存的尺寸", () => {
        const store = memoryStorage(
            JSON.stringify({
                left: { visible: false, width: 10 },
                right: { visible: true, width: 9999 },
                bottom: { visible: true, height: 400 },
            })
        );

        expect(loadLayout(store)).toEqual({
            left: { visible: false, width: WORKBENCH_LIMITS.left.min },
            right: { visible: true, width: WORKBENCH_LIMITS.right.max },
            bottom: { visible: true, height: 400 },
        });
    });

    it("数据损坏或没有存储时静默使用默认布局", () => {
        expect(loadLayout(memoryStorage("{not json"))).toEqual(defaultLayout());
        expect(loadLayout(memoryStorage())).toEqual(defaultLayout());
        expect(loadLayout(null)).toEqual(defaultLayout());
    });

    it("persistLayout 写出当前布局，可被 loadLayout 读回", () => {
        layout.left.visible = false;
        layout.left.width = 300;
        layout.bottom.visible = true;
        layout.bottom.height = 333;

        const store = memoryStorage();
        persistLayout(store);

        expect(loadLayout(store)).toEqual({
            left: { visible: false, width: 300 },
            right: { visible: true, width: WORKBENCH_LIMITS.right.default },
            bottom: { visible: true, height: 333 },
        });
    });
});
