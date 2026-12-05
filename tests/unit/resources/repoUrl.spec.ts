import { isTxtFileName, parseRepoUrl } from '@/resources/repoUrl';
import { ResourceError } from '@/resources/errors';

/** 取解析失败的错误码；若没抛错则返回 null，避免每个用例都写 try/catch */
function failureCode(input: string): string | null {
    try {
        parseRepoUrl(input);
        return null;
    } catch (e) {
        expect(e).toBeInstanceOf(ResourceError);
        return (e as ResourceError).code;
    }
}

describe('parseRepoUrl - 允许的写法', () => {
    test('完整 URL 解析出 owner/repo/key/htmlUrl', () => {
        expect(parseRepoUrl('https://github.com/TTenYX/TTenYXDSPBlueprints')).toEqual({
            owner: 'TTenYX',
            repo: 'TTenYXDSPBlueprints',
            key: 'ttenyx/ttenyxdspblueprints',
            htmlUrl: 'https://github.com/TTenYX/TTenYXDSPBlueprints',
        });
    });

    test('末尾 .git 被去掉', () => {
        const ref = parseRepoUrl('https://github.com/owner/repo.git');
        expect(ref.repo).toBe('repo');
        expect(ref.key).toBe('owner/repo');
    });

    test('末尾斜杠、首尾空格不影响解析', () => {
        expect(parseRepoUrl('  https://github.com/owner/repo/  ').key).toBe('owner/repo');
    });

    test('owner/repo 简写按 github.com 展开', () => {
        expect(parseRepoUrl('owner/repo')).toEqual({
            owner: 'owner',
            repo: 'repo',
            key: 'owner/repo',
            htmlUrl: 'https://github.com/owner/repo',
        });
    });

    test('省略协议的 github.com/owner/repo 可用', () => {
        expect(parseRepoUrl('github.com/owner/repo').key).toBe('owner/repo');
    });

    test('www.github.com 与大小写混合的主机名被规范化', () => {
        const ref = parseRepoUrl('HTTPS://WWW.GITHUB.COM/Owner/Repo');
        expect(ref.owner).toBe('Owner');
        expect(ref.key).toBe('owner/repo');
    });

    test('仓库名里的点号保留（如 dsp.blueprints）', () => {
        expect(parseRepoUrl('owner/dsp.blueprints').repo).toBe('dsp.blueprints');
    });
});

describe('parseRepoUrl - 拒绝的写法', () => {
    test('空串', () => {
        expect(failureCode('')).toBe('INVALID_REPO_URL');
        expect(failureCode('   ')).toBe('INVALID_REPO_URL');
    });

    test('非 github.com 域名（含 gitlab、私有 Git 服务器）', () => {
        expect(failureCode('https://gitlab.com/owner/repo')).toBe('INVALID_REPO_URL');
        expect(failureCode('https://git.example.com/owner/repo')).toBe('INVALID_REPO_URL');
    });

    test('非 https 协议', () => {
        expect(failureCode('http://github.com/owner/repo')).toBe('INVALID_REPO_URL');
    });

    test('深层链接 /tree/ 与 /blob/', () => {
        expect(failureCode('https://github.com/owner/repo/tree/main')).toBe('INVALID_REPO_URL');
        expect(failureCode('https://github.com/owner/repo/blob/main/a.txt')).toBe('INVALID_REPO_URL');
    });

    test('只有 owner 或只有 host', () => {
        expect(failureCode('https://github.com/owner')).toBe('INVALID_REPO_URL');
        expect(failureCode('https://github.com/')).toBe('INVALID_REPO_URL');
    });

    test('SSH 形式（git@github.com:owner/repo.git）不能当 URL 用', () => {
        expect(failureCode('git@github.com:owner/repo.git')).toBe('INVALID_REPO_URL');
    });

    test('含空格的非法片段', () => {
        expect(failureCode('owner/re po')).toBe('INVALID_REPO_URL');
    });
});

describe('isTxtFileName', () => {
    test('大小写不敏感，只认扩展名', () => {
        expect(isTxtFileName('a.txt')).toBe(true);
        expect(isTxtFileName('A.TXT')).toBe(true);
        expect(isTxtFileName('蓝图.Txt')).toBe(true);
    });

    test('非 .txt 与"仅包含 txt 字样"的文件不算', () => {
        expect(isTxtFileName('a.md')).toBe(false);
        expect(isTxtFileName('txt')).toBe(false);
        expect(isTxtFileName('a.txt.bak')).toBe(false);
        expect(isTxtFileName('a.txt/')).toBe(false);
    });
});
