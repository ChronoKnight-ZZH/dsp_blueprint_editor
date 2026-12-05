import {
    createIndexedDbCache,
    createIndexedDbDraftCache,
    createIndexedDbHandleStore,
    createNoopCache,
    createNoopDraftCache,
    createNoopHandleStore,
    localCacheId,
    remoteCacheId,
} from '@/resources/blueprintCache';
import {
    CACHE_FILES_STORE,
    DIR_HANDLE_STORE,
    DIR_HANDLE_ID,
    DRAFT_STORE,
} from '@/resources/types';
import type { CachedBlueprintFile, DraftRecord } from '@/resources/types';
import { createFakeIdb } from './fakeIdb';

const record = (
    id: string,
    openedAt: number,
    overrides: Partial<CachedBlueprintFile> = {}
): CachedBlueprintFile => ({
    id,
    name: `${id}.txt`,
    path: `${id}.txt`,
    text: 'BLUEPRINT:test',
    sourceType: 'local',
    size: 16,
    cachedAt: openedAt,
    openedAt,
    folderId: 'folder-1',
    ...overrides,
});

const fakeHandle = (name: string): FileSystemDirectoryHandle =>
    ({ kind: 'directory', name }) as unknown as FileSystemDirectoryHandle;

describe('blueprintCache - IndexedDB 读写', () => {
    test('put 后能 get 回来，kind 标记为 indexeddb', async () => {
        const fake = createFakeIdb();
        const cache = createIndexedDbCache(fake.factory);
        const row = record('local:f:a.txt', 1);

        expect(cache.kind).toBe('indexeddb');
        await cache.put(row);
        await expect(cache.get('local:f:a.txt')).resolves.toEqual(row);
    });

    test('list 按 openedAt 倒序，最近的在前', async () => {
        const fake = createFakeIdb();
        const cache = createIndexedDbCache(fake.factory);

        await cache.put(record('a', 100));
        await cache.put(record('b', 300));
        await cache.put(record('c', 200));

        const ids = (await cache.list()).map((row) => row.id);
        expect(ids).toEqual(['b', 'c', 'a']);
    });

    test('同 id 重复 put 是覆盖，不产生重复记录', async () => {
        const fake = createFakeIdb();
        const cache = createIndexedDbCache(fake.factory);

        await cache.put(record('a', 100));
        await cache.put(record('a', 200, { text: 'new' }));

        expect(fake.rows(CACHE_FILES_STORE).size).toBe(1);
        await expect(cache.get('a')).resolves.toMatchObject({ text: 'new', openedAt: 200 });
    });

    test('remove 只删目标，缺失 id 不报错', async () => {
        const fake = createFakeIdb();
        const cache = createIndexedDbCache(fake.factory);
        await cache.put(record('a', 1));
        await cache.put(record('b', 2));

        await cache.remove('a');
        await cache.remove('missing');

        await expect(cache.get('a')).resolves.toBeNull();
        await expect(cache.get('b')).resolves.not.toBeNull();
    });

    test('clear 清空全部缓存', async () => {
        const fake = createFakeIdb();
        const cache = createIndexedDbCache(fake.factory);
        await cache.put(record('a', 1));
        await cache.put(record('b', 2));

        await cache.clear();

        await expect(cache.list()).resolves.toEqual([]);
    });

    test('写失败（配额不足）抛 CACHE_WRITE_FAILED', async () => {
        const fake = createFakeIdb();
        const cache = createIndexedDbCache(fake.factory);
        fake.controls.failWrite = 'QuotaExceededError';

        await expect(cache.put(record('a', 1))).rejects.toMatchObject({
            code: 'CACHE_WRITE_FAILED',
        });
    });

    test('打不开 DB 时读操作降级（get → null、list → []），写操作抛 CACHE_WRITE_FAILED', async () => {
        const fake = createFakeIdb();
        fake.controls.failOpen = 'blocked by policy';
        const cache = createIndexedDbCache(fake.factory);

        await expect(cache.get('a')).resolves.toBeNull();
        await expect(cache.list()).resolves.toEqual([]);
        await expect(cache.put(record('a', 1))).rejects.toMatchObject({
            code: 'CACHE_WRITE_FAILED',
        });
    });

    test('open 被 blocked 同样降级，不抛未处理异常', async () => {
        const fake = createFakeIdb();
        fake.controls.blockOpen = true;
        const cache = createIndexedDbCache(fake.factory);

        await expect(cache.list()).resolves.toEqual([]);
    });

    test('无 indexedDB 全局时自动退化为 noop 缓存', () => {
        expect(createIndexedDbCache().kind).toBe('noop');
        expect(createIndexedDbHandleStore().kind).toBe('noop');
    });
});

