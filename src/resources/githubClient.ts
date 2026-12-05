/**
 * GitHub REST 客户端：Repo 元数据、Git Trees、Git Blobs、Rate Limit。
 *
 * 设计边界（对应方案 §3.1 / §3.5 / §6.6）：
 * - 请求 host 固定 `https://api.github.com`，仓库 URL 只用来解析 owner/repo；
 * - Token 只进 `Authorization` 头，不进 URL、日志、缓存；
 * - 一律 `cache: "no-store"`，避免私有仓库响应进 HTTP/SW 缓存；
 * - 错误统一映射成 `ResourceError`，UI 只认错误码；
 * - 其他模块不直接 `fetch`，都在这里收口。
 */
import { base64ToBytes, bytesToUtf8 } from "./base64";
import { ResourceError } from "./errors";
import { MAX_BLOB_BYTES } from "./types";
import type {
    GithubBlobResponse,
    GithubRateLimitResponse,
    GithubRepoResponse,
    GithubTreeEntry,
    GithubTreeResponse,
    RateLimitInfo,
    RepoInfo,
    RepoRef,
} from "./types";

const DEFAULT_API_BASE = "https://api.github.com";
const API_VERSION = "2022-11-28";

export interface GithubClientOptions {
    /** 每次请求现取，Token 保存/清除后无需重建客户端 */
    getToken?: () => string;
    /** 测试注入；默认用 globalThis.fetch */
    fetchImpl?: typeof fetch;
    /** 默认 https://api.github.com；测试可指向本地假服务 */
    apiBase?: string;
}

export interface GithubClient {
    getRepo(ref: RepoRef, signal?: AbortSignal): Promise<RepoInfo>;
    /**
     * `treeSha` 可为分支名、tag、commit SHA 或 tree SHA（GitHub 自动解析）。
     * 本方案传 `RepoInfo.defaultBranch`，不需要先查 commit SHA。
     */
    getTree(
        ref: RepoRef,
        treeSha: string,
        recursive: boolean,
        signal?: AbortSignal
    ): Promise<{ entries: GithubTreeEntry[]; truncated: boolean }>;
    getBlobText(
        ref: RepoRef,
        sha: string,
        signal?: AbortSignal
    ): Promise<{ text: string; size: number; sha: string }>;
    getRateLimit(signal?: AbortSignal): Promise<RateLimitInfo>;
}

