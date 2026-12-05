/**
 * 资源管理器的错误类型与错误归一化。
 *
 * 约定：模块层只抛/返回错误码，不拼用户可见文案；文案由 UI 通过
 * `messages.ts` 的码→键映射查 SFC `<i18n>` 条目。这样新增语言不改业务模块，
 * 也让单测能只断言错误码。
 */

/** 运行时枚举，测试用它检查文案表是否覆盖全部错误码 */
export const RESOURCE_ERROR_CODES = [
    "INVALID_REPO_URL",
    "INVALID_FILE",
    "NETWORK",
    "UNAUTHORIZED",
    "FORBIDDEN",
    "NOT_FOUND",
    "RATE_LIMITED",
    "TREE_TRUNCATED",
    "EMPTY_CONTENT",
    "FILE_TOO_LARGE",
    "DECODE_FAILED",
    "PARSE_FAILED",
    "CACHE_UNAVAILABLE",
    "CACHE_WRITE_FAILED",
    "UNSUPPORTED_BROWSER",
    "PERMISSION_DENIED",
    "NO_WRITABLE_HANDLE",
    "HANDLE_EXPIRED",
    "WRITE_FAILED",
    "INVALID_RESPONSE",
    "NAME_CONFLICT",
    "INVALID_NAME",
    "DRAFT_WRITE_FAILED",
] as const;

export type ResourceErrorCode = (typeof RESOURCE_ERROR_CODES)[number];

export class ResourceError extends Error {
    constructor(
        public readonly code: ResourceErrorCode,
        message?: string,
        public readonly status?: number,
        /** 限流重置时间（Unix 秒），仅 RATE_LIMITED 使用 */
        public readonly reset?: number
    ) {
        super(message ?? code);
        this.name = "ResourceError";
    }
}

export function isResourceError(error: unknown): error is ResourceError {
    return error instanceof ResourceError;
}

/** 统一把未知异常收敛为 ResourceError，避免 UI 到处 instanceof */
export function toResourceError(error: unknown): ResourceError {
    return isResourceError(error)
        ? error
        : new ResourceError("NETWORK", String(error));
}
