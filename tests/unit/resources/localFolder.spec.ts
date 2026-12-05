import {
    createFolderId,
    ensureFolderPermission,
    forgetFolder,
    isFolderPickerSupported,
    listDirectory,
    pickDirectory,
    queryFolderPermission,
    readLocalTxt,
    readLocalTxtFile,
    createFolder,
    resolveFileHandle,
    restoreFolder,
    validateEntryName,
} from '@/resources/localFolder';
import type { DirectoryPicker } from '@/resources/localFolder';
import { createNoopHandleStore } from '@/resources/blueprintCache';
import { MAX_LOCAL_FILE_BYTES } from '@/resources/types';
import type { ResourceError } from '@/resources/errors';
import { FakeDirectoryHandle, asDirectory, asFile } from './fakeFs';

function thrown(promise: Promise<unknown>): Promise<ResourceError> {
    return promise.then(
        () => {
            throw new Error('expected promise to reject');
        },
        (e: ResourceError) => e
    );
}

function fakeFile(name: string, text: string, size?: number): File {
    return {
        name,
        size: size ?? new TextEncoder().encode(text).byteLength,
        text: async () => text,
    } as unknown as File;
}

describe('localFolder - folderId', () => {
    test('每次生成互不相同的稳定标识，目录身份不依赖目录名', () => {
        const first = createFolderId();
        const second = createFolderId();

        expect(first).not.toBe(second);
        expect(first.length).toBeGreaterThan(0);
        expect(second.length).toBeGreaterThan(0);
    });
});

describe('localFolder - 目录选择', () => {
    test('node 环境没有 showDirectoryPicker 时判定为不支持', () => {
        expect(isFolderPickerSupported()).toBe(false);
    });

    test('无选择器时抛 UNSUPPORTED_BROWSER', async () => {
        const error = await thrown(pickDirectory(null));
        expect(error.code).toBe('UNSUPPORTED_BROWSER');
    });

    test('只申请读权限，参数必须是 { mode: "read" }', async () => {
        const dir = new FakeDirectoryHandle('bp');
        const calls: Array<{ mode?: string }> = [];
        const picker: DirectoryPicker = async (options) => {
            calls.push(options ?? {});
            return asDirectory(dir);
        };

        await expect(pickDirectory(picker)).resolves.toBe(asDirectory(dir));
        expect(calls).toEqual([{ mode: 'read' }]);
    });

    test('用户取消（AbortError）返回 null，不抛错', async () => {
        const abort = new Error('user aborted');
        abort.name = 'AbortError';
        const picker: DirectoryPicker = async () => {
            throw abort;
        };

        await expect(pickDirectory(picker)).resolves.toBeNull();
    });

    test('选择被拒抛 PERMISSION_DENIED', async () => {
        const picker: DirectoryPicker = async () => {
            throw new Error('denied by user');
        };

        const error = await thrown(pickDirectory(picker));
        expect(error.code).toBe('PERMISSION_DENIED');
    });
});

