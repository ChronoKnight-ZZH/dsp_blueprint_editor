import { createGithubClient } from '@/resources/githubClient';
import { ResourceError } from '@/resources/errors';
import { MAX_BLOB_BYTES } from '@/resources/types';
import type { RepoRef } from '@/resources/types';

const REF: RepoRef = {
    owner: 'Owner',
    repo: 'Repo',
    key: 'owner/repo',
    htmlUrl: 'https://github.com/Owner/Repo',
};

interface CapturedCall {
    url: string;
    init: RequestInit;
}

function jsonResponse(
    body: unknown,
    status = 200,
    headers: Record<string, string> = {}
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
    });
}

function createFakeFetch(
    handler: (call: CapturedCall) => Response | Promise<Response>
) {
    const calls: CapturedCall[] = [];
    const fetchImpl: typeof fetch = async (input, init = {}) => {
        const call: CapturedCall = { url: String(input), init };
        calls.push(call);
        return handler(call);
    };
    return { fetchImpl, calls };
}

const repoPayload = {
    default_branch: 'main',
    full_name: 'Owner/Repo',
    html_url: 'https://github.com/Owner/Repo',
    private: false,
};

describe('createGithubClient - 请求构造', () => {
    test('固定发往 api.github.com，带版本头并禁用 HTTP 缓存', async () => {
        const { fetchImpl, calls } = createFakeFetch(() => jsonResponse(repoPayload));
        const client = createGithubClient({ fetchImpl });

        await client.getRepo(REF);

        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://api.github.com/repos/Owner/Repo');
        expect(calls[0].init.cache).toBe('no-store');

        const headers = new Headers(calls[0].init.headers);
        expect(headers.get('Accept')).toBe('application/vnd.github+json');
        expect(headers.get('X-GitHub-Api-Version')).toBe('2022-11-28');
        // 未配置 Token 时不发 Authorization，匿名额度按 IP 计算
        expect(headers.get('Authorization')).toBeNull();
    });

    test('Token 去除首尾空白后放进 Bearer 头，且不进 URL', async () => {
        const { fetchImpl, calls } = createFakeFetch(() => jsonResponse(repoPayload));
        const client = createGithubClient({
            fetchImpl,
            getToken: () => '  ghp_example  ',
        });

        await client.getRepo(REF);

        const headers = new Headers(calls[0].init.headers);
        expect(headers.get('Authorization')).toBe('Bearer ghp_example');
        expect(calls[0].url).not.toContain('ghp_example');
    });

    test('apiBase 末尾斜杠被规范化', async () => {
        const { fetchImpl, calls } = createFakeFetch(() => jsonResponse(repoPayload));
        const client = createGithubClient({
            fetchImpl,
            apiBase: 'https://example.test/',
        });

        await client.getRepo(REF);

        expect(calls[0].url).toBe('https://example.test/repos/Owner/Repo');
    });
});

