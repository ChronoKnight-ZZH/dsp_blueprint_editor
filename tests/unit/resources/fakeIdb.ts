/**
 * 手写的 IndexedDB 假实现，只覆盖蓝图缓存用到的那一小撮 API。
 *
 * 为什么不用 fake-indexeddb：方案 §4.1 明确不新增依赖，Jest 又是 node 环境
 * （没有 jsdom，也就没有 IndexedDB）。这里用微任务模拟请求/事务回调，
 * 语义按真实 IndexedDB 的最小集合来：
 * - `open` 按版本触发 `onupgradeneeded`，同 factory 内数据在多次 open 间保留；
 * - `put/get/getAll/delete/clear` 都异步回调，写事务在请求成功后触发 `oncomplete`；
 * - 请求失败会同时触发 `onerror` 与事务的 `onerror/onabort`（对应配额不足）。
 *
 * 只在 tests 里用：`factory` 是唯一对外的类型边界，内部一律用结构化类型。
 */
import { CACHE_DB_NAME, CACHE_FILES_STORE } from "@/resources/types";
import type { CachedBlueprintFile } from "@/resources/types";

type Handler = ((event: unknown) => void) | null;

interface FakeStore {
    keyPath: string;
    rows: Map<string, unknown>;
}

interface FakeDbState {
    name: string;
    version: number;
    stores: Map<string, FakeStore>;
}

export interface FakeIdbControls {
    /** 非 null 时 open 直接失败（模拟隐私模式/打开被拒） */
    failOpen: string | null;
    /** true 时 open 触发 onblocked（模拟旧连接未关闭） */
    blockOpen: boolean;
    /** 非 null 时写操作失败（模拟配额不足） */
    failWrite: string | null;
}

interface FakeRequest {
    result: unknown;
    error: unknown;
    onsuccess: Handler;
    onerror: Handler;
    onupgradeneeded: Handler;
    onblocked: Handler;
}

interface FakeTx {
    error: unknown;
    oncomplete: Handler;
    onerror: Handler;
    onabort: Handler;
    objectStore(name: string): FakeStoreOps;
}

interface FakeStoreOps {
    put(record: unknown): FakeRequest;
    get(key: unknown): FakeRequest;
    getAll(): FakeRequest;
    delete(key: unknown): FakeRequest;
    clear(): FakeRequest;
}

function makeRequest(tx: FakeTx, isWrite: boolean, exec: () => unknown): FakeRequest {
    const request: FakeRequest = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
    };

    queueMicrotask(() => {
        try {
            request.result = exec();
            request.onsuccess?.({ target: request });
            if (isWrite) {
                queueMicrotask(() => tx.oncomplete?.({ target: tx }));
            }
        } catch (e) {
            request.error = e;
            request.onerror?.({ target: request });
            tx.error = e;
            tx.onerror?.({ target: tx });
            tx.onabort?.({ target: tx });
        }
    });

    return request;
}

export interface FakeIdb {
    factory: IDBFactory;
    controls: FakeIdbControls;
    /** 造一个指定版本的库（可预置多个 store 的行），用于升级/损坏记录场景 */
    seed(version: number, stores: Record<string, unknown[]>): void;
    /** 造一个只有 files 的 v1 库，用于验证 v1 → v2 升级不丢记录 */
    seedVersion1(files: CachedBlueprintFile[]): void;
    /** 直接读某个 store 的原始行，用于断言落库内容 */
    rows(storeName: string): Map<string, unknown>;
}

export function createFakeIdb(): FakeIdb {
    const registry = new Map<string, FakeDbState>();
    const controls: FakeIdbControls = {
        failOpen: null,
        blockOpen: false,
        failWrite: null,
    };

    const seed = (version: number, stores: Record<string, unknown[]>): void => {
        const built = new Map<string, FakeStore>();
        for (const [name, records] of Object.entries(stores)) {
            built.set(name, {
                keyPath: "id",
                rows: new Map<string, unknown>(
                    records.map((record) => [
                        String((record as { id: unknown }).id),
                        record,
                    ])
                ),
            });
        }
        registry.set(CACHE_DB_NAME, { name: CACHE_DB_NAME, version, stores: built });
    };

    const seedVersion1 = (files: CachedBlueprintFile[]): void => {
        seed(1, { [CACHE_FILES_STORE]: files });
    };

    const rows = (storeName: string): Map<string, unknown> => {
        const state = registry.get(CACHE_DB_NAME);
        const store = state?.stores.get(storeName);
        if (!store) throw new Error(`fake idb: no store "${storeName}"`);
        return store.rows;
    };

    const makeDb = (state: FakeDbState) => ({
        name: state.name,
        version: state.version,
        onversionchange: null as Handler,
        close: () => undefined,
        objectStoreNames: {
            get length() {
                return state.stores.size;
            },
            contains: (name: string) => state.stores.has(name),
            item: (index: number) => [...state.stores.keys()][index] ?? null,
        },
        createObjectStore: (name: string, options: { keyPath: string }) => {
            state.stores.set(name, { keyPath: options.keyPath, rows: new Map() });
            return {
                name,
                keyPath: options.keyPath,
                createIndex: () => undefined,
            };
        },
        transaction: (name: string): FakeTx => {
            const store = state.stores.get(name);
            if (!store) throw new Error(`fake idb: store "${name}" not found`);

            const tx: FakeTx = {
                error: null,
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: (): FakeStoreOps => {
                    const guard = (): FakeStore => {
                        if (controls.failWrite) throw new Error(controls.failWrite);
                        return store;
                    };
                    return {
                        put: (record) =>
                            makeRequest(tx, true, () => {
                                const target = guard();
                                const key = (record as Record<string, unknown>)[
                                    target.keyPath
                                ];
                                target.rows.set(String(key), record);
                                return key;
                            }),
                        get: (key) =>
                            makeRequest(tx, false, () => store.rows.get(String(key))),
                        getAll: () =>
                            makeRequest(tx, false, () => [...store.rows.values()]),
                        delete: (key) =>
                            makeRequest(tx, true, () => {
                                guard();
                                store.rows.delete(String(key));
                                return undefined;
                            }),
                        clear: () =>
                            makeRequest(tx, true, () => {
                                guard();
                                store.rows.clear();
                                return undefined;
                            }),
                    };
                },
            };
            return tx;
        },
    });

    const open = (name: string, version?: number): FakeRequest => {
        const request: FakeRequest = {
            result: undefined,
            error: null,
            onsuccess: null,
            onerror: null,
            onupgradeneeded: null,
            onblocked: null,
        };

        queueMicrotask(() => {
            if (controls.blockOpen) {
                request.onblocked?.({ target: request });
                return;
            }
            if (controls.failOpen) {
                request.error = new Error(controls.failOpen);
                request.onerror?.({ target: request });
                return;
            }

            const targetVersion = version ?? 1;
            let state = registry.get(name);

            if (!state) {
                state = { name, version: 0, stores: new Map() };
                registry.set(name, state);
            }

            const needsUpgrade = state.version < targetVersion;
            if (needsUpgrade) {
                request.result = makeDb(state);
                request.onupgradeneeded?.({
                    target: request,
                    oldVersion: state.version,
                    newVersion: targetVersion,
                });
                state.version = targetVersion;
            }

            request.result = makeDb(state);
            request.onsuccess?.({ target: request });
        });

        return request;
    };

    const factory = {
        open,
        deleteDatabase: () => {
            throw new Error("fake idb: deleteDatabase 未实现");
        },
        cmp: () => 0,
        databases: async () => [],
    } as unknown as IDBFactory;

    return { factory, controls, seed, seedVersion1, rows };
}
