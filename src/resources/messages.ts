/**
 * 码 → i18n 键的映射表。
 *
 * 资源管理器里的所有状态、错误、提示都以「码」在模块间传递，UI 只负责把码翻成
 * 文案：`t(errorTextKey(code))`。因此本文件是 P4/P5 的 SFC `<i18n>` 条目的
 * 唯一清单来源——新增一个错误码或禁用原因，必须同时在这里补键、在组件里补
 * 中英文案，否则界面会把原始码直接显示给用户。
 *
 * 键名本身是中文句子（与仓库现有 SFC `<i18n>` 的写法一致），英文译文放在
 * 各组件 `<i18n>` 块里，不进 `src/locales/*.json`（那是游戏数据生成物）。
 */
import type { ResourceErrorCode } from "./errors";
import type { LoadingCode, SaveDisabledReason, StatusWarningCode } from "./types";

export const ERROR_TEXT_KEYS: Record<ResourceErrorCode, string> = {
    INVALID_REPO_URL: "仓库地址无效，仅支持 GitHub 仓库",
    INVALID_FILE: "仅支持 .txt 文件",
    NETWORK: "网络请求失败",
    UNAUTHORIZED: "Token 无效或已过期",
    FORBIDDEN: "没有访问权限",
    NOT_FOUND: "仓库或文件不存在",
    RATE_LIMITED: "GitHub API 额度已用尽",
    TREE_TRUNCATED: "仓库过大，目录结构不完整",
    EMPTY_CONTENT: "文件内容为空",
    FILE_TOO_LARGE: "文件过大，已停止读取",
    DECODE_FAILED: "文件内容无法解码",
    PARSE_FAILED: "蓝图解析失败",
    CACHE_UNAVAILABLE: "本地缓存不可用",
    CACHE_WRITE_FAILED: "缓存写入失败，本次仍可打开",
    UNSUPPORTED_BROWSER: "当前浏览器不支持文件夹访问",
    PERMISSION_DENIED: "未获得文件夹权限",
    NO_WRITABLE_HANDLE: "当前文件不在已授权目录中，无法直接保存",
    HANDLE_EXPIRED: "文件夹句柄已失效，请重新选择文件夹",
    WRITE_FAILED: "写入文件失败",
    INVALID_RESPONSE: "GitHub 返回了无法识别的数据",
    NAME_CONFLICT: "同名文件或文件夹已存在",
    INVALID_NAME: "名称不能为空，且不能包含 / \\ .. 等字符",
    DRAFT_WRITE_FAILED: "草稿保存失败，内容保留在当前页面",
};

export const SAVE_DISABLED_TEXT_KEYS: Record<SaveDisabledReason, string> = {
    NO_BLUEPRINT: "当前没有可保存的蓝图文本",
    NO_FOLDER: "未打开文件夹，无法保存",
    REMOTE_NO_PATH: "远程文件没有可覆盖的原路径",
    NO_WRITABLE_HANDLE: "文件没有可写的目录路径",
    WRITE_DENIED: "当前为只读模式，如需保存请重新选择文件夹",
};

/** 目录卡片上的权限提示码；与错误码分开，避免把「只读」当成错误显示 */
export const FOLDER_HINT_CODES = [
    "FOLDER_PERMISSION_DENIED",
    "READ_ONLY_WRITE_DENIED",
] as const;
export type FolderHintCode = (typeof FOLDER_HINT_CODES)[number];

export const FOLDER_HINT_TEXT_KEYS: Record<FolderHintCode, string> = {
    FOLDER_PERMISSION_DENIED: "权限已被拒绝，请重新选择文件夹",
    READ_ONLY_WRITE_DENIED: "当前为只读模式，如需保存请重新选择文件夹",
};

/** 写成功/缓存变化的短暂提示（4 秒自动清除） */
export const NOTICE_CODES = [
    "SAVED",
    "SAVED_AS",
    "DOWNLOADED",
    "CACHE_DELETED",
    "TOKEN_SAVED",
    "TOKEN_CLEARED",
    "TOKEN_SAVE_FAILED",
    "TOKEN_EMPTY",
    "ALL_SAVED",
    "SAVE_ALL_PARTIAL",
    "DRAFTS_DISCARDED",
    "FILE_RENAMED",
    "FILE_COPIED",
    "FILE_DELETED",
    "FOLDER_CREATED",
    "PATH_COPIED",
] as const;
export type NoticeCode = (typeof NOTICE_CODES)[number];

export const NOTICE_TEXT_KEYS: Record<NoticeCode, string> = {
    SAVED: "已保存",
    SAVED_AS: "已另存为",
    DOWNLOADED: "已下载",
    CACHE_DELETED: "缓存已删除",
    TOKEN_SAVED: "Token 已保存",
    TOKEN_CLEARED: "Token 已清除",
    TOKEN_SAVE_FAILED: "Token 保存失败",
    TOKEN_EMPTY: "请输入 Token",
    ALL_SAVED: "已保存全部草稿",
    SAVE_ALL_PARTIAL: "部分草稿未能保存",
    DRAFTS_DISCARDED: "已放弃全部未保存修改",
    FILE_RENAMED: "已重命名",
    FILE_COPIED: "已复制",
    FILE_DELETED: "文件已删除",
    FOLDER_CREATED: "已新增文件夹",
    PATH_COPIED: "路径已复制",
};

/** 不影响主流程、只降低信心的提示（缓存写失败、树被截断、缓存被删） */
export const STATUS_WARNING_TEXT_KEYS: Record<StatusWarningCode, string> = {
    CACHE_WRITE_FAILED: "缓存写入失败，本次仍可打开",
    TREE_TRUNCATED: "仓库过大，目录结构不完整",
    CACHE_DELETED: "缓存已删除",
};

/** 读取中的临时文案（不是错误，避免状态栏一闪而过的空白） */
export const LOADING_TEXT_KEYS: Record<LoadingCode, string> = {
    REPO: "读取仓库…",
    FILE: "读取中…",
};

export function errorTextKey(code: ResourceErrorCode): string {
    return ERROR_TEXT_KEYS[code];
}

export function saveDisabledTextKey(reason: SaveDisabledReason): string {
    return SAVE_DISABLED_TEXT_KEYS[reason];
}

export function folderHintTextKey(code: FolderHintCode): string {
    return FOLDER_HINT_TEXT_KEYS[code];
}

export function noticeTextKey(code: NoticeCode): string {
    return NOTICE_TEXT_KEYS[code];
}

export function statusWarningTextKey(code: StatusWarningCode): string {
    return STATUS_WARNING_TEXT_KEYS[code];
}

export function loadingTextKey(code: LoadingCode): string {
    return LOADING_TEXT_KEYS[code];
}