describe('localFolder - 权限状态机', () => {
    test('read = denied 时不查 readwrite，write 直接继承 denied', async () => {
        const dir = new FakeDirectoryHandle('bp');
        dir.readPermission = 'denied';

        await expect(queryFolderPermission(asDirectory(dir))).resolves.toEqual({
            read: 'denied',
            write: 'denied',
        });
        // 关键：没有多余的 readwrite 查询，UI 才不会误判"还能申请写权限"
        expect(dir.queryLog).toEqual(['read']);
    });

    test('read 正常时同时查询 readwrite', async () => {
        const dir = new FakeDirectoryHandle('bp');
        dir.readPermission = 'granted';
        dir.writePermission = 'prompt';

        await expect(queryFolderPermission(asDirectory(dir))).resolves.toEqual({
            read: 'granted',
            write: 'prompt',
        });
        expect(dir.queryLog).toEqual(['read', 'readwrite']);
    });

    test('句柄失效（queryPermission 抛错）→ HANDLE_EXPIRED', async () => {
        const dir = new FakeDirectoryHandle('bp');
        dir.queryThrows = new Error('handle gone');

        const error = await thrown(queryFolderPermission(asDirectory(dir)));
        expect(error.code).toBe('HANDLE_EXPIRED');
    });

    test('ensureFolderPermission：已授予则不申请', async () => {
        const dir = new FakeDirectoryHandle('bp');
        dir.writePermission = 'granted';

        await ensureFolderPermission(asDirectory(dir), 'readwrite');
        expect(dir.requestLog).toEqual([]);
    });

    test('ensureFolderPermission：prompt 时申请，授予则通过', async () => {
        const dir = new FakeDirectoryHandle('bp');
        dir.writePermission = 'prompt';
        dir.requestResult = 'granted';

        await ensureFolderPermission(asDirectory(dir), 'readwrite');
        expect(dir.requestLog).toEqual(['readwrite']);
        expect(dir.writePermission).toBe('granted');
    });

    test('ensureFolderPermission：申请被拒 → PERMISSION_DENIED', async () => {
        const dir = new FakeDirectoryHandle('bp');
        dir.writePermission = 'prompt';
        dir.requestResult = 'denied';

        const error = await thrown(ensureFolderPermission(asDirectory(dir), 'readwrite'));
        expect(error.code).toBe('PERMISSION_DENIED');
        expect(error.message).toBe('readwrite');
    });

    test('ensureFolderPermission：denied 时直接失败，绝不调用 requestPermission', async () => {
        const dir = new FakeDirectoryHandle('bp');
        dir.writePermission = 'denied';

        const error = await thrown(ensureFolderPermission(asDirectory(dir), 'readwrite'));
        expect(error.code).toBe('PERMISSION_DENIED');
        expect(error.message).toBe('readwrite:denied');
        expect(dir.requestLog).toEqual([]);
    });
});

describe('localFolder - 恢复与忘记', () => {
    test('没有持久化记录时返回 null', async () => {
        const store = createNoopHandleStore();
        await expect(restoreFolder(store)).resolves.toBeNull();
    });

    test('恢复出 folderId / 句柄 / 权限，restored 标记为 true', async () => {
        const store = createNoopHandleStore();
        const dir = new FakeDirectoryHandle('my-blueprints');
        dir.readPermission = 'granted';
        dir.writePermission = 'prompt';
        await store.put('folder-1', asDirectory(dir));

        await expect(restoreFolder(store)).resolves.toMatchObject({
            folderId: 'folder-1',
            name: 'my-blueprints',
            readPermission: 'granted',
            writePermission: 'prompt',
            restored: true,
        });
    });

    test('句柄失效时按 denied 返回，不抛错、不弹授权窗', async () => {
        const store = createNoopHandleStore();
        const dir = new FakeDirectoryHandle('my-blueprints');
        dir.queryThrows = new Error('gone');
        await store.put('folder-1', asDirectory(dir));

        const state = await restoreFolder(store);
        expect(state).toMatchObject({
            readPermission: 'denied',
            writePermission: 'denied',
            restored: true,
        });
    });

    test('忘记目录会清空句柄记录', async () => {
        const store = createNoopHandleStore();
        await store.put('folder-1', asDirectory(new FakeDirectoryHandle('bp')));

        await forgetFolder(store);

        await expect(store.get()).resolves.toBeNull();
    });
});

