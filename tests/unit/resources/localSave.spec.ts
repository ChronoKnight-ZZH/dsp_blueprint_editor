import {
    downloadText,
    ensureUniqueFilePath,
    sanitizeFileName,
    saveTextAs,
    saveTextToFolder,
} from '@/resources/localSave';
import type { DownloadEnv } from '@/resources/localSave';
import { DEFAULT_SAVE_FILE_NAME, MAX_LOCAL_FILE_BYTES } from '@/resources/types';
import type { ResourceError } from '@/resources/errors';
import { FakeDirectoryHandle, asDirectory } from './fakeFs';

function thrown(promise: Promise<unknown>): Promise<ResourceError> {
    return promise.then(
        () => {
            throw new Error('expected promise to reject');
        },
        (e: ResourceError) => e
    );
}

function fakeDownloadEnv() {
    const blobs: Blob[] = [];
    const revoked: string[] = [];
    const scheduled: Array<() => void> = [];
    let clicks = 0;
    const anchor = {
        href: '',
        download: '',
        rel: '',
        click: () => {
            clicks += 1;
        },
    } as unknown as HTMLAnchorElement;

    const env: DownloadEnv = {
        createObjectURL: (blob) => {
            blobs.push(blob);
            return 'blob:fake';
        },
        revokeObjectURL: (url) => revoked.push(url),
        createAnchor: () => anchor,
        schedule: (callback) => scheduled.push(callback),
    };

    return { env, blobs, revoked, scheduled, anchor, clicks: () => clicks };
}

describe('localSave - sanitizeFileName', () => {
    test('路径分隔符与保留字符变成下划线', () => {
        expect(sanitizeFileName('a/b.txt')).toBe('a_b.txt');
        expect(sanitizeFileName('a\\b.txt')).toBe('a_b.txt');
        expect(sanitizeFileName('a:b*c?.txt')).toBe('a_b_c_.txt');
        expect(sanitizeFileName('a\u0000b.txt')).toBe('a_b.txt');
    });

    test('.. 与开头的点被去掉，防止写到上级目录', () => {
        expect(sanitizeFileName('../a.txt')).toBe('_a.txt');
        expect(sanitizeFileName('..')).toBe(DEFAULT_SAVE_FILE_NAME);
        expect(sanitizeFileName('.hidden.txt')).toBe('hidden.txt');
    });

    test('缺 .txt 时补全，已有则保留（大小写不动）', () => {
        expect(sanitizeFileName('blueprint')).toBe('blueprint.txt');
        expect(sanitizeFileName('a.TXT')).toBe('a.TXT');
    });

    test('空名字回落到默认名，超长名字被截断', () => {
        expect(sanitizeFileName('')).toBe(DEFAULT_SAVE_FILE_NAME);
        expect(sanitizeFileName('   ')).toBe(DEFAULT_SAVE_FILE_NAME);
        expect(sanitizeFileName('x'.repeat(200)).length).toBe(124);
    });
});

describe('localSave - downloadText', () => {
    test('走注入的浏览器能力：净化文件名、触发点击、延后释放 URL', async () => {
        const fake = fakeDownloadEnv();

        downloadText('BLUEPRINT:abc', '../evil.txt', fake.env);

        expect(fake.clicks()).toBe(1);
        expect(fake.anchor.download).toBe('_evil.txt');
        expect(fake.anchor.href).toBe('blob:fake');
        expect(await fake.blobs[0].text()).toBe('BLUEPRINT:abc');

        // 释放必须延后，否则 Chromium 会取消下载
        expect(fake.revoked).toEqual([]);
        fake.scheduled.forEach((callback) => callback());
        expect(fake.revoked).toEqual(['blob:fake']);
    });

    test('node 环境没有 document 时抛 WRITE_FAILED，而不是 ReferenceError', async () => {
        const error = await thrown(
            Promise.resolve().then(() => downloadText('x', 'a.txt'))
        );
        expect(error.code).toBe('WRITE_FAILED');
    });
});

