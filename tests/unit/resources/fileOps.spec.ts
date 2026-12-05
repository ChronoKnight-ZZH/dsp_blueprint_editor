import {
    copyLocalTxt,
    deleteLocalTxt,
    normalizeTxtName,
    renameLocalTxt,
} from '@/resources/fileOps';
import type { ResourceError } from '@/resources/errors';
import { FakeDirectoryHandle, asDirectory } from './fakeFs';

async function thrown(promise: Promise<unknown>): Promise<ResourceError> {
    try {
        await promise;
    } catch (e) {
        return e as ResourceError;
    }
    throw new Error('expected promise to reject');
}

const writable = (): FakeDirectoryHandle => {
    const root = new FakeDirectoryHandle('root');
    root.writePermission = 'granted';
    return root;
};

describe('fileOps - 名称规范化', () => {
    test('缺 .txt 时补全，已有 .txt（大小写不敏感）统一为小写', () => {
        expect(normalizeTxtName('蓝图')).toBe('蓝图.txt');
        expect(normalizeTxtName('  蓝图.TXT  ')).toBe('蓝图.txt');
    });

    test('空名、只有后缀、含路径分隔符都拒绝', () => {
        for (const bad of ['', '   ', '.txt', 'a/b', '../x']) {
            expect(() => normalizeTxtName(bad)).toThrow();
        }
    });
});

describe('fileOps - 重命名', () => {
    test('写出新文件并删除旧文件，内容保持一致', async () => {
        const root = writable();
        root.addFile('a.txt', 'BLUEPRINT:x');

        const result = await renameLocalTxt(asDirectory(root), 'a.txt', 'b');

        expect(result.path).toBe('b.txt');
        expect(root.files.has('a.txt')).toBe(false);
        expect(root.files.get('b.txt')?.text).toBe('BLUEPRINT:x');
    });

    test('子目录内重命名只改文件名，父路径不变', async () => {
        const root = writable();
        const sub = root.addDir('sub');
        sub.addFile('a.txt', 'A');

        const result = await renameLocalTxt(asDirectory(root), 'sub/a.txt', 'c.txt');

        expect(result.path).toBe('sub/c.txt');
        expect(sub.files.get('c.txt')?.text).toBe('A');
        expect(sub.files.has('a.txt')).toBe(false);
    });

    test('同名目标已存在 → NAME_CONFLICT，原文件保持不动', async () => {
        const root = writable();
        root.addFile('a.txt', 'A');
        root.addFile('b.txt', 'B');

        const error = await thrown(renameLocalTxt(asDirectory(root), 'a.txt', 'b'));

        expect(error.code).toBe('NAME_CONFLICT');
        expect(root.files.get('a.txt')?.text).toBe('A');
        expect(root.files.get('b.txt')?.text).toBe('B');
    });

    test('只改大小写 → NAME_CONFLICT，避免先写后删误删自身', async () => {
        const root = writable();
        root.addFile('a.txt', 'A');

        const error = await thrown(renameLocalTxt(asDirectory(root), 'a.txt', 'A'));

        expect(error.code).toBe('NAME_CONFLICT');
        expect(root.files.has('a.txt')).toBe(true);
    });

    test('新旧名相同时直接返回，不写盘', async () => {
        const root = writable();
        const file = root.addFile('a.txt', 'A');

        const result = await renameLocalTxt(asDirectory(root), 'a.txt', 'a');

        expect(result.path).toBe('a.txt');
        expect(file.writes).toEqual([]);
    });

    test('只读目录不申请写权限，直接拒绝', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'denied';
        root.addFile('a.txt', 'A');

        const error = await thrown(renameLocalTxt(asDirectory(root), 'a.txt', 'b'));

        expect(error.code).toBe('PERMISSION_DENIED');
        expect(root.requestLog).toEqual([]);
    });

    test('非 .txt 或不存在的源文件被拒绝', async () => {
        const root = writable();
        root.addFile('a.md', 'x');

        expect((await thrown(renameLocalTxt(asDirectory(root), 'a.md', 'b'))).code).toBe(
            'INVALID_FILE'
        );
        expect((await thrown(renameLocalTxt(asDirectory(root), 'ghost.txt', 'b'))).code).toBe(
            'NO_WRITABLE_HANDLE'
        );
    });
});

describe('fileOps - 复制', () => {
    test('生成原名_Code.txt，内容与磁盘原文一致', async () => {
        const root = writable();
        root.addFile('蓝图A.txt', 'BLUEPRINT:A');

        const result = await copyLocalTxt(asDirectory(root), '蓝图A.txt');

        expect(result.path).toBe('蓝图A_Code.txt');
        expect(root.files.get('蓝图A_Code.txt')?.text).toBe('BLUEPRINT:A');
        expect(root.files.has('蓝图A.txt')).toBe(true);
    });

    test('重复复制时递增为 原名_Code (2).txt', async () => {
        const root = writable();
        root.addFile('a.txt', 'A');

        await copyLocalTxt(asDirectory(root), 'a.txt');
        const second = await copyLocalTxt(asDirectory(root), 'a.txt');

        expect(second.path).toBe('a_Code (2).txt');
    });

    test('子目录内复制留在原目录', async () => {
        const root = writable();
        const sub = root.addDir('sub');
        sub.addFile('a.txt', 'A');

        const result = await copyLocalTxt(asDirectory(root), 'sub/a.txt');

        expect(result.path).toBe('sub/a_Code.txt');
        expect(sub.files.has('a_Code.txt')).toBe(true);
    });

    test('复制非 .txt 被拒绝', async () => {
        const root = writable();
        root.addFile('a.md', 'x');

        const error = await thrown(copyLocalTxt(asDirectory(root), 'a.md'));
        expect(error.code).toBe('INVALID_FILE');
    });
});

describe('fileOps - 删除', () => {
    test('删除目标文件，其他文件不受影响', async () => {
        const root = writable();
        root.addFile('a.txt', 'A');
        root.addFile('b.txt', 'B');

        await deleteLocalTxt(asDirectory(root), 'a.txt');

        expect(root.files.has('a.txt')).toBe(false);
        expect(root.files.has('b.txt')).toBe(true);
    });

    test('文件不存在时报 NO_WRITABLE_HANDLE，而不是写入失败', async () => {
        const root = writable();

        const error = await thrown(deleteLocalTxt(asDirectory(root), 'ghost.txt'));
        expect(error.code).toBe('NO_WRITABLE_HANDLE');
    });

    test('写权限被拒绝时不删除', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'denied';
        root.addFile('a.txt', 'A');

        const error = await thrown(deleteLocalTxt(asDirectory(root), 'a.txt'));

        expect(error.code).toBe('PERMISSION_DENIED');
        expect(root.files.has('a.txt')).toBe(true);
    });
});
