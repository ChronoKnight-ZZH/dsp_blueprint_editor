/**
 * GitHub Token、仓库列表与仓库连接状态的本地持久化。
 *
 * 存储边界（方案 §3.2 / §3.3 / §5.12）：
 * - Token、自定义仓库、被删除的内置仓库放 `localStorage`（体积小、同步读写），目录句柄不放这里；
 * - 仓库连接状态只放 `sessionStorage`，关闭页面即失效；
 * - Token 只用于请求头，绝不进 URL、日志、缓存记录；
 * - 内置仓库（TTenYX）数据本身只读：删除/编辑只记录 id，由 `allRepos()` 过滤或替换；
 * - 写顺序固定「计算新快照 → 持久化 → 成功后才更新内存」，持久化失败时内存保持旧值，
 *   并尽力把存储写回旧值，避免刷新后内存与 localStorage 不一致。
 *
 * 存储通过参数注入而不是直接抓全局：Jest 是 node 环境没有该全局，
 * 且隐私模式下访问 `localStorage` 本身就可能抛 SecurityError。
 */
import { reactive } from "vue";
import { ResourceError } from "./errors";
import { parseRepoUrl } from "./repoUrl";
import {
    CUSTOM_REPOS_STORAGE_KEY,
    MAX_CUSTOM_REPOS,
    REMOVED_BUILTIN_STORAGE_KEY,
    REPO_CONNECTIONS_SESSION_KEY,
    REPO_TREES_SESSION_KEY,
    TOKEN_STORAGE_KEY,
} from "./types";
import type { RepoConfig, ResourceTreeNode } from "./types";

/** 只用到这三个方法，便于测试注入内存实现 */
export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface GithubSettingsState {
    token: string;
    customRepos: RepoConfig[];
    /** 被用户删除或编辑过的内置仓库 id */
    removedBuiltinIds: string[];
}

/** 预置仓库数据只读：`id` 用 `builtin:` 前缀，UI 据此隐藏编辑/删除入口 */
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

/** 只保留认识的内置 id，去重；手改坏的记录直接忽略 */
function readRemovedBuiltinIds(storage: StorageLike | null): string[] {
    if (!storage) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(storage.getItem(REMOVED_BUILTIN_STORAGE_KEY) ?? "[]");
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    const known = new Set(BUILTIN_REPOS.map((repo) => repo.id));
    return [...new Set(parsed)].filter(
        (id): id is string => typeof id === "string" && known.has(id)
    );
}

/**
 * 读取时逐条清洗：非对象、非法 URL、与当前可见仓库重复、超出上限的一律丢弃。
 * 「当前可见」指未被删除的内置仓库：删掉内置后允许用同一地址建自定义仓库。
 */
function readCustomRepos(storage: StorageLike | null, removedIds: string[]): RepoConfig[] {
    if (!storage) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(storage.getItem(CUSTOM_REPOS_STORAGE_KEY) ?? "[]");
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];

    const seen = new Set(
        BUILTIN_REPOS.filter((repo) => !removedIds.includes(repo.id)).map(
            (repo) => parseRepoUrl(repo.url).key
        )
    );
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

/** 浏览器存储可能不存在或访问即抛（隐私模式），统一收敛成 null */
function browserStorage(name: "localStorage" | "sessionStorage"): StorageLike | null {
    try {
        const storage = (globalThis as Record<string, unknown>)[name];
        return storage ? (storage as StorageLike) : null;
    } catch {
        return null;
    }
}

interface RepoSnapshot {
    customRepos: RepoConfig[];
    removedBuiltinIds: string[];
}

export interface GithubSettingsApi {
    /** reactive：Token 保存/清除、仓库增删后 UI 立即刷新，无需重新读存储 */
    readonly state: GithubSettingsState;
    allRepos(): RepoConfig[];
    saveGithubToken(raw: string): { ok: boolean; error?: string };
    clearGithubToken(): void;
    addCustomRepo(input: { name: string; url: string }): RepoConfig;
    updateCustomRepo(id: string, input: { name: string; url: string }): RepoConfig;
    removeCustomRepo(id: string): void;
    /** 内置仓库：记为已删除；自定义仓库：等同 removeCustomRepo */
    removeRepo(id: string): void;
    /** 内置仓库：保存为自定义仓库并隐藏原内置项；自定义仓库：等同 updateCustomRepo */
    updateRepo(id: string, input: { name: string; url: string }): RepoConfig;
    /** 清除内置仓库的删除记录，返回该内置仓库（即「填入示例」的数据来源） */
    restoreBuiltinRepo(id?: string): RepoConfig;
}

