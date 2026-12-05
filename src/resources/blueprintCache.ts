/**
 * 蓝图文本缓存、目录句柄与草稿持久化（IndexedDB，DB 版本 3）。
 *
 * 结构（方案 §3.2 / 附录 B）：
 * - `files`：`keyPath: "id"`，索引 `openedAt`，存蓝图原文与最近文件元数据；
 * - `dirHandles`：`keyPath: "id"`，只存 1 条 `{ id: "last-folder", folderId, handle }`；
 *   `FileSystemDirectoryHandle` 可结构化克隆，但 `JSON.stringify` 会变 `{}`，
 *   所以只能进 IndexedDB，不能进 localStorage；
 * - `drafts`：`keyPath: "id"`，未保存修改，key 与 `files` 的 id 相同（V2.4）。
 *
 * 失败策略（对应验收 E7 / E16 / B10）：
 * - 写入（put/remove/clear）失败一律抛错，由调用方决定"只警告、继续打开"；
 *   草稿写入失败单独映射为 DRAFT_WRITE_FAILED，便于 UI 提示「草稿保存失败」；
 * - 读取失败退化成"没有缓存"（get 返回 null、list 返回 []），不能让缓存故障阻断打开流程；
 * - IndexedDB 不可用（隐私模式/无该 API）时返回 noop 实现，功能照常只是刷新即丢。
 */
import { ResourceError } from "./errors";
import type { ResourceErrorCode } from "./errors";
import {
    CACHE_DB_NAME,
    CACHE_DB_VERSION,
    CACHE_FILES_STORE,
    DIR_HANDLE_ID,
    DIR_HANDLE_STORE,
    DRAFT_STORE,
} from "./types";
import type { CachedBlueprintFile, DraftRecord, StoredFolderHandle } from "./types";

export interface BlueprintCache {
    readonly kind: "indexeddb" | "noop";
    put(record: CachedBlueprintFile): Promise<void>;
    get(id: string): Promise<CachedBlueprintFile | null>;
    list(): Promise<CachedBlueprintFile[]>;
    remove(id: string): Promise<void>;
    clear(): Promise<void>;
}

export interface FolderHandleStore {
    readonly kind: "indexeddb" | "noop";
    /** 固定主键，重复写入即覆盖：只保留最近 1 个目录 */
    put(folderId: string, handle: FileSystemDirectoryHandle): Promise<void>;
    get(): Promise<StoredFolderHandle | null>;
    clear(): Promise<void>;
}

export interface DraftCache {
    readonly kind: "indexeddb" | "noop";
    /** 写失败抛 DRAFT_WRITE_FAILED；内容仍由调用方保留在内存中 */
    put(draft: DraftRecord): Promise<void>;
    get(id: string): Promise<DraftRecord | null>;
    list(): Promise<DraftRecord[]>;
    remove(id: string): Promise<void>;
}

function resolveIndexedDb(): IDBFactory | undefined {
    try {
        return typeof indexedDB !== "undefined" ? indexedDB : undefined;
    } catch {
        // 部分隐私模式下访问该全局就会抛
        return undefined;
    }
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        let request: IDBOpenDBRequest;
        try {
            request = factory.open(CACHE_DB_NAME, CACHE_DB_VERSION);
        } catch (e) {
            reject(new ResourceError("CACHE_UNAVAILABLE", String(e)));
            return;
        }

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(CACHE_FILES_STORE)) {
                db.createObjectStore(CACHE_FILES_STORE, { keyPath: "id" }).createIndex(
                    "openedAt",
                    "openedAt"
                );
            }
            // v1 → v2 只新增 store，不动已有 files 记录；contains 守卫保证重复升级安全
            if (!db.objectStoreNames.contains(DIR_HANDLE_STORE)) {
                db.createObjectStore(DIR_HANDLE_STORE, { keyPath: "id" });
            }
            // v2 → v3 同理，只新增 drafts
            if (!db.objectStoreNames.contains(DRAFT_STORE)) {
                db.createObjectStore(DRAFT_STORE, { keyPath: "id" });
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            // 允许未来版本升级时关掉旧连接，避免 blocked
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () =>
            reject(new ResourceError("CACHE_UNAVAILABLE", String(request.error)));
        request.onblocked = () =>
            reject(new ResourceError("CACHE_UNAVAILABLE", "blocked"));
    });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
            reject(new ResourceError("CACHE_UNAVAILABLE", String(request.error)));
    });
}

