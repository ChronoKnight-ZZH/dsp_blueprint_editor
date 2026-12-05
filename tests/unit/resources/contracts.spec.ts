import {
    CACHE_DB_NAME,
    CACHE_DB_VERSION,
    CACHE_FILES_STORE,
    CUSTOM_REPOS_STORAGE_KEY,
    DEFAULT_SAVE_FILE_NAME,
    DIR_HANDLE_ID,
    DIR_HANDLE_STORE,
    DRAFT_STORE,
    FOLDER_PERMISSIONS,
    MAX_BLOB_BYTES,
    MAX_CUSTOM_REPOS,
    MAX_LOCAL_FILE_BYTES,
    RATE_LIMIT_THROTTLE_MS,
    SAVE_ACTIONS,
    SAVE_DISABLED_REASONS,
    TOKEN_STORAGE_KEY,
} from '@/resources/types';
import {
    RESOURCE_ERROR_CODES,
    ResourceError,
    isResourceError,
    toResourceError,
} from '@/resources/errors';

describe('P0 契约：阈值与存储键', () => {
    test('读取上限 10 MiB，Blob 与本地文件共用同一上限', () => {
        expect(MAX_BLOB_BYTES).toBe(10 * 1024 * 1024);
        expect(MAX_LOCAL_FILE_BYTES).toBe(MAX_BLOB_BYTES);
    });

    test('额度刷新节流为 5 秒，自定义仓库上限 30', () => {
        expect(RATE_LIMIT_THROTTLE_MS).toBe(5000);
        expect(MAX_CUSTOM_REPOS).toBe(30);
    });

    test('默认保存文件名与目录句柄主键固定', () => {
        expect(DEFAULT_SAVE_FILE_NAME).toBe('blueprint.txt');
        expect(DIR_HANDLE_ID).toBe('last-folder');
        expect(DIR_HANDLE_STORE).toBe('dirHandles');
        expect(CACHE_FILES_STORE).toBe('files');
    });

    test('localStorage 键与 IndexedDB 名称带同一前缀，便于整体清理', () => {
        expect(TOKEN_STORAGE_KEY).toBe('dsp-blueprint-editor:github-token');
        expect(CUSTOM_REPOS_STORAGE_KEY).toBe('dsp-blueprint-editor:github-repos');
        expect(CACHE_DB_NAME).toBe('dsp-blueprint-editor-resources');
    });

    test('DB 版本为 3：v1 只有 files，v2 增加 dirHandles，v3 增加 drafts，旧记录都不动', () => {
        expect(CACHE_DB_VERSION).toBe(3);
        expect(DRAFT_STORE).toBe('drafts');
    });
});

describe('P0 契约：运行时枚举', () => {
    test('三个保存按钮顺序固定为下载 / 保存 / 另存为', () => {
        expect(SAVE_ACTIONS).toEqual(['download', 'save', 'saveAs']);
    });

    test('保存禁用原因覆盖 5 种，且与方案矩阵一致', () => {
        expect(SAVE_DISABLED_REASONS).toEqual([
            'NO_BLUEPRINT',
            'NO_FOLDER',
            'REMOTE_NO_PATH',
            'NO_WRITABLE_HANDLE',
            'WRITE_DENIED',
        ]);
    });

    test('目录权限状态与 PermissionState 同构', () => {
        expect([...FOLDER_PERMISSIONS].sort()).toEqual([
            'denied',
            'granted',
            'prompt',
        ]);
    });

    test('错误码无重复，避免文案表被后一个覆盖', () => {
        expect(new Set(RESOURCE_ERROR_CODES).size).toBe(
            RESOURCE_ERROR_CODES.length
        );
    });
});

describe('P0 契约：ResourceError 与归一化', () => {
    test('默认 message 使用错误码本身', () => {
        const error = new ResourceError('INVALID_FILE');
        expect(error.message).toBe('INVALID_FILE');
        expect(error.code).toBe('INVALID_FILE');
        expect(error.name).toBe('ResourceError');
        expect(error).toBeInstanceOf(Error);
    });

    test('限流错误携带 status 与重置时间', () => {
        const error = new ResourceError('RATE_LIMITED', 'API rate limit', 403, 1767225600);
        expect(error.status).toBe(403);
        expect(error.reset).toBe(1767225600);
    });

    test('toResourceError 透传已知错误，把未知异常收敛为 NETWORK', () => {
        const known = new ResourceError('FORBIDDEN');
        expect(toResourceError(known)).toBe(known);

        const wrapped = toResourceError(new TypeError('boom'));
        expect(wrapped.code).toBe('NETWORK');
        expect(wrapped.message).toContain('boom');
        expect(isResourceError(wrapped)).toBe(true);
        expect(isResourceError('not an error')).toBe(false);
    });
});

describe('P0 契约：File System Access 类型补全', () => {
    // 这里的赋值是编译期契约：lib.dom 若缺少 requestPermission / entries /
    // showDirectoryPicker，本用例会直接编译失败，等于把补全纳入回归。
    // 自引用（子目录返回自身）走函数声明，避免 const 初始化里的循环推断。
    function directoryStub(): FileSystemDirectoryHandle {
        return fakeHandle;
    }

    const fakeHandle: FileSystemDirectoryHandle = {
        kind: 'directory',
        name: 'blueprints',
        isSameEntry: async () => false,
        queryPermission: async (descriptor?: FileSystemHandlePermissionDescriptor) =>
            descriptor?.mode === 'readwrite' ? 'prompt' : 'granted',
        requestPermission: async () => 'denied',
        getDirectoryHandle: async () => directoryStub(),
        getFileHandle: async () => ({}) as FileSystemFileHandle,
        removeEntry: async () => undefined,
        resolve: async () => null,
        entries: async function* () {
            yield* [] as [string, FileSystemHandle][];
        },
        keys: async function* () {
            yield* [] as string[];
        },
        values: async function* () {
            yield* [] as FileSystemHandle[];
        },
        [Symbol.asyncIterator]: async function* () {
            yield* [] as [string, FileSystemHandle][];
        },
    };

    const picker: Window['showDirectoryPicker'] = async () => fakeHandle;

    test('权限查询/申请覆盖 read 与 readwrite 两种模式', async () => {
        expect(await fakeHandle.queryPermission({ mode: 'read' })).toBe('granted');
        expect(await fakeHandle.queryPermission({ mode: 'readwrite' })).toBe('prompt');
        expect(await fakeHandle.requestPermission({ mode: 'readwrite' })).toBe('denied');
    });

    test('目录可异步迭代（entries / keys / values / Symbol.asyncIterator）', async () => {
        for await (const entry of fakeHandle) {
            expect(entry).toBeDefined();
        }
        await expect(fakeHandle.entries().next()).resolves.toEqual({
            done: true,
            value: undefined,
        });
        await expect(fakeHandle.keys().next()).resolves.toEqual({
            done: true,
            value: undefined,
        });
        await expect(fakeHandle.values().next()).resolves.toEqual({
            done: true,
            value: undefined,
        });
    });

    test('目录选择器类型可用（运行时由 window.showDirectoryPicker 提供）', () => {
        expect(typeof picker).toBe('function');
    });
});