export function createGithubSettings(storage: StorageLike | null): GithubSettingsApi {
    const removedBuiltinIds = readRemovedBuiltinIds(storage);
    const state = reactive<GithubSettingsState>({
        token: readToken(storage),
        customRepos: readCustomRepos(storage, removedBuiltinIds),
        removedBuiltinIds,
    });

    const isBuiltin = (id: string): boolean => BUILTIN_REPOS.some((repo) => repo.id === id);
    const visibleBuiltins = (): RepoConfig[] =>
        BUILTIN_REPOS.filter((repo) => !state.removedBuiltinIds.includes(repo.id));
    const allRepos = (): RepoConfig[] => [...visibleBuiltins(), ...state.customRepos];
    const keyOf = (repo: RepoConfig): string => parseRepoUrl(repo.url).key;

    const snapshot = (): RepoSnapshot => ({
        customRepos: [...state.customRepos],
        removedBuiltinIds: [...state.removedBuiltinIds],
    });

    const persist = (value: RepoSnapshot): boolean => {
        if (!storage) return false;
        try {
            storage.setItem(CUSTOM_REPOS_STORAGE_KEY, JSON.stringify(value.customRepos));
            storage.setItem(REMOVED_BUILTIN_STORAGE_KEY, JSON.stringify(value.removedBuiltinIds));
            return true;
        } catch {
            return false;
        }
    };

    /** 持久化成功才更新内存；失败时尽力把存储写回旧值，避免只写了一半 */
    const commit = (next: RepoSnapshot): void => {
        if (!persist(next)) {
            persist(snapshot());
            throw new ResourceError("CACHE_WRITE_FAILED", "REPOS");
        }
        state.customRepos = next.customRepos;
        state.removedBuiltinIds = next.removedBuiltinIds;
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

    /** 与任何可见仓库（含内置）地址重复都拒绝 */
    const assertUnique = (key: string, exceptId?: string): void => {
        if (allRepos().some((repo) => repo.id !== exceptId && keyOf(repo) === key)) {
            throw new ResourceError("INVALID_REPO_URL", "DUPLICATE");
        }
    };

    const addCustomRepo = (input: { name: string; url: string }): RepoConfig => {
        const ref = parseRepoUrl(input.url);
        assertUnique(ref.key);
        if (state.customRepos.length >= MAX_CUSTOM_REPOS) {
            throw new ResourceError("INVALID_REPO_URL", "TOO_MANY_REPOS");
        }

        const repo: RepoConfig = {
            id: `custom:${ref.key}`,
            name: input.name.trim() || ref.repo,
            url: ref.htmlUrl,
        };
        commit({
            customRepos: [...state.customRepos, repo],
            removedBuiltinIds: [...state.removedBuiltinIds],
        });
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
        assertUnique(ref.key, id);

        // 改地址会改 key，id 随之变化；UI 拿返回值刷新表单即可
        const repo: RepoConfig = {
            id: `custom:${ref.key}`,
            name: input.name.trim() || ref.repo,
            url: ref.htmlUrl,
        };
        const customRepos = [...state.customRepos];
        customRepos.splice(index, 1, repo);
        commit({ customRepos, removedBuiltinIds: [...state.removedBuiltinIds] });
        return repo;
    };

    const removeCustomRepo = (id: string): void => {
        const index = state.customRepos.findIndex((repo) => repo.id === id);
        if (index < 0) return; // 不存在即 no-op，避免重复点击报错

        const customRepos = [...state.customRepos];
        customRepos.splice(index, 1);
        commit({ customRepos, removedBuiltinIds: [...state.removedBuiltinIds] });
    };

    const removeRepo = (id: string): void => {
        if (isBuiltin(id)) {
            if (state.removedBuiltinIds.includes(id)) return;
            commit({
                customRepos: [...state.customRepos],
                removedBuiltinIds: [...state.removedBuiltinIds, id],
            });
            return;
        }
        removeCustomRepo(id);
    };

    const updateRepo = (id: string, input: { name: string; url: string }): RepoConfig => {
        if (!isBuiltin(id)) return updateCustomRepo(id, input);

        const builtin = visibleBuiltins().find((repo) => repo.id === id);
        if (!builtin) throw new ResourceError("INVALID_REPO_URL", "NOT_FOUND");

        const ref = parseRepoUrl(input.url);
        assertUnique(ref.key, id);
        if (state.customRepos.length >= MAX_CUSTOM_REPOS) {
            throw new ResourceError("INVALID_REPO_URL", "TOO_MANY_REPOS");
        }

        // 内置数据不可改写：编辑结果落为自定义仓库，原内置项记为已删除
        const repo: RepoConfig = {
            id: `custom:${ref.key}`,
            name: input.name.trim() || ref.repo,
            url: ref.htmlUrl,
        };
        commit({
            customRepos: [...state.customRepos, repo],
            removedBuiltinIds: [...state.removedBuiltinIds, id],
        });
        return repo;
    };

    const restoreBuiltinRepo = (id: string = BUILTIN_REPOS[0].id): RepoConfig => {
        const builtin = BUILTIN_REPOS.find((repo) => repo.id === id);
        if (!builtin) throw new ResourceError("INVALID_REPO_URL", "NOT_FOUND");

        // 恢复时同地址的自定义仓库会与内置重复：要求用户先处理，而不是静默留下两条
        const key = keyOf(builtin);
        if (state.customRepos.some((repo) => keyOf(repo) === key)) {
            throw new ResourceError("INVALID_REPO_URL", "DUPLICATE");
        }

        commit({
            customRepos: [...state.customRepos],
            removedBuiltinIds: state.removedBuiltinIds.filter((removed) => removed !== id),
        });
        return builtin;
    };

    return {
        state,
        allRepos,
        saveGithubToken,
        clearGithubToken,
        addCustomRepo,
        updateCustomRepo,
        removeCustomRepo,
        removeRepo,
        updateRepo,
        restoreBuiltinRepo,
    };
}

/**
 * 仓库连接状态（sessionStorage）：`{ [repoKey]: true }`。
 * 内存值是事实来源，存储写失败时仍在本次会话内生效（方案 §4.2）。
 */
export interface RepoConnectionStore {
    readonly connected: Readonly<Record<string, boolean>>;
    isConnected(repoKey: string): boolean;
    setConnected(repoKey: string, connected: boolean): void;
    /** 编辑或删除仓库时清除对应状态 */
    forget(repoKey: string): void;
}

export function createRepoConnectionStore(storage: StorageLike | null): RepoConnectionStore {
    const read = (): Record<string, boolean> => {
        if (!storage) return {};
        try {
            const parsed: unknown = JSON.parse(storage.getItem(REPO_CONNECTIONS_SESSION_KEY) ?? "{}");
            return parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? (parsed as Record<string, boolean>)
                : {};
        } catch {
            return {};
        }
    };

    const connected = reactive<Record<string, boolean>>(read());

    const write = (): void => {
        try {
            storage?.setItem(REPO_CONNECTIONS_SESSION_KEY, JSON.stringify(connected));
        } catch {
            // 存储不可写时只保留内存值，刷新后会丢失，但不阻断当前会话
        }
    };

    return {
        connected,
        isConnected: (repoKey) => connected[repoKey] === true,
        setConnected(repoKey, value) {
            if (value) connected[repoKey] = true;
            else delete connected[repoKey];
            write();
        },
        forget(repoKey) {
            delete connected[repoKey];
            write();
        },
    };
}

/** 仓库目录的会话缓存：同一仓库重复点击不再请求 Repo + Tree（方案 §3.5） */
export interface CachedRepoTree {
    branch: string;
    tree: ResourceTreeNode[];
    truncated: boolean;
}

export interface RepoTreeStore {
    readonly trees: Readonly<Record<string, CachedRepoTree>>;
    get(repoKey: string): CachedRepoTree | undefined;
    set(repoKey: string, value: CachedRepoTree): void;
    forget(repoKey: string): void;
}

function isCachedRepoTree(value: unknown): value is CachedRepoTree {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<CachedRepoTree>;
    return typeof item.branch === "string" && Array.isArray(item.tree) && typeof item.truncated === "boolean";
}

export function createRepoTreeStore(storage: StorageLike | null): RepoTreeStore {
    const read = (): Record<string, CachedRepoTree> => {
        if (!storage) return {};
        try {
            const parsed: unknown = JSON.parse(storage.getItem(REPO_TREES_SESSION_KEY) ?? "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
            const result: Record<string, CachedRepoTree> = {};
            for (const [key, value] of Object.entries(parsed)) {
                if (isCachedRepoTree(value)) result[key] = value;
            }
            return result;
        } catch {
            return {};
        }
    };

    const trees = reactive<Record<string, CachedRepoTree>>(read());

    // 目录可能较大，会话存储配额不足时只保留内存值，刷新后需要重新连接
    const write = (): void => {
        try {
            storage?.setItem(REPO_TREES_SESSION_KEY, JSON.stringify(trees));
        } catch {
            // 配额不足：本次会话内仍可用
        }
    };

    return {
        trees,
        get: (repoKey) => trees[repoKey],
        set(repoKey, value) {
            trees[repoKey] = value;
            write();
        },
        forget(repoKey) {
            delete trees[repoKey];
            write();
        },
    };
}

// 生产环境单例：模块加载时读一次存储，之后由 API 维护
const defaultSettings = createGithubSettings(browserStorage("localStorage"));

export const githubSettings = defaultSettings.state;
export const allRepos = defaultSettings.allRepos;
export const saveGithubToken = defaultSettings.saveGithubToken;
export const clearGithubToken = defaultSettings.clearGithubToken;
export const addCustomRepo = defaultSettings.addCustomRepo;
export const updateCustomRepo = defaultSettings.updateCustomRepo;
export const removeCustomRepo = defaultSettings.removeCustomRepo;
export const removeRepo = defaultSettings.removeRepo;
export const updateRepo = defaultSettings.updateRepo;
export const restoreBuiltinRepo = defaultSettings.restoreBuiltinRepo;

export const repoConnections = createRepoConnectionStore(browserStorage("sessionStorage"));
export const repoTrees = createRepoTreeStore(browserStorage("sessionStorage"));
