/**
 * 资源管理器（本地文件夹 / GitHub 仓库）的共享类型、阈值与存储键。
 *
 * 本文件是 P0 冻结的契约：后续 `githubClient` / `blueprintCache` / `localFolder` /
 * `localSave` 等模块只从这里 import 类型和常量，不再各自声明阈值或字符串键。
 * 改这里等于改跨模块契约，必须同步 `tests/unit/resources/contracts.spec.ts`
 * 与 `docs/资源管理器实施方案P0契约.md`。
 */
import type { BlueprintData } from "@/blueprint/parser";
import type { ResourceError } from "./errors";

// ---------- 阈值 ----------

/** GitHub Blob 与本地文件共用的读取上限；超过直接失败，不浪费请求额度也不写出打不开的文件 */
export const MAX_BLOB_BYTES = 10 * 1024 * 1024;
export const MAX_LOCAL_FILE_BYTES = MAX_BLOB_BYTES;
/** 自定义仓库条数上限，避免 localStorage 与 UI 列表无限增长 */
export const MAX_CUSTOM_REPOS = 30;
/** 额度刷新节流：5 秒内的多次触发合并为一次，手动刷新用 force 绕过 */
export const RATE_LIMIT_THROTTLE_MS = 5000;
export const DEFAULT_SAVE_FILE_NAME = "blueprint.txt";
/** 复制 .txt 时插在原名与 .txt 之间的后缀（V2.4 D7） */
export const COPY_SUFFIX = "_Code";
/** 默认展开层数：超过的文件夹保持收起并提示截断（V2.4 D8） */
export const DEFAULT_EXPAND_DEPTH = 3;
/** 草稿写入节流：连续编辑时只在停顿后写一次 IndexedDB（方案 §5.9） */
export const DRAFT_WRITE_THROTTLE_MS = 500;

// ---------- 存储键与 DB 结构 ----------

// localStorage 只放小配置；目录句柄不能走 localStorage（JSON.stringify 会把它变成 {}）。
export const TOKEN_STORAGE_KEY = "dsp-blueprint-editor:github-token";
export const CUSTOM_REPOS_STORAGE_KEY = "dsp-blueprint-editor:github-repos";
/** 被用户删除/编辑过的内置仓库 id 列表；内置数据本身只读，靠这里过滤 */
export const REMOVED_BUILTIN_STORAGE_KEY = "dsp-blueprint-editor:github-removed-builtin";
/** 仓库连接状态只在当前会话有效，关闭页面即失效；值为 { [repoKey]: true } */
export const REPO_CONNECTIONS_SESSION_KEY = "dsp-blueprint-editor:repo-connections";
/** 仓库目录缓存同样只在会话内保留；刷新页面后目录仍在则保持已连接（方案 §5.12） */
export const REPO_TREES_SESSION_KEY = "dsp-blueprint-editor:repo-trees";

export const CACHE_DB_NAME = "dsp-blueprint-editor-resources";
/**
 * v2 在 v1 的 files 之外新增 dirHandles；v3 再新增 drafts。
 * 每次升级只建 store，不动旧记录（方案 B10 / U5）。
 */
export const CACHE_DB_VERSION = 3;
export const CACHE_FILES_STORE = "files";
export const DIR_HANDLE_STORE = "dirHandles";
/** dirHandles 固定主键：表示「只保留最近 1 个目录」 */
export const DIR_HANDLE_ID = "last-folder";
/** 未保存草稿，key 与最近文件记录 id 相同；保存或放弃后删除 */
export const DRAFT_STORE = "drafts";

// ---------- 仓库配置 ----------

export interface RepoConfig {
    id: string;
    name: string;
    url: string;
    builtin?: boolean;
    /** 预留：初始 UI 不暴露，后续支持指定分支/子目录 */
    branch?: string;
    path?: string;
}

export interface RepoRef {
    owner: string;
    repo: string;
    /** owner/repo 小写，用于去重与缓存 key */
    key: string;
    /** https://github.com/owner/repo */
    htmlUrl: string;
}

// ---------- GitHub API 字段（来自 REST 文档，P1 客户端不得自行改名） ----------

export interface GithubTreeEntry {
    path: string;
    mode: string;
    type: "blob" | "tree" | "commit";
    sha: string;
    size?: number;
    url?: string;
}

/** GET /repos/{owner}/{repo} 的字段子集 */
export interface GithubRepoResponse {
    default_branch: string;
    full_name: string;
    html_url: string;
    private: boolean;
}

/** GET /repos/{owner}/{repo}/git/trees/{tree_sha}?recursive=1 */
export interface GithubTreeResponse {
    tree: GithubTreeEntry[];
    truncated: boolean;
}

/** GET /repos/{owner}/{repo}/git/blobs/{file_sha}；content 为 Base64，可能带换行 */
export interface GithubBlobResponse {
    content: string;
    encoding: string;
    size: number;
    sha: string;
}

/** GET /rate_limit；core 缺失或字段异常都视为无效响应 */
export interface GithubRateLimitResponse {
    resources?: {
        core?: { limit: number; remaining: number; reset: number };
    };
}