describe('blueprintCache - 版本升级', () => {
    test('v1 → v2 只补 dirHandles store，已有 files 记录不丢', async () => {
        const fake = createFakeIdb();
        fake.seedVersion1([record('old', 42)]);

        const cache = createIndexedDbCache(fake.factory);
        await expect(cache.list()).resolves.toEqual([record('old', 42)]);

        // 升级后 dirHandles 必须可直接使用
        const handles = createIndexedDbHandleStore(fake.factory);
        await handles.put('folder-9', fakeHandle('bp'));
        await expect(handles.get()).resolves.toMatchObject({ folderId: 'folder-9' });
    });

    test('v2 → v3 只补 drafts store，files 与 dirHandles 记录都保留', async () => {
        const fake = createFakeIdb();
        fake.seed(2, {
            [CACHE_FILES_STORE]: [record('old', 42)],
            [DIR_HANDLE_STORE]: [{ id: DIR_HANDLE_ID, folderId: 'folder-7', handle: fakeHandle('bp') }],
        });

        const cache = createIndexedDbCache(fake.factory);
        await expect(cache.list()).resolves.toEqual([record('old', 42)]);

        const drafts = createIndexedDbDraftCache(fake.factory);
        await drafts.put({ id: 'old', text: 'edited', updatedAt: 1 });
        await expect(drafts.get('old')).resolves.toMatchObject({ text: 'edited' });

        const handles = createIndexedDbHandleStore(fake.factory);
        await expect(handles.get()).resolves.toMatchObject({ folderId: 'folder-7' });
    });
});

const draft = (id: string, text = 'BLUEPRINT:draft', updatedAt = 1): DraftRecord => ({
    id,
    text,
    updatedAt,
});

describe('blueprintCache - 草稿 drafts store', () => {
    test('put 覆盖同 id 草稿，get/list/remove 往返正确', async () => {
        const fake = createFakeIdb();
        const drafts = createIndexedDbDraftCache(fake.factory);
        expect(drafts.kind).toBe('indexeddb');

        await drafts.put(draft('a', 'first', 1));
        await drafts.put(draft('a', 'second', 2));
        await drafts.put(draft('b', 'other', 3));

        expect(fake.rows(DRAFT_STORE).size).toBe(2);
        await expect(drafts.get('a')).resolves.toEqual(draft('a', 'second', 2));
        await expect(drafts.list()).resolves.toHaveLength(2);

        await drafts.remove('a');
        await drafts.remove('missing');
        await expect(drafts.get('a')).resolves.toBeNull();
        await expect(drafts.list()).resolves.toEqual([draft('b', 'other', 3)]);
    });

    test('草稿写失败（配额不足）抛 DRAFT_WRITE_FAILED，而不是 CACHE_WRITE_FAILED', async () => {
        const fake = createFakeIdb();
        const drafts = createIndexedDbDraftCache(fake.factory);
        fake.controls.failWrite = 'QuotaExceededError';

        await expect(drafts.put(draft('a'))).rejects.toMatchObject({
            code: 'DRAFT_WRITE_FAILED',
        });
        await expect(drafts.remove('a')).rejects.toMatchObject({
            code: 'DRAFT_WRITE_FAILED',
        });
    });

    test('打不开 DB 时读降级为空，写抛 DRAFT_WRITE_FAILED', async () => {
        const fake = createFakeIdb();
        fake.controls.failOpen = 'blocked by policy';
        const drafts = createIndexedDbDraftCache(fake.factory);

        await expect(drafts.get('a')).resolves.toBeNull();
        await expect(drafts.list()).resolves.toEqual([]);
        await expect(drafts.put(draft('a'))).rejects.toMatchObject({
            code: 'DRAFT_WRITE_FAILED',
        });
    });

    test('无 indexedDB 时退化为内存草稿，刷新即丢但会话内可用', async () => {
        expect(createIndexedDbDraftCache().kind).toBe('noop');

        const drafts = createNoopDraftCache();
        expect(drafts.kind).toBe('noop');
        await drafts.put(draft('a', 'x'));
        await expect(drafts.get('a')).resolves.toEqual(draft('a', 'x'));
        await drafts.remove('a');
        await expect(drafts.list()).resolves.toEqual([]);
    });
});