describe('localSave - saveTextToFolder（覆盖写回）', () => {
    test('整份覆盖原文件，返回写入字节数', async () => {
        const root = new FakeDirectoryHandle('root');
        const file = root.addFile('a.txt', 'OLD-CONTENT-LONGER');
        root.writePermission = 'granted';

        const result = await saveTextToFolder(asDirectory(root), 'a.txt', 'NEW');

        expect(result).toEqual({ path: 'a.txt', size: 3 });
        // 只写一次，且写入内容就是新文本（不是追加）
        expect(file.writes).toEqual(['NEW']);
        expect(file.text).toBe('NEW');
        expect(file.size).toBe(3);
    });

    test('权限为 prompt 时先申请再写', async () => {
        const root = new FakeDirectoryHandle('root');
        root.addFile('a.txt', 'x');
        root.writePermission = 'prompt';
        root.requestResult = 'granted';

        await saveTextToFolder(asDirectory(root), 'a.txt', 'y');

        expect(root.requestLog).toEqual(['readwrite']);
    });

    test('写权限 denied → PERMISSION_DENIED，且不发起请求', async () => {
        const root = new FakeDirectoryHandle('root');
        root.addFile('a.txt', 'x');
        root.writePermission = 'denied';

        const error = await thrown(saveTextToFolder(asDirectory(root), 'a.txt', 'y'));
        expect(error.code).toBe('PERMISSION_DENIED');
        expect(root.requestLog).toEqual([]);
    });

    test('非 .txt 目标被拒绝', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'granted';

        const error = await thrown(saveTextToFolder(asDirectory(root), 'a.md', 'y'));
        expect(error.code).toBe('INVALID_FILE');
    });

    test('目标文件不存在（被删/不在目录内）→ NO_WRITABLE_HANDLE', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'granted';

        const error = await thrown(saveTextToFolder(asDirectory(root), 'gone.txt', 'y'));
        expect(error.code).toBe('NO_WRITABLE_HANDLE');
    });

    test('超出 10 MiB 直接拒绝，不写坏文件', async () => {
        const root = new FakeDirectoryHandle('root');
        root.addFile('a.txt', 'x');
        root.writePermission = 'granted';

        const error = await thrown(
            saveTextToFolder(asDirectory(root), 'a.txt', 'x'.repeat(MAX_LOCAL_FILE_BYTES + 1))
        );
        expect(error.code).toBe('FILE_TOO_LARGE');
    });

    test('写入失败（磁盘满）→ WRITE_FAILED，不抛出原始异常', async () => {
        const root = new FakeDirectoryHandle('root');
        const file = root.addFile('a.txt', 'x');
        file.failWrite = new Error('disk full');
        root.writePermission = 'granted';

        const error = await thrown(saveTextToFolder(asDirectory(root), 'a.txt', 'y'));
        expect(error.code).toBe('WRITE_FAILED');
    });
});

describe('localSave - ensureUniqueFilePath（重名递增）', () => {
    test('无冲突时用原名字', async () => {
        const root = new FakeDirectoryHandle('root');
        await expect(ensureUniqueFilePath(asDirectory(root), 'a.txt')).resolves.toBe('a.txt');
    });

    test('重名依次追加 (2)、(3)', async () => {
        const root = new FakeDirectoryHandle('root');
        root.addFile('a.txt');

        await expect(ensureUniqueFilePath(asDirectory(root), 'a.txt')).resolves.toBe('a (2).txt');

        root.addFile('a (2).txt');
        await expect(ensureUniqueFilePath(asDirectory(root), 'a.txt')).resolves.toBe('a (3).txt');
    });

    test('嵌套目录的副本留在原目录，不落到根目录', async () => {
        const root = new FakeDirectoryHandle('root');
        const sub = root.addDir('sub');
        sub.addFile('a.txt');

        await expect(ensureUniqueFilePath(asDirectory(root), 'sub/a.txt')).resolves.toBe(
            'sub/a (2).txt'
        );
    });

    test('父目录不存在 → NO_WRITABLE_HANDLE', async () => {
        const root = new FakeDirectoryHandle('root');

        const error = await thrown(ensureUniqueFilePath(asDirectory(root), 'nope/a.txt'));
        expect(error.code).toBe('NO_WRITABLE_HANDLE');
    });

    test('名字里的非法字符先被净化', async () => {
        const root = new FakeDirectoryHandle('root');
        await expect(ensureUniqueFilePath(asDirectory(root), 'a?.txt')).resolves.toBe('a_.txt');
    });
});

describe('localSave - saveTextAs（另存为）', () => {
    test('创建新文件而不是覆盖原文件', async () => {
        const root = new FakeDirectoryHandle('root');
        const original = root.addFile('blueprint.txt', 'ORIGINAL');
        root.writePermission = 'granted';

        const result = await saveTextAs(asDirectory(root), 'blueprint.txt', 'COPY');

        expect(result).toEqual({ path: 'blueprint (2).txt', size: 4 });
        expect(original.writes).toEqual([]);
        expect(root.files.get('blueprint (2).txt')?.text).toBe('COPY');
    });

    test('连续另存为继续递增，不覆盖上一次的副本', async () => {
        const root = new FakeDirectoryHandle('root');
        root.addFile('blueprint.txt', 'ORIGINAL');
        root.writePermission = 'granted';

        const first = await saveTextAs(asDirectory(root), 'blueprint.txt', 'A');
        const second = await saveTextAs(asDirectory(root), 'blueprint.txt', 'B');

        expect(first.path).toBe('blueprint (2).txt');
        expect(second.path).toBe('blueprint (3).txt');
        expect(root.files.get('blueprint (2).txt')?.text).toBe('A');
        expect(root.files.get('blueprint (3).txt')?.text).toBe('B');
    });

    test('本地文件另存为在原目录生成副本', async () => {
        const root = new FakeDirectoryHandle('root');
        const sub = root.addDir('sub');
        sub.addFile('a.txt', 'ORIGINAL');
        root.writePermission = 'granted';

        const result = await saveTextAs(asDirectory(root), 'sub/a.txt', 'COPY');

        expect(result.path).toBe('sub/a (2).txt');
        expect(sub.files.get('a (2).txt')?.text).toBe('COPY');
    });

    test('没有目录写权限时拒绝，不创建任何文件', async () => {
        const root = new FakeDirectoryHandle('root');
        root.writePermission = 'denied';

        const error = await thrown(saveTextAs(asDirectory(root), 'blueprint.txt', 'A'));
        expect(error.code).toBe('PERMISSION_DENIED');
        expect(root.files.size).toBe(0);
    });
});