export interface RepoInfo {
    defaultBranch: string;
    fullName: string;
    htmlUrl: string;
    private: boolean;
}

export interface RepoTree {
    branch: string;
    entries: GithubTreeEntry[];
    truncated: boolean;
}

export interface RateLimitInfo {
    limit: number;
    remaining: number;
    /** Unix 秒；展示前需转本地时间 */
    reset: number;
    updatedAt: number;
}

// ---------- 缓存记录 ----------

export type BlueprintSourceType = "github" | "local";

export interface CachedBlueprintFile {
    id: string;
    name: string;
    /** 仓库内路径 / 本地目录内相对路径；本地写入时直接用它定位文件句柄 */
    path: string;
    text: string;
    sourceType: BlueprintSourceType;
    size: number;
    cachedAt: number;
    openedAt: number;
    repoKey?: string;
    repoName?: string;
    repoUrl?: string;
    branch?: string;
    sha?: string;
    /** 本地目录身份：选择/恢复时生成并随句柄持久化，用于判断「保存」目标 */
    folderId?: string;
    /** 仅用于 UI 展示；同名目录可能指向不同路径，禁止用它做目录判断 */
    dirName?: string;
}

// ---------- 目录树 ----------

export interface ResourceTreeNode {
    key: string;
    name: string;
    path: string;
    kind: "dir" | "file";
    openable: boolean;
    sha?: string;
    size?: number;
    children?: ResourceTreeNode[];
    /** 本地子目录懒加载；远程树由 buildRepoTree 预置 children，没有该字段 */
    loadChildren?: () => Promise<ResourceTreeNode[]>;
    loaded?: boolean;
}

/** drafts 记录：编辑后尚未写回磁盘的蓝图文本；不包含 Token 或 API 响应 */
export interface DraftRecord {
    id: string;
    text: string;
    updatedAt: number;
}

// ---------- 本地目录状态 ----------

/** 与 File System Access 的 PermissionState 同构；read 为 denied 时 write 必为 denied */
export const FOLDER_PERMISSIONS = ["granted", "denied", "prompt"] as const;
export type FolderPermission = PermissionState;

export interface LocalFolderState {
    /** 稳定目录标识；与句柄一起持久化，不能用 name 代替 */
    folderId: string;
    handle: FileSystemDirectoryHandle;
    /** 仅用于 UI 展示 */
    name: string;
    readPermission: FolderPermission;
    writePermission: FolderPermission;
    /** 是否来自 IndexedDB 恢复（决定是否显示「重新授权」） */
    restored: boolean;
}

/** dirHandles store 的记录结构；固定 id 表示只保留最近 1 个 */
export interface StoredFolderHandle {
    id: string;
    folderId: string;
    handle: FileSystemDirectoryHandle;
}

// ---------- 保存按钮矩阵 ----------

export const SAVE_ACTIONS = ["download", "save", "saveAs"] as const;
export type SaveAction = (typeof SAVE_ACTIONS)[number];

export const SAVE_DISABLED_REASONS = [
    "NO_BLUEPRINT",
    "NO_FOLDER",
    "REMOTE_NO_PATH",
    "NO_WRITABLE_HANDLE",
    "WRITE_DENIED",
] as const;
export type SaveDisabledReason = (typeof SAVE_DISABLED_REASONS)[number];

export interface SaveActionState {
    action: SaveAction;
    enabled: boolean;
    requiresWritePermission: boolean;
    disabledReason?: SaveDisabledReason;
}

// ---------- 状态 ----------

/** 读取中的状态码：文案由 messages.ts 映射，组件只保存码 */
export const LOADING_CODES = ["REPO", "FILE"] as const;
export type LoadingCode = (typeof LOADING_CODES)[number];

/** 不阻断主流程、只降低信心的提示码（缓存写失败、树被截断、缓存被删） */
export const STATUS_WARNING_CODES = [
    "CACHE_WRITE_FAILED",
    "TREE_TRUNCATED",
    "CACHE_DELETED",
] as const;
export type StatusWarningCode = (typeof STATUS_WARNING_CODES)[number];

/**
 * 仅表达 UI 状态；文本与当前记录分别由 textValue / currentFile 维护，
 * 切到 error 时不丢原文（解析失败仍要保留文本框内容与旧预览）。
 */
export type ResourceStatus =
    | { kind: "idle" }
    | { kind: "loading"; message: LoadingCode }
    | { kind: "ready"; fileName: string; warning?: StatusWarningCode }
    | { kind: "error"; error: ResourceError };

// ---------- 组件契约 ----------

/**
 * ResourceExplorer 打开成功后 emit 的载荷。
 * `text` 必须是归一化文本（去 BOM 并 trim）：App.vue 的 parseBp 用末尾 33 字符做
 * MD5 变化判断，带尾随空白的原文会让判断永远为「已替换」。
 */
export interface OpenBlueprintPayload {
    text: string;
    parsed: BlueprintData;
    file: CachedBlueprintFile;
}