/** 等事务真正 complete：只等 request 成功会漏掉配额不足导致的 abort */
function txDone(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
            reject(new ResourceError("CACHE_UNAVAILABLE", String(tx.error)));
        tx.onabort = () =>
            reject(new ResourceError("CACHE_UNAVAILABLE", String(tx.error ?? "aborted")));
    });
}

/**
 * 写事务的统一封装：请求失败会让事务 abort，所以只等 `txDone` 即可
 * （这也正是配额不足时唯一可靠的失败信号），统一收敛成 CACHE_WRITE_FAILED。
 *
 * 参数用 `void` 回调而不是返回 IDBRequest：`IDBRequest<T>` 的 `this` 类型使其对
 * T 不变（invariant），put 返回键、delete/clear 返回 undefined，无法共用同一泛型。
 */
async function writeInTx(
    database: IDBDatabase,
    storeName: string,
    exec: (store: IDBObjectStore) => void,
    code: ResourceErrorCode = "CACHE_WRITE_FAILED"
): Promise<void> {
    try {
        const tx = database.transaction(storeName, "readwrite");
        const done = txDone(tx);
        done.catch(() => undefined);
        exec(tx.objectStore(storeName));
        await done;
    } catch (e) {
        throw new ResourceError(code, e instanceof ResourceError ? e.message : String(e));
    }
}

/** 打开库失败也按写失败处理：调用方只需要处理一种错误 */
async function openForWrite(
    open: () => Promise<IDBDatabase>,
    code: ResourceErrorCode = "CACHE_WRITE_FAILED"
): Promise<IDBDatabase> {
    try {
        return await open();
    } catch (e) {
        throw new ResourceError(code, e instanceof ResourceError ? e.message : String(e));
    }
}

export function createIndexedDbCache(factory?: IDBFactory): BlueprintCache {
    const idb = factory ?? resolveIndexedDb();
    if (!idb) return createNoopCache();

    let dbPromise: Promise<IDBDatabase> | null = null;
    const db = () => (dbPromise ??= openDatabase(idb));
    // 连库都打不开也算写失败：调用方只需处理一种错误
    const dbForWrite = async (): Promise<IDBDatabase> => {
        try {
            return await db();
        } catch (e) {
            throw new ResourceError(
                "CACHE_WRITE_FAILED",
                e instanceof ResourceError ? e.message : String(e)
            );
        }
    };

    return {
        kind: "indexeddb",

        async put(record) {
            await writeInTx(await dbForWrite(), CACHE_FILES_STORE, (store) =>
                store.put(record)
            );
        },

        async get(id) {
            try {
                const database = await db();
                const tx = database.transaction(CACHE_FILES_STORE, "readonly");
                const row = (await requestToPromise(
                    tx.objectStore(CACHE_FILES_STORE).get(id)
                )) as CachedBlueprintFile | undefined;
                return row ?? null;
            } catch {
                // 打不开 DB 或读失败都当作"没有这条缓存"，最近文件列表自行降级
                return null;
            }
        },

        async list() {
            try {
                const database = await db();
                const tx = database.transaction(CACHE_FILES_STORE, "readonly");
                const rows = (await requestToPromise(
                    tx.objectStore(CACHE_FILES_STORE).getAll()
                )) as CachedBlueprintFile[];
                return rows.sort((a, b) => b.openedAt - a.openedAt);
            } catch {
                return [];
            }
        },

        async remove(id) {
            await writeInTx(await dbForWrite(), CACHE_FILES_STORE, (store) =>
                store.delete(id)
            );
        },

        async clear() {
            await writeInTx(await dbForWrite(), CACHE_FILES_STORE, (store) =>
                store.clear()
            );
        },
    };
}

// IndexedDB 不可用时的内存降级：仅本次会话有效，刷新即丢失（E16）
export function createNoopCache(): BlueprintCache {
    const memory = new Map<string, CachedBlueprintFile>();
    return {
        kind: "noop",
        async put(record) {
            memory.set(record.id, record);
        },
        async get(id) {
            return memory.get(id) ?? null;
        },
        async list() {
            return [...memory.values()].sort((a, b) => b.openedAt - a.openedAt);
        },
        async remove(id) {
            memory.delete(id);
        },
        async clear() {
            memory.clear();
        },
    };
}

