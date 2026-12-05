/**
 * GitHub Token 与自定义仓库的本地持久化。
 *
 * 存储边界（方案 §3.2 / §3.3 / §6.6）：
 * - Token 与仓库列表放 `localStorage`（体积小、同步读写），目录句柄不放这里；
 * - Token 只用于请求头，绝不进 URL、日志、缓存记录；
 * - 内置仓库（TTenYX）固定保留，不可编辑/删除，去重时也算在内；
 * - 写顺序固定「校验 → 改内存 → 持久化」，持久化失败必须回滚内存，
 *   否则刷新后内存与 localStorage 不一致。
 *
 * 存储通过参数注入而不是直接抓 `localStorage`：Jest 是 node 环境没有该全局，
 * 且隐私模式下访问 `localStorage` 本身就可能抛 SecurityError。
 */
import { reactive } from "vue";
import { ResourceError } from "./errors";
import { parseRepoUrl } from "./repoUrl";
import { CUSTOM_REPOS_STORAGE_KEY, MAX_CUSTOM_REPOS, TOKEN_STORAGE_KEY } from "./types";
import type { RepoConfig } from "./types";

/** 只用到这三个方法，便于测试注入内存实现 */
export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface GithubSettingsState {
    token: string;
    customRepos: RepoConfig[];
}

/** 预置仓库不可编辑：`id` 用 `builtin:` 前缀，UI 据此隐藏编辑/删除入口 */
export const BUILTIN_REPOS: readonly RepoConfig[] = Object.freeze([
    Object.freeze({
        id: "builtin:ttenyx",
        name: "TTenYX",
        url: "https://github.com/TTenYX/TTenYXDSPBlueprints.git",
        builtin: true,
    }),
]);

function readToken(storage: StorageLike | null): string {
    if (!storage) return "";
    try {
        return storage.getItem(TOKEN_STORAGE_KEY)?.trim() ?? "";
    } catch {
        return "";
    }
}

/**
 * 读取时逐条清洗：非对象、非法 URL、与内置或其他自定义仓库重复、超出上限的
 * 一律丢弃。这样即使 localStorage 被手改过，UI 拿到的列表也一定是合法且去重的。
 */
function readCustomRepos(storage: StorageLike | null): RepoConfig[] {
    if (!storage) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(storage.getItem(CUSTOM_REPOS_STORAGE_KEY) ?? "[]");
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];

    const seen = new Set(BUILTIN_REPOS.map((repo) => parseRepoUrl(repo.url).key));
    const result: RepoConfig[] = [];
    for (const item of parsed.slice(0, MAX_CUSTOM_REPOS)) {
        if (!item || typeof item !== "object") continue;
        const name = String((item as Partial<RepoConfig>).name ?? "").trim();
        const url = String((item as Partial<RepoConfig>).url ?? "").trim();
        try {
            const ref = parseRepoUrl(url);
            if (seen.has(ref.key)) continue;
            seen.add(ref.key);
            result.push({
                id: `custom:${ref.key}`,
                name: name || ref.repo,
                url: ref.htmlUrl,
            });
        } catch {
            // 损坏记录（手改坏了地址）直接忽略，不阻断整张列表
        }
    }
    return result;
}

/** 浏览器 localStorage 可能不存在或访问即抛（隐私模式），统一收敛成 null */
function browserStorage(): StorageLike | null {
    try {
        return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
    } catch {
        return null;
    }
}

export interface GithubSettingsApi {
    /** reactive：Token 保存/清除后 UI 立即刷新，无需重新读 localStorage */
    readonly state: GithubSettingsState;
    allRepos(): RepoConfig[];
    saveGithubToken(raw: string): { ok: boolean; error?: string };
    clearGithubToken(): void;
    addCustomRepo(input: { name: string; url: string }): RepoConfig;
    updateCustomRepo(id: string, input: { name: string; url: string }): RepoConfig;
    removeCustomRepo(id: string): void;
}