/** owner/repo 都要编码：仓库名允许 `.`，但用户名不允许出现路径分隔符 */
function repoPath(ref: RepoRef): string {
    return `${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
}

/**
 * 把非 2xx 响应映射成错误码。
 *
 * 关键坑：`headers.get()` 在头不存在时返回 `null`，而 `Number(null) === 0`，
 * 若直接比较会把普通权限不足的 403 误判成限流。这里先区分 null 与 NaN。
 */
async function toGithubError(response: Response): Promise<ResourceError> {
    const remainingHeader = response.headers.get("x-ratelimit-remaining");
    const remaining = remainingHeader === null ? Number.NaN : Number(remainingHeader);
    const resetHeader = response.headers.get("x-ratelimit-reset");
    const resetValue = resetHeader === null ? Number.NaN : Number(resetHeader);
    const reset = Number.isFinite(resetValue) ? resetValue : undefined;

    // 错误体只取前 200 字符，避免把整页 HTML 错误页塞进 UI
    let detail = "";
    try {
        const body = (await response.json()) as { message?: unknown };
        if (typeof body?.message === "string") detail = body.message.slice(0, 200);
    } catch {
        // 非 JSON 错误体（代理页、网关错误）忽略即可
    }

    if (response.status === 401) return new ResourceError("UNAUTHORIZED", detail, 401);
    // 429 本身语义就是「请求过多」，不依赖头；403 必须由头明确为 0 才算限流
    if (response.status === 429) {
        return new ResourceError("RATE_LIMITED", detail, 429, reset);
    }
    if (response.status === 403 && remaining === 0) {
        return new ResourceError("RATE_LIMITED", detail, 403, reset);
    }
    if (response.status === 403) return new ResourceError("FORBIDDEN", detail, 403);
    if (response.status === 404) return new ResourceError("NOT_FOUND", detail, 404);
    return new ResourceError("NETWORK", detail || response.statusText, response.status);
}

export function createGithubClient(options: GithubClientOptions = {}): GithubClient {
    const getToken = options.getToken ?? (() => "");
    const apiBase = (options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, "");
    const fetchImpl =
        options.fetchImpl ??
        ((input: RequestInfo | URL, init?: RequestInit) =>
            globalThis.fetch(input, init));

    async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
        const headers = new Headers(init.headers);
        headers.set("Accept", "application/vnd.github+json");
        // 浏览器禁止设置 User-Agent，这里也不尝试
        headers.set("X-GitHub-Api-Version", API_VERSION);
        const token = getToken().trim();
        if (token) headers.set("Authorization", `Bearer ${token}`);

        let response: Response;
        try {
            response = await fetchImpl(`${apiBase}${path}`, {
                ...init,
                headers,
                cache: "no-store",
            });
        } catch (e) {
            // 取消请求要原样抛，让调用方按 AbortError 处理；其余都算网络失败
            if ((e as Error)?.name === "AbortError") throw e;
            throw new ResourceError("NETWORK", String(e));
        }

        if (!response.ok) throw await toGithubError(response);

        try {
            return (await response.json()) as T;
        } catch (e) {
            throw new ResourceError("INVALID_RESPONSE", String(e), response.status);
        }
    }

    return {
        async getRepo(ref, signal) {
            const data = await requestJson<GithubRepoResponse>(
                `/repos/${repoPath(ref)}`,
                { signal }
            );
            if (typeof data.default_branch !== "string" || !data.default_branch) {
                throw new ResourceError("INVALID_RESPONSE", "default_branch");
            }
            return {
                defaultBranch: data.default_branch,
                fullName: data.full_name,
                htmlUrl: data.html_url,
                private: data.private === true,
            };
        },

        async getTree(ref, treeSha, recursive, signal) {
            const query = recursive ? "?recursive=1" : "";
            const data = await requestJson<GithubTreeResponse>(
                `/repos/${repoPath(ref)}/git/trees/${encodeURIComponent(treeSha)}${query}`,
                { signal }
            );
            if (!Array.isArray(data.tree)) {
                throw new ResourceError("INVALID_RESPONSE", "tree");
            }
            // truncated 缺失按 false 处理：只有明确 true 才提示树不完整
            return { entries: data.tree, truncated: data.truncated === true };
        },

        async getBlobText(ref, sha, signal) {
            const data = await requestJson<GithubBlobResponse>(
                `/repos/${repoPath(ref)}/git/blobs/${encodeURIComponent(sha)}`,
                { signal }
            );
            // 兜底：正常应在调用方先用 tree.size 预检，避免浪费 Blob 额度
            if (typeof data.size === "number" && data.size > MAX_BLOB_BYTES) {
                throw new ResourceError("FILE_TOO_LARGE");
            }
            if (data.encoding !== "base64") {
                // 超过 Blob 上限（约 100 MB）时 GitHub 返回 encoding: "none" + 空 content
                throw new ResourceError(
                    data.content ? "DECODE_FAILED" : "FILE_TOO_LARGE",
                    `encoding:${String(data.encoding)}`
                );
            }
            if (!data.content) throw new ResourceError("EMPTY_CONTENT");

            const bytes = base64ToBytes(data.content);
            if (bytes.byteLength > MAX_BLOB_BYTES) {
                throw new ResourceError("FILE_TOO_LARGE");
            }
            return {
                text: bytesToUtf8(bytes),
                size: bytes.byteLength,
                sha: data.sha,
            };
        },

        async getRateLimit(signal) {
            const data = await requestJson<GithubRateLimitResponse>(
                "/rate_limit",
                { signal }
            );
            const core = data.resources?.core;
            if (
                !core ||
                !Number.isFinite(core.limit) ||
                !Number.isFinite(core.remaining) ||
                !Number.isFinite(core.reset)
            ) {
                throw new ResourceError("INVALID_RESPONSE", "rate_limit");
            }
            return {
                limit: core.limit,
                remaining: core.remaining,
                reset: core.reset,
                updatedAt: Date.now(),
            };
        },
    };
}
