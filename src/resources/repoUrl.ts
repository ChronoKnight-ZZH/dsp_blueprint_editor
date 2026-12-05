/**
 * GitHub 仓库 URL 的解析与规范化。
 *
 * 输入只用于解析 `owner/repo`，**不会**被直接拿去做 `fetch` 地址：请求固定发往
 * `https://api.github.com`（见 `githubClient.ts`），所以这里必须拒绝一切非 github.com
 * 的 host、深层 `/tree/`、`/blob/` 链接，避免把用户输入变成任意主机请求。
 *
 * 允许的写法：完整 URL、末尾 `.git`、末尾 `/`、省略协议的 `github.com/owner/repo`、
 * 以及 `owner/repo` 简写（仅用于手输，方便添加仓库）。
 */
import { ResourceError } from "./errors";
import type { RepoRef } from "./types";

/** 单段 owner/repo 的字符集合：GitHub 用户名与仓库名允许字母数字、`-`、`_`、`.` */
const SEGMENT = /^[\w.-]+$/;
const SHORTHAND = /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/;

export function parseRepoUrl(input: string): RepoRef {
    const raw = input.trim();
    if (!raw) throw new ResourceError("INVALID_REPO_URL", "EMPTY");

    // 简写先展开成完整 URL，后面只有一条解析路径，避免两套校验逻辑漂移
    const isShorthand = SHORTHAND.test(raw);
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const urlText = isShorthand ? `https://github.com/${raw}` : withProtocol;

    let url: URL;
    try {
        url = new URL(urlText);
    } catch {
        throw new ResourceError("INVALID_REPO_URL", "PARSE");
    }

    // 只接受 https：仓库地址不会带凭据，避免把 Token 之类的东西误放进 URL
    if (url.protocol !== "https:") throw new ResourceError("INVALID_REPO_URL", "PROTOCOL");
    if (url.hostname !== "github.com" && url.hostname !== "www.github.com") {
        throw new ResourceError("INVALID_REPO_URL", "HOST");
    }

    const parts = url.pathname.split("/").filter(Boolean);
    // 深层链接（/tree/main、/blob/…）与"只有 owner"都在这里被拒
    if (parts.length !== 2) throw new ResourceError("INVALID_REPO_URL", "PATH");

    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, "");
    if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) {
        throw new ResourceError("INVALID_REPO_URL", "SEGMENT");
    }

    return {
        owner,
        repo,
        key: `${owner.toLowerCase()}/${repo.toLowerCase()}`,
        htmlUrl: `https://github.com/${owner}/${repo}`,
    };
}

/**
 * 是否 `.txt`：所有打开的入口（树节点、保存前校验）都走这里，
 * 不要在其他地方散落 `endsWith(".txt")`，大小写不一致会漏判。
 */
export function isTxtFileName(name: string): boolean {
    return name.toLowerCase().endsWith(".txt");
}