export function createGithubSettings(storage: StorageLike | null): GithubSettingsApi {
    const state = reactive<GithubSettingsState>({
        token: readToken(storage),
        customRepos: readCustomRepos(storage),
    });

    const allRepos = (): RepoConfig[] => [...BUILTIN_REPOS, ...state.customRepos];

    /** 返回是否成功；失败时由调用方回滚内存 */
    const persistRepos = (): boolean => {
        if (!storage) return false;
        try {
            storage.setItem(CUSTOM_REPOS_STORAGE_KEY, JSON.stringify(state.customRepos));
            return true;
        } catch {
            return false;
        }
    };

    const saveGithubToken = (raw: string): { ok: boolean; error?: string } => {
        const token = raw.trim();
        if (!token) return { ok: false, error: "EMPTY_TOKEN" };
        if (!storage) return { ok: false, error: "STORAGE_WRITE_FAILED" };
        try {
            storage.setItem(TOKEN_STORAGE_KEY, token);
            state.token = token;
            return { ok: true };
        } catch {
            // 写失败不改内存值，避免"界面显示已保存、刷新就没了"
            return { ok: false, error: "STORAGE_WRITE_FAILED" };
        }
    };

    const clearGithubToken = (): void => {
        try {
            storage?.removeItem(TOKEN_STORAGE_KEY);
        } catch {
            // 隐私模式下删不掉也要清掉内存值，至少本次会话不再发送旧 Token
        }
        state.token = "";
    };

    const addCustomRepo = (input: { name: string; url: string }): RepoConfig => {
        const ref = parseRepoUrl(input.url);
        if (allRepos().some((repo) => parseRepoUrl(repo.url).key === ref.key)) {
            throw new ResourceError("INVALID_REPO_URL", "DUPLICATE");
        }
        if (state.customRepos.length >= MAX_CUSTOM_REPOS) {
            throw new ResourceError("INVALID_REPO_URL", "TOO_MANY_REPOS");
        }

        const repo: RepoConfig = {
            id: `custom:${ref.key}`,
            name: input.name.trim() || ref.repo,
            url: ref.htmlUrl,
        };
        const prev = [...state.customRepos];
        state.customRepos.push(repo);
        if (!persistRepos()) {
            state.customRepos = prev;
            throw new ResourceError("CACHE_WRITE_FAILED", "REPOS");
        }
        return repo;
    };

    const updateCustomRepo = (
        id: string,
        input: { name: string; url: string }
    ): RepoConfig => {
        const index = state.customRepos.findIndex((repo) => repo.id === id);
        if (index < 0) throw new ResourceError("INVALID_REPO_URL", "NOT_FOUND");

        const ref = parseRepoUrl(input.url);
        // 重复检查排除自身：改名字时地址没变，不能判自己重复
        const conflict = allRepos().some(
            (repo) => repo.id !== id && parseRepoUrl(repo.url).key === ref.key
        );
        if (conflict) throw new ResourceError("INVALID_REPO_URL", "DUPLICATE");

        // 改地址会改 key，id 随之变化；UI 拿返回值刷新表单即可
        const repo: RepoConfig = {
            id: `custom:${ref.key}`,
            name: input.name.trim() || ref.repo,
            url: ref.htmlUrl,
        };
        const prev = [...state.customRepos];
        state.customRepos.splice(index, 1, repo);
        if (!persistRepos()) {
            state.customRepos = prev;
            throw new ResourceError("CACHE_WRITE_FAILED", "REPOS");
        }
        return repo;
    };

    const removeCustomRepo = (id: string): void => {
        const index = state.customRepos.findIndex((repo) => repo.id === id);
        if (index < 0) return; // 不存在即 no-op，避免重复点击报错

        const prev = [...state.customRepos];
        state.customRepos.splice(index, 1);
        if (!persistRepos()) {
            state.customRepos = prev;
            throw new ResourceError("CACHE_WRITE_FAILED", "REPOS");
        }
    };

    return {
        state,
        allRepos,
        saveGithubToken,
        clearGithubToken,
        addCustomRepo,
        updateCustomRepo,
        removeCustomRepo,
    };
}

// 生产环境单例：模块加载时读一次 localStorage，之后由 API 维护
const defaultSettings = createGithubSettings(browserStorage());

export const githubSettings = defaultSettings.state;
export const allRepos = defaultSettings.allRepos;
export const saveGithubToken = defaultSettings.saveGithubToken;
export const clearGithubToken = defaultSettings.clearGithubToken;
export const addCustomRepo = defaultSettings.addCustomRepo;
export const updateCustomRepo = defaultSettings.updateCustomRepo;
export const removeCustomRepo = defaultSettings.removeCustomRepo;
