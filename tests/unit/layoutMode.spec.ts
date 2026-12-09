/**
 * 新旧布局开关决定启动时挂哪个 App（main.ts 分流），所以「读」必须足够保守：
 * localStorage 里可能是缺省、被篡改的大小写变体、或读取直接抛错。这里用内存版
 * Storage 覆盖这些路径，测试本身不依赖 jsdom。
 */

import {
    DEFAULT_LAYOUT_MODE,
    LAYOUT_MODE_STORAGE_KEY,
    readLayoutMode,
    writeLayoutMode,
} from "@/editor/layoutMode";

/** 最小可用的 Storage 替身：只实现开关用到的两个方法 */
function memoryStorage(initial?: string) {
    const data = new Map<string, string>();
    if (initial !== undefined) data.set(LAYOUT_MODE_STORAGE_KEY, initial);
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => {
            data.set(key, value);
        },
    };
}

describe("layoutMode", () => {
    it("默认进入新版工作台", () => {
        expect(DEFAULT_LAYOUT_MODE).toBe("workbench");
        expect(readLayoutMode(memoryStorage())).toBe("workbench");
        expect(readLayoutMode(null)).toBe("workbench");
    });

    it("只认 legacy，其余值一律回落新版", () => {
        expect(readLayoutMode(memoryStorage("legacy"))).toBe("legacy");
        for (const raw of ["workbench", "LEGACY", " old ", "true", ""]) {
            expect(readLayoutMode(memoryStorage(raw))).toBe("workbench");
        }
    });

    it("读取抛错时静默回落新版", () => {
        const store = {
            getItem: () => {
                throw new Error("SecurityError");
            },
            setItem: () => undefined,
        };
        expect(readLayoutMode(store)).toBe("workbench");
    });

    it("写入后可被读回", () => {
        const store = memoryStorage();
        expect(writeLayoutMode("legacy", store)).toBe(true);
        expect(readLayoutMode(store)).toBe("legacy");

        expect(writeLayoutMode("workbench", store)).toBe(true);
        expect(readLayoutMode(store)).toBe("workbench");
    });

    it("写入失败返回 false，不影响调用方继续", () => {
        const store = {
            getItem: () => null,
            setItem: () => {
                throw new Error("QuotaExceededError");
            },
        };
        expect(writeLayoutMode("legacy", store)).toBe(false);
        expect(writeLayoutMode("legacy", null)).toBe(false);
    });
});
