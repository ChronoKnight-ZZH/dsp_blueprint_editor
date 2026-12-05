/**
 * 本地 `.txt` 的命名、复制、删除（V2.4，方案 §5.11）。
 *
 * 只动磁盘：缓存记录、草稿与当前文件的迁移由调用方（ResourceExplorer）负责，
 * 所以这里失败只意味着磁盘状态没变，不会留下半截缓存。
 * 每个写操作都先复核 readwrite；权限弹窗只能由调用方在点击手势内触发。
 */
import { ResourceError, isResourceError } from "./errors";
import {
    ensureFolderPermission,
    entryTaken,
    readLocalTxt,
    resolveFileHandle,
    resolveParentDirectory,
    validateEntryName,
} from "./localFolder";
import { ensureUniqueFilePath } from "./localSave";
import { isTxtFileName } from "./repoUrl";
import { COPY_SUFFIX, MAX_LOCAL_FILE_BYTES } from "./types";

function stripTxt(name: string): string {
    return name.replace(/\.txt$/i, "");
}

function parentPathOf(path: string): string {
    const slash = path.lastIndexOf("/");
    return slash < 0 ? "" : path.slice(0, slash);
}

function baseNameOf(path: string): string {
    return path.slice(path.lastIndexOf("/") + 1);
}

function joinPath(parentPath: string, name: string): string {
    return parentPath ? `${parentPath}/${name}` : name;
}

/** 用户输入的新名：去空白、去掉已有的 .txt 再统一补回；空名或非法字符直接拒绝 */
export function normalizeTxtName(raw: string): string {
    const base = stripTxt(raw.trim());
    if (!base) throw new ResourceError("INVALID_NAME", raw);
    return `${validateEntryName(base)}.txt`;
}

/** 在父目录新建 `.txt` 并整份写入；调用方需先判重，这里不覆盖已有文件 */
async function writeNewTxt(
    parent: FileSystemDirectoryHandle,
    name: string,
    text: string
): Promise<number> {
    const encoded = new TextEncoder().encode(text);
    if (encoded.byteLength > MAX_LOCAL_FILE_BYTES) {
        throw new ResourceError("FILE_TOO_LARGE", String(encoded.byteLength));
    }
    try {
        const handle = await parent.getFileHandle(name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(new Blob([encoded], { type: "text/plain;charset=utf-8" }));
        await writable.close();
    } catch (e) {
        if (isResourceError(e)) throw e;
        throw new ResourceError("WRITE_FAILED", String(e));
    }
    return encoded.byteLength;
}

/**
 * 重命名：先写出新文件，再删除旧文件。
 * 删旧失败时保留两份并报 WRITE_FAILED，宁可多一份也不丢内容。
 * 大小写不敏感的系统上「只改大小写」会命中自身，先写后删还会误删新文件，因此直接拒绝。
 */
export async function renameLocalTxt(
    dir: FileSystemDirectoryHandle,
    path: string,
    rawName: string
): Promise<{ path: string; size: number }> {
    if (!isTxtFileName(path)) throw new ResourceError("INVALID_FILE", path);
    const nextName = normalizeTxtName(rawName);
    await ensureFolderPermission(dir, "readwrite");

    const parent = await resolveParentDirectory(dir, path);
    const { text, size } = await readLocalTxt(await resolveFileHandle(dir, path));
    const nextPath = joinPath(parentPathOf(path), nextName);
    if (nextName === parent.fileName) return { path, size };
    if (nextName.toLowerCase() === parent.fileName.toLowerCase()) {
        throw new ResourceError("NAME_CONFLICT", nextName);
    }
    if (await entryTaken(parent.dir, nextName)) {
        throw new ResourceError("NAME_CONFLICT", nextName);
    }

    await writeNewTxt(parent.dir, nextName, text);
    try {
        await parent.dir.removeEntry(parent.fileName);
    } catch (e) {
        throw new ResourceError("WRITE_FAILED", String(e));
    }
    return { path: nextPath, size };
}

/**
 * 复制：读取磁盘原文（不含草稿），在原目录创建 `原名_Code.txt`，重名递增。
 * 例如 `蓝图A.txt` → `蓝图A_Code.txt` → `蓝图A_Code (2).txt`。
 */
export async function copyLocalTxt(
    dir: FileSystemDirectoryHandle,
    path: string
): Promise<{ path: string; size: number }> {
    if (!isTxtFileName(path)) throw new ResourceError("INVALID_FILE", path);
    await ensureFolderPermission(dir, "readwrite");

    const { text } = await readLocalTxt(await resolveFileHandle(dir, path));
    const preferred = joinPath(
        parentPathOf(path),
        `${stripTxt(baseNameOf(path))}${COPY_SUFFIX}.txt`
    );
    const unique = await ensureUniqueFilePath(dir, preferred);
    const target = await resolveParentDirectory(dir, unique);
    const size = await writeNewTxt(target.dir, target.fileName, text);
    return { path: unique, size };
}

/** 删除本地 `.txt`；调用方已弹出二次确认，这里只做权限与存在性检查 */
export async function deleteLocalTxt(dir: FileSystemDirectoryHandle, path: string): Promise<void> {
    if (!isTxtFileName(path)) throw new ResourceError("INVALID_FILE", path);
    await ensureFolderPermission(dir, "readwrite");

    // 先确认文件存在，避免把「不存在」误报成写入失败
    await resolveFileHandle(dir, path);
    const parent = await resolveParentDirectory(dir, path);
    try {
        await parent.dir.removeEntry(parent.fileName);
    } catch (e) {
        throw new ResourceError("WRITE_FAILED", String(e));
    }
}