describe('createGithubClient - 数据映射', () => {
    test('getRepo 映射默认分支与元信息', async () => {
        const { fetchImpl } = createFakeFetch(() => jsonResponse(repoPayload));
        const client = createGithubClient({ fetchImpl });

        await expect(client.getRepo(REF)).resolves.toEqual({
            defaultBranch: 'main',
            fullName: 'Owner/Repo',
            htmlUrl: 'https://github.com/Owner/Repo',
            private: false,
        });
    });

    test('getRepo 缺 default_branch 视为无效响应', async () => {
        const { fetchImpl } = createFakeFetch(() => jsonResponse({}));
        const client = createGithubClient({ fetchImpl });

        await expect(client.getRepo(REF)).rejects.toMatchObject({
            code: 'INVALID_RESPONSE',
        });
    });

    test('getTree 传 recursive=1，并对分支名做 URL 编码', async () => {
        const { fetchImpl, calls } = createFakeFetch(() =>
            jsonResponse({
                tree: [
                    { path: 'a.txt', mode: '100644', type: 'blob', sha: 's1', size: 10 },
                    { path: 'dir', mode: '040000', type: 'tree', sha: 's2' },
                ],
                truncated: false,
            })
        );
        const client = createGithubClient({ fetchImpl });

        const result = await client.getTree(REF, 'feature/x', true);

        expect(calls[0].url).toBe(
            'https://api.github.com/repos/Owner/Repo/git/trees/feature%2Fx?recursive=1'
        );
        expect(result.entries).toHaveLength(2);
        expect(result.truncated).toBe(false);
    });

    test('getTree 的 truncated 缺失按 false，tree 非数组视为无效响应', async () => {
        const { fetchImpl } = createFakeFetch(() => jsonResponse({ tree: [] }));
        const client = createGithubClient({ fetchImpl });
        await expect(client.getTree(REF, 'main', false)).resolves.toEqual({
            entries: [],
            truncated: false,
        });

        const bad = createFakeFetch(() => jsonResponse({ tree: 'nope' }));
        const badClient = createGithubClient({ fetchImpl: bad.fetchImpl });
        await expect(badClient.getTree(REF, 'main', true)).rejects.toMatchObject({
            code: 'INVALID_RESPONSE',
        });
    });

    test('getBlobText 解 Base64（含折行）为 UTF-8 文本', async () => {
        const { fetchImpl, calls } = createFakeFetch(() =>
            jsonResponse({
                content: '6JOd\n5Zu+\n',
                encoding: 'base64',
                size: 6,
                sha: 'blob-sha',
            })
        );
        const client = createGithubClient({ fetchImpl });

        await expect(client.getBlobText(REF, 'blob-sha')).resolves.toEqual({
            text: '蓝图',
            size: 6,
            sha: 'blob-sha',
        });
        expect(calls[0].url).toBe(
            'https://api.github.com/repos/Owner/Repo/git/blobs/blob-sha'
        );
    });

    test('getRateLimit 读取 resources.core 并记录更新时间', async () => {
        const { fetchImpl, calls } = createFakeFetch(() =>
            jsonResponse({
                resources: { core: { limit: 60, remaining: 42, reset: 1767225600 } },
            })
        );
        const client = createGithubClient({ fetchImpl });

        const info = await client.getRateLimit();

        expect(calls[0].url).toBe('https://api.github.com/rate_limit');
        expect(info).toMatchObject({ limit: 60, remaining: 42, reset: 1767225600 });
        expect(info.updatedAt).toBeGreaterThan(0);
    });

    test('getRateLimit 缺 core 视为无效响应', async () => {
        const { fetchImpl } = createFakeFetch(() => jsonResponse({ resources: {} }));
        const client = createGithubClient({ fetchImpl });

        await expect(client.getRateLimit()).rejects.toMatchObject({
            code: 'INVALID_RESPONSE',
        });
    });
});

describe('createGithubClient - Blob 边界', () => {
    test('响应 size 超过 10 MiB 时在解码前拒绝', async () => {
        const { fetchImpl } = createFakeFetch(() =>
            jsonResponse({
                content: 'aGVsbG8=',
                encoding: 'base64',
                size: MAX_BLOB_BYTES + 1,
                sha: 'big',
            })
        );
        const client = createGithubClient({ fetchImpl });

        await expect(client.getBlobText(REF, 'big')).rejects.toMatchObject({
            code: 'FILE_TOO_LARGE',
        });
    });

    test('encoding 非 base64 且无内容 → FILE_TOO_LARGE（GitHub 超大文件的表现）', async () => {
        const { fetchImpl } = createFakeFetch(() =>
            jsonResponse({ content: '', encoding: 'none', size: 0, sha: 'big' })
        );
        const client = createGithubClient({ fetchImpl });

        await expect(client.getBlobText(REF, 'big')).rejects.toMatchObject({
            code: 'FILE_TOO_LARGE',
        });
    });

    test('encoding 非 base64 但有内容 → DECODE_FAILED', async () => {
        const { fetchImpl } = createFakeFetch(() =>
            jsonResponse({ content: 'aGVsbG8=', encoding: 'utf-8', size: 5, sha: 'x' })
        );
        const client = createGithubClient({ fetchImpl });

        await expect(client.getBlobText(REF, 'x')).rejects.toMatchObject({
            code: 'DECODE_FAILED',
        });
    });

    test('content 为空 → EMPTY_CONTENT', async () => {
        const { fetchImpl } = createFakeFetch(() =>
            jsonResponse({ content: '', encoding: 'base64', size: 0, sha: 'x' })
        );
        const client = createGithubClient({ fetchImpl });

        await expect(client.getBlobText(REF, 'x')).rejects.toMatchObject({
            code: 'EMPTY_CONTENT',
        });
    });

    test('非法 Base64 → DECODE_FAILED', async () => {
        const { fetchImpl } = createFakeFetch(() =>
            jsonResponse({ content: '!!!', encoding: 'base64', size: 3, sha: 'x' })
        );
        const client = createGithubClient({ fetchImpl });

        await expect(client.getBlobText(REF, 'x')).rejects.toMatchObject({
            code: 'DECODE_FAILED',
        });
    });
});