describe('localFolder - 目录树', () => {
    const layout = () => {
        const root = new FakeDirectoryHandle('root');
        root.addFile('b.txt', 'B');
        root.addFile('a.TXT', 'A');
        root.addFile('c.md', 'C');
        root.addDir('zdir');
        const adir = root.addDir('adir');
        adir.addFile('inner.txt', 'I');
        return { root, adir };
    };

    test('目录在前、文件在后，各自按名称排序', async () => {
        const { root } = layout();

        const nodes = await listDirectory(asDirectory(root));

        expect(nodes.map((node) => node.name)).toEqual([
            'adir',
            'zdir',
            'a.TXT',
            'b.txt',
            'c.md',
        ]);
    });

    test('只有 .txt 可打开，其他文件置灰', async () => {
        const { root } = layout();

        const nodes = await listDirectory(asDirectory(root));
        const byName = new Map(nodes.map((node) => [node.name, node]));

        expect(byName.get('a.TXT')?.openable).toBe(true);
        expect(byName.get('b.txt')?.openable).toBe(true);
        expect(byName.get('c.md')?.openable).toBe(false);
        expect(byName.get('adir')?.kind).toBe('dir');
        expect(byName.get('adir')?.loaded).toBe(false);
    });

    test('子目录懒加载：path 带上父路径，children 与节点一致', async () => {
        const { root, adir } = layout();

        const nodes = await listDirectory(asDirectory(root), 'sub');
        const dirNode = nodes.find((node) => node.name === 'adir');
        expect(dirNode?.path).toBe('sub/adir');

        const children = await dirNode?.loadChildren?.();
        expect(children?.map((node) => node.path)).toEqual(['sub/adir/inner.txt']);
        expect(children?.[0]).toMatchObject({ openable: true, kind: 'file' });
        expect(adir.files.size).toBe(1);
    });

    test('读取目录抛错（权限被收回）→ PERMISSION_DENIED', async () => {
        const root = new FakeDirectoryHandle('root');
        root.entriesThrows = new Error('denied');

        const error = await thrown(listDirectory(asDirectory(root)));
        expect(error.code).toBe('PERMISSION_DENIED');
    });
});

describe('localFolder - 读取 txt', () => {
    test('本地文件句柄读取文本与大小', async () => {
        const dir = new FakeDirectoryHandle('root');
        const file = dir.addFile('a.txt', 'BLUEPRINT:1', 12);

        await expect(readLocalTxt(asFile(file))).resolves.toEqual({
            text: 'BLUEPRINT:1',
            size: 12,
        });
    });

    test('getFile 抛错（文件被删/句柄失效）→ HANDLE_EXPIRED', async () => {
        const file = new FakeDirectoryHandle('root').addFile('a.txt', 'x');
        file.getFile = async () => {
            throw new Error('gone');
        };

        const error = await thrown(readLocalTxt(asFile(file)));
        expect(error.code).toBe('HANDLE_EXPIRED');
    });

    test('单文件降级：非 .txt → INVALID_FILE，超限 → FILE_TOO_LARGE', async () => {
        const invalid = await thrown(readLocalTxtFile(fakeFile('a.md', 'x')));
        expect(invalid.code).toBe('INVALID_FILE');

        const large = await thrown(
            readLocalTxtFile(fakeFile('a.txt', 'x', MAX_LOCAL_FILE_BYTES + 1))
        );
        expect(large.code).toBe('FILE_TOO_LARGE');

        await expect(readLocalTxtFile(fakeFile('a.txt', 'ok'))).resolves.toEqual({
            text: 'ok',
            size: 2,
        });
    });
});

describe('localFolder - 相对路径解析', () => {
    test('嵌套路径可定位到文件句柄', async () => {
        const root = new FakeDirectoryHandle('root');
        const sub = root.addDir('sub');
        const file = sub.addFile('a.txt', 'A');

        await expect(resolveFileHandle(asDirectory(root), 'sub/a.txt')).resolves.toBe(
            asFile(file)
        );
    });

    test('文件不存在 → NO_WRITABLE_HANDLE', async () => {
        const root = new FakeDirectoryHandle('root');

        const error = await thrown(resolveFileHandle(asDirectory(root), 'missing.txt'));
        expect(error.code).toBe('NO_WRITABLE_HANDLE');
    });

    test('含 .. 的路径被拒绝，防止写到已授权目录之外', async () => {
        const root = new FakeDirectoryHandle('root');

        const error = await thrown(resolveFileHandle(asDirectory(root), '../outside.txt'));
        expect(error.code).toBe('NO_WRITABLE_HANDLE');
    });

    test('父目录不存在 → NO_WRITABLE_HANDLE', async () => {
        const root = new FakeDirectoryHandle('root');

        const error = await thrown(resolveFileHandle(asDirectory(root), 'nope/a.txt'));
        expect(error.code).toBe('NO_WRITABLE_HANDLE');
    });
});