describe('blueprintCache - noop 降级', () => {
    test('内存缓存支持 put/get/list/remove/clear', async () => {
        const cache = createNoopCache();
        expect(cache.kind).toBe('noop');

        await cache.put(record('a', 100));
        await cache.put(record('b', 200));
        await expect(cache.list()).resolves.toHaveLength(2);
        await expect(cache.list()).resolves.toMatchObject([{ id: 'b' }, { id: 'a' }]);

        await cache.remove('a');
        await expect(cache.get('a')).resolves.toBeNull();

        await cache.clear();
        await expect(cache.list()).resolves.toEqual([]);
    });

    test('noop 句柄 store 只保留最近 1 个', async () => {
        const store = createNoopHandleStore();
        expect(store.kind).toBe('noop');

        await store.put('folder-1', fakeHandle('one'));
        await store.put('folder-2', fakeHandle('two'));
        await expect(store.get()).resolves.toMatchObject({ folderId: 'folder-2' });

        await store.clear();
        await expect(store.get()).resolves.toBeNull();
    });
});

describe('blueprintCache - 缓存 ID 与目录句柄', () => {
    test('缓存 ID 格式与清理语义一致', () => {
        expect(remoteCacheId('owner/repo', 'dir/a.txt')).toBe('gh:owner/repo:dir/a.txt');
        expect(localCacheId('folder-1', 'dir/a.txt')).toBe('local:folder-1:dir/a.txt');
    });

    test('句柄 store 读写往返，固定主键只留 1 条', async () => {
        const fake = createFakeIdb();
        const store = createIndexedDbHandleStore(fake.factory);

        await store.put('folder-1', fakeHandle('first'));
        await store.put('folder-2', fakeHandle('second'));

        expect(fake.rows(DIR_HANDLE_STORE).size).toBe(1);
        const stored = await store.get();
        expect(stored).toMatchObject({ id: DIR_HANDLE_ID, folderId: 'folder-2' });
        expect(stored?.handle.name).toBe('second');

        await store.clear();
        await expect(store.get()).resolves.toBeNull();
    });

    test('folderId 缺失的句柄记录视为损坏，返回 null', async () => {
        const fake = createFakeIdb();
        fake.seed(2, {
            [DIR_HANDLE_STORE]: [{ id: DIR_HANDLE_ID, handle: fakeHandle('broken') }],
        });
        const store = createIndexedDbHandleStore(fake.factory);

        await expect(store.get()).resolves.toBeNull();
    });

    test('句柄 store 写失败抛 CACHE_WRITE_FAILED，读失败返回 null', async () => {
        const failing = createFakeIdb();
        failing.controls.failWrite = 'QuotaExceededError';
        const store = createIndexedDbHandleStore(failing.factory);
        await expect(store.put('folder-1', fakeHandle('x'))).rejects.toMatchObject({
            code: 'CACHE_WRITE_FAILED',
        });

        const closed = createFakeIdb();
        closed.controls.failOpen = 'no access';
        const brokenStore = createIndexedDbHandleStore(closed.factory);
        await expect(brokenStore.get()).resolves.toBeNull();
    });
});