describe('createGithubClient - 错误映射', () => {
    const clientWith = (response: Response) => {
        const { fetchImpl } = createFakeFetch(() => response);
        return createGithubClient({ fetchImpl });
    };

    test('401 → UNAUTHORIZED，并保留 GitHub 的错误消息', async () => {
        const client = clientWith(jsonResponse({ message: 'Bad credentials' }, 401));
        await expect(client.getRepo(REF)).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
            status: 401,
            message: 'Bad credentials',
        });
    });

    test('403 缺少 x-ratelimit-remaining 头 → FORBIDDEN，不能误判为限流', async () => {
        const client = clientWith(jsonResponse({ message: 'Resource not accessible' }, 403));
        await expect(client.getRepo(REF)).rejects.toMatchObject({
            code: 'FORBIDDEN',
            status: 403,
        });
    });

    test('403 且 remaining 明确为 0 → RATE_LIMITED，带重置时间', async () => {
        const client = clientWith(
            jsonResponse({ message: 'API rate limit exceeded' }, 403, {
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': '1767225600',
            })
        );
        await expect(client.getRepo(REF)).rejects.toMatchObject({
            code: 'RATE_LIMITED',
            status: 403,
            reset: 1767225600,
        });
    });

    test('403 且 remaining 非 0 → FORBIDDEN', async () => {
        const client = clientWith(
            jsonResponse({ message: 'Forbidden' }, 403, { 'x-ratelimit-remaining': '12' })
        );
        await expect(client.getRepo(REF)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    test('429 不看头也判限流（HTTP 语义明确）', async () => {
        const client = clientWith(jsonResponse({ message: 'Too many requests' }, 429));
        await expect(client.getRepo(REF)).rejects.toMatchObject({
            code: 'RATE_LIMITED',
            status: 429,
        });
    });

    test('404 → NOT_FOUND；其他状态 → NETWORK 且保留状态码', async () => {
        await expect(clientWith(jsonResponse({ message: 'Not Found' }, 404)).getRepo(REF)).rejects.toMatchObject({
            code: 'NOT_FOUND',
            status: 404,
        });
        await expect(
            clientWith(new Response('', { status: 500 })).getRepo(REF)
        ).rejects.toMatchObject({ code: 'NETWORK', status: 500 });
    });

    test('错误体消息截断到 200 字符，避免整页错误塞进 UI', async () => {
        const client = clientWith(jsonResponse({ message: 'x'.repeat(300) }, 403));
        try {
            await client.getRepo(REF);
            throw new Error('should not resolve');
        } catch (e) {
            expect(e).toBeInstanceOf(ResourceError);
            expect((e as ResourceError).message).toHaveLength(200);
        }
    });

    test('200 但响应不是 JSON → INVALID_RESPONSE', async () => {
        const client = clientWith(
            new Response('not json', { status: 200, headers: { 'content-type': 'text/html' } })
        );
        await expect(client.getRepo(REF)).rejects.toMatchObject({
            code: 'INVALID_RESPONSE',
        });
    });

    test('网络异常收敛为 NETWORK；AbortError 原样抛出', async () => {
        const offline = createFakeFetch(() => {
            throw new TypeError('Failed to fetch');
        });
        await expect(
            createGithubClient({ fetchImpl: offline.fetchImpl }).getRepo(REF)
        ).rejects.toMatchObject({ code: 'NETWORK' });

        const aborted = createFakeFetch(() => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            throw error;
        });
        try {
            await createGithubClient({ fetchImpl: aborted.fetchImpl }).getRepo(REF);
            throw new Error('should not resolve');
        } catch (e) {
            expect(e).not.toBeInstanceOf(ResourceError);
            expect((e as Error).name).toBe('AbortError');
        }
    });
});
