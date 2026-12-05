/**
 * 本地写入：下载、覆盖写回、在当前目录创建新文件（另存为）。
 *
 * 写能力只有一件事：把当前蓝图文本落成 `.txt`（方案 §3.6）。不做删除、重命名、
 * 新建空文件、批量写入；不写非 `.txt`；不弹原生存档对话框。
 *
 * 所有写路径都复核一次 `ensureFolderPermission(handle, "readwrite")`：
 * 用户手势内已经申请过的话这里直接返回，但浏览器随时可能收回权限，
 * 写前再查一次才能给出准确的 `PERMISSION_DENIED` 而不是一个含糊的写入失败。
 */
import { ResourceError, isResourceError } from "./errors";
import {
    ensureFolderPermission,
    resolveFileHandle,
    resolveParentDirectory,
} from "./localFolder";
import { isTxtFileName } from "./repoUrl";
import { DEFAULT_SAVE_FILE_NAME, MAX_LOCAL_FILE_BYTES } from "./types";

/** 文件名里不能出现的字符：路径分隔符 + Windows 保留字符 + 控制字符 */
// eslint-disable-next-line no-control-regex -- 有意匹配 \u0000-\u001f，否则下载名会被浏览器截断
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
const MAX_FILENAME_LENGTH = 120;
const MAX_DUPLICATE_INDEX = 1000;

/**
 * 文件名净化：去掉路径分隔符与 `..`、强制 `.txt`、限制长度。
 * 只用于「下载」的文件名与「另存为」的新文件名，不改变已有的相对路径。
 */
export function sanitizeFileName(raw: string): string {
    const base = raw
        .trim()
        .replace(ILLEGAL_FILENAME_CHARS, "_")
        .replace(/^\.+/, "")
        .slice(0, MAX_FILENAME_LENGTH);
    const name = base || DEFAULT_SAVE_FILE_NAME;
    return isTxtFileName(name) ? name : `${name}.txt`;
}

/** 下载所需的浏览器能力；测试注入假实现，避免依赖 document/URL */
export interface DownloadEnv {
    createObjectURL(blob: Blob): string;
    revokeObjectURL(url: string): void;
    createAnchor(): HTMLAnchorElement;
    /** 延后释放 object URL 的调度器 */
    schedule(callback: () => void): void;
}

function browserDownloadEnv(): DownloadEnv | null {
    if (typeof document === "undefined") return null;
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
        return null;
    }
    return {
        createObjectURL: (blob) => URL.createObjectURL(blob),
        revokeObjectURL: (url) => URL.revokeObjectURL(url),
        createAnchor: () => document.createElement("a"),
        schedule: (callback) => globalThis.setTimeout(callback, 0),
    };
}

/**
 * 触发浏览器下载。文件名走净化，避免 `../` 或保留字符。
 * 释放 object URL 放到下一轮事件循环，否则 Chromium 会取消下载。
 */
export function downloadText(text: string, fileName: string, env?: DownloadEnv): void {
    const resolved = env ?? browserDownloadEnv();
    if (!resolved) {
        throw new ResourceError("WRITE_FAILED", "NO_DOWNLOAD_ENV");
    }

    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = resolved.createObjectURL(blob);
    try {
        const anchor = resolved.createAnchor();
        anchor.href = url;
        anchor.download = sanitizeFileName(fileName);
        anchor.rel = "noopener";
        anchor.click();
    } finally {
        resolved.schedule(() => resolved.revokeObjectURL(url));
    }
}

function encodeForWrite(path: string, text: string): Uint8Array {
    if (!isTxtFileName(path)) throw new ResourceError("INVALID_FILE", path);
    const encoded = new TextEncoder().encode(text);
    if (encoded.byteLength > MAX_LOCAL_FILE_BYTES) {
        throw new ResourceError("FILE_TOO_LARGE", String(encoded.byteLength));
    }
    return encoded;
}

async function writeBlob(
    handle: FileSystemFileHandle,
    path: string,
    encoded: Uint8Array
): Promise<{ path: string; size: number }> {
    const blob = new Blob([encoded], { type: "text/plain;charset=utf-8" });
    try {
        // 覆盖语义：不带 keepExistingData，整份替换，避免残留旧内容尾巴
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { path, size: blob.size };
    } catch (e) {
        if (isResourceError(e)) throw e;
        throw new ResourceError("WRITE_FAILED", String(e));
    }
}

/** 覆盖写回已存在的相对路径（「保存」对本地目录文件） */
export async function saveTextToFolder(
    dir: FileSystemDirectoryHandle,
    path: string,
    text: string
): Promise<{ path: string; size: number }> {
    const encoded = encodeForWrite(path, text);
    await ensureFolderPermission(dir, "readwrite");
    const handle = await resolveFileHandle(dir, path);
    return writeBlob(handle, path, encoded);
}

/**
 * 在目标目录内找一个不冲突的 `.txt` 路径：`name.txt` → `name (2).txt` → `name (3).txt`。
 * 只探测同名文件，不探测目录：目录同名时创建文件会失败，交由调用方报 `WRITE_FAILED`。
 */
export async function ensureUniqueFilePath(
    dir: FileSystemDirectoryHandle,
    preferredPath: string
): Promise<string> {
    const parts = preferredPath.split("/").filter(Boolean);
    const rawName = parts.pop() ?? DEFAULT_SAVE_FILE_NAME;
    const name = sanitizeFileName(rawName);
    const base = name.replace(/\.txt$/i, "");
    const parentPath = parts.join("/");

    // 父目录不存在 → 不可写；用 resolveParentDirectory 复用同一套路径安全校验
    let cursor = dir;
    if (parts.length > 0) {
        cursor = (await resolveParentDirectory(dir, `${parentPath}/probe`)).dir;
    }

    for (let i = 1; i < MAX_DUPLICATE_INDEX; i++) {
        const candidate = i === 1 ? `${base}.txt` : `${base} (${i}).txt`;
        try {
            await cursor.getFileHandle(candidate);
        } catch (e) {
            if ((e as Error)?.name === "NotFoundError") {
                return parentPath ? `${parentPath}/${candidate}` : candidate;
            }
            throw new ResourceError("NO_WRITABLE_HANDLE", preferredPath);
        }
    }
    throw new ResourceError("WRITE_FAILED", "DUPLICATE_TOO_MANY");
}

/**
 * 在当前目录创建新文件（「另存为」）：不覆盖已有文件、不弹原生对话框。
 * 本地文件进入原所在目录生成副本，远程/用户输入进入目录根。
 */
export async function saveTextAs(
    dir: FileSystemDirectoryHandle,
    preferredPath: string,
    text: string
): Promise<{ path: string; size: number }> {
    await ensureFolderPermission(dir, "readwrite");

    // 先解析出唯一新路径（已净化、必定 .txt），再编码，避免对用户给的名字做两次规范化
    const path = await ensureUniqueFilePath(dir, preferredPath);
    const encoded = encodeForWrite(path, text);
    const parent = await resolveParentDirectory(dir, path);
    try {
        const handle = await parent.dir.getFileHandle(parent.fileName, { create: true });
        return await writeBlob(handle, path, encoded);
    } catch (e) {
        if (isResourceError(e)) throw e;
        throw new ResourceError("WRITE_FAILED", String(e));
    }
}