export function remoteCacheId(repoKey: string, path: string): string {
    return `gh:${repoKey}:${path}`;
}

export function localCacheId(folderId: string, path: string): string {
    return `local:${folderId}:${path}`;
}

export function createIndexedDbHandleStore(factory?: IDBFactory): FolderHandleStore {
    const idb = factory ?? resolveIndexedDb();
    if (!idb) return createNoopHandleStore();

    let dbPromise: Promise<IDBDatabase> | null = null;
    const db = () => (dbPromise ??= openDatabase(idb));
    const dbForWrite = async (): Promise<IDBDatabase> => {
        try {
            return await db();
        } catch (e) {
            throw new ResourceError(
                "CACHE_WRITE_FAILED",
                e instanceof ResourceError ? e.message : String(e)
            );
        }
    };

    return {
        kind: "indexeddb",

        async put(folderId, handle) {
            const record: StoredFolderHandle = { id: DIR_HANDLE_ID, folderId, handle };
            await writeInTx(await dbForWrite(), DIR_HANDLE_STORE, (store) =>
                store.put(record)
            );
        },

        async get() {
            try {
                const database = await db();
                const tx = database.transaction(DIR_HANDLE_STORE, "readonly");
                const row = (await requestToPromise(
                    tx.objectStore(DIR_HANDLE_STORE).get(DIR_HANDLE_ID)
                )) as StoredFolderHandle | undefined;
                // folderId 缺失视为损坏：绝不能退化成用目录名做身份
                if (!row?.handle || !row.folderId) return null;
                return row;
            } catch {
                // 句柄被浏览器回收/损坏 → 当作没有，最多让用户重选目录
                return null;
            }
        },

        async clear() {
            await writeInTx(await dbForWrite(), DIR_HANDLE_STORE, (store) =>
                store.delete(DIR_HANDLE_ID)
            );
        },
    };
}

export function createNoopHandleStore(): FolderHandleStore {
    let memory: StoredFolderHandle | null = null;
    return {
        kind: "noop",
        async put(folderId, handle) {
            memory = { id: DIR_HANDLE_ID, folderId, handle };
        },
        async get() {
            return memory;
        },
        async clear() {
            memory = null;
        },
    };
}

// ---- 草稿（drafts store）----
export function createIndexedDbDraftCache(factory?: IDBFactory): DraftCache {
    const idb = factory ?? resolveIndexedDb();
    if (!idb) return createNoopDraftCache();

    let dbPromise: Promise<IDBDatabase> | null = null;
    const db = () => (dbPromise ??= openDatabase(idb));

    return {
        kind: "indexeddb",

        async put(draft) {
            await writeInTx(
                await openForWrite(db, "DRAFT_WRITE_FAILED"),
                DRAFT_STORE,
                (store) => store.put(draft),
                "DRAFT_WRITE_FAILED"
            );
        },

        async get(id) {
            try {
                const database = await db();
                const tx = database.transaction(DRAFT_STORE, "readonly");
                const row = (await requestToPromise(
                    tx.objectStore(DRAFT_STORE).get(id)
                )) as DraftRecord | undefined;
                return row ?? null;
            } catch {
                return null;
            }
        },

        async list() {
            try {
                const database = await db();
                const tx = database.transaction(DRAFT_STORE, "readonly");
                return (await requestToPromise(
                    tx.objectStore(DRAFT_STORE).getAll()
                )) as DraftRecord[];
            } catch {
                return [];
            }
        },

        async remove(id) {
            await writeInTx(
                await openForWrite(db, "DRAFT_WRITE_FAILED"),
                DRAFT_STORE,
                (store) => store.delete(id),
                "DRAFT_WRITE_FAILED"
            );
        },
    };
}

export function createNoopDraftCache(): DraftCache {
    const memory = new Map<string, DraftRecord>();
    return {
        kind: "noop",
        async put(draft) {
            memory.set(draft.id, draft);
        },
        async get(id) {
            return memory.get(id) ?? null;
        },
        async list() {
            return [...memory.values()];
        },
        async remove(id) {
            memory.delete(id);
        },
    };
}