describe('localFolder - 新建名称校验', () => {
    test('去空白后返回合法名称', () => {
        expect(validateEntryName('  新建文件夹  ')).toBe('新建文件夹');
    });

    test.each([
        ['空名', ''],
        ['只有空白', '   '],
        ['当前目录 .', '.'],
        ['含 ..', 'a..b'],
        ['含斜杠', 'a/b'],
        ['含反斜杠', 'a\\b'],
        ['含 Windows 保留字符', 'a:b'],
        ['含控制字符', 'a\u0001b'],
    ])('%s → INVALID_NAME', (_label, name) => {
        let code: string | undefined;
        try {
            validateEntryName(name);
        } catch (e) {
            code = (e as ResourceError).code;
        }
        expect(code).toBe('INVALID_NAME');
    });
});

describe('localFolder - 新增文件夹（createFolder）', () => {
    test('读写权限已授予时直接创建，不弹窗', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'granted';

        await createFolder(asDirectory(root), '新文件夹');

        expect(root.dirs.has('新文件夹')).toBe(true);
        expect(root.requestLog).toEqual([]);
    });

    test('只读但用户手势内授予 readwrite 后可创建', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'prompt';
        root.requestResult = 'granted';

        await createFolder(asDirectory(root), 'sub');

        expect(root.requestLog).toEqual(['readwrite']);
        expect(root.dirs.has('sub')).toBe(true);
    });

    test('写权限被拒绝 → PERMISSION_DENIED，且不调用 requestPermission', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'denied';

        const error = await thrown(createFolder(asDirectory(root), 'sub'));

        expect(error.code).toBe('PERMISSION_DENIED');
        expect(root.requestLog).toEqual([]);
        expect(root.dirs.size).toBe(0);
    });

    test('用户拒绝授权（prompt 后 denied）→ PERMISSION_DENIED，不创建', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'prompt';
        root.requestResult = 'denied';

        const error = await thrown(createFolder(asDirectory(root), 'sub'));

        expect(error.code).toBe('PERMISSION_DENIED');
        expect(root.dirs.size).toBe(0);
    });

    test('同名文件夹或同名文件都返回 NAME_CONFLICT', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'granted';
        root.addDir('dup');
        root.addFile('file.txt', 'x');

        const folderConflict = await thrown(createFolder(asDirectory(root), 'dup'));
        expect(folderConflict.code).toBe('NAME_CONFLICT');

        const fileConflict = await thrown(createFolder(asDirectory(root), 'file.txt'));
        expect(fileConflict.code).toBe('NAME_CONFLICT');
    });

    test('非法名称在权限检查前被拒绝', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'prompt';

        const error = await thrown(createFolder(asDirectory(root), '../escape'));

        expect(error.code).toBe('INVALID_NAME');
        expect(root.requestLog).toEqual([]);
    });

    test('创建失败的系统错误映射为 WRITE_FAILED', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'granted';
        root.getDirectoryHandle = async (_name: string, options?: { create?: boolean }) => {
            if (options?.create) throw new Error('disk full');
            throw Object.assign(new Error('NotFoundError'), { name: 'NotFoundError' });
        };

        const error = await thrown(createFolder(asDirectory(root), 'sub'));
        expect(error.code).toBe('WRITE_FAILED');
    });
});
