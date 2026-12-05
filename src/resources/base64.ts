/**
 * Base64 → 字节 → UTF-8 文本。
 *
 * GitHub Blobs API 返回的 `content` 是 Base64，且可能按 60/76 字符折行，
 * 所以解码前必须去掉全部空白，否则 `atob` 会抛 InvalidCharacterError。
 * 文本一律按 UTF-8 解码（蓝图里可能有中文缩略图文字/属性名）。
 *
 * 两点已由运行环境保证，不要再加多余校验：
 * - `atob` 是 WHATWG forgiving-base64：缺 padding 会自动补齐，只有非法字符才抛错；
 * - `TextDecoder` 默认 `ignoreBOM = false`，会吃掉 UTF-8 BOM，上层再 replace 只是兜底。
 */
import { ResourceError } from "./errors";

export function base64ToBytes(base64: string): Uint8Array {
    if (typeof atob !== "function") {
        // 计划外的运行环境（例如无 atob 的旧 Node）：给出明确错误而不是 ReferenceError
        throw new ResourceError("DECODE_FAILED", "NO_ATOB");
    }
    const clean = base64.replace(/\s+/g, "");
    let binary: string;
    try {
        binary = atob(clean);
    } catch (e) {
        throw new ResourceError("DECODE_FAILED", String(e));
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

/**
 * 蓝图文本是 UTF-8；用非 fatal 的 TextDecoder，遇到非法字节序列退化成替换字符
 * 而不是抛错——解析层随后会给出「不是合法蓝图」的明确错误，用户还能看到原文。
 */
export function bytesToUtf8(bytes: Uint8Array): string {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

export function decodeUtf8(base64: string): string {
    return bytesToUtf8(base64ToBytes(base64));
}
