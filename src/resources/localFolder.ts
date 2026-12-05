/**
 * 本地目录封装：目录选择、权限状态机、目录树读取、txt 读取、相对路径解析。
 *
 * 权限模型（方案 §3.3 / §3.6 / R18）：
 * - 打开目录只申请 `read`（`showDirectoryPicker({ mode: "read" })`），目录初始为只读；
 * - 写权限只在用户点击「保存 / 另存为」的手势内由 `ensureFolderPermission(handle, "readwrite")` 申请；
 * - `queryPermission === "denied"` 时**不调用** `requestPermission`：浏览器不会再弹窗，
 *   只会立即返回 denied，调用它反而让 UI 误以为还有机会；
 * - 目录身份用 `folderId`（与句柄一起持久化），`handle.name` 只用于展示。
 *
 * 可测性：`window` 与目录选择器都通过 `typeof` 守卫/参数注入，node 环境（Jest）下
 * 只要显式传入 picker 就能测；生产路径仍走浏览器原生实现。
 */
import { ResourceError, isResourceError } from "./errors";
import { isTxtFileName } from "./repoUrl";
import { MAX_LOCAL_FILE_BYTES } from "./types";
import type { FolderHandleStore } from "./blueprintCache";
import type {
    FolderPermission,
    LocalFolderState,
    ResourceTreeNode,
} from "./types";

export type DirectoryPicker = (
    options?: FileSystemDirectoryPickerOptions
) => Promise<FileSystemDirectoryHandle>;

/** `window.showDirectoryPicker` 的绑定版本；不支持时返回 null */
function browserDirectoryPicker(): DirectoryPicker | null {
    if (typeof window === "undefined") return null;
    const picker = window.showDirectoryPicker;
    return typeof picker === "function" ? picker.bind(window) : null;
}

export function isFolderPickerSupported(): boolean {
    return browserDirectoryPicker() !== null;
}

/** 目录身份与文件夹名解耦：同一路径恢复时沿用持久化的 folderId */
export function createFolderId(): string {
    const cryptoObj = typeof crypto !== "undefined" ? crypto : undefined;
    if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
        return cryptoObj.randomUUID();
    }
    return `folder-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 打开目录。只申请读权限；取消返回 null（静默），不支持/被拒才抛错。
 * `picker` 省略时取浏览器实现，传 null 表示"当前环境没有选择器"（测试用）。
 */
export async function pickDirectory(
    picker?: DirectoryPicker | null
): Promise<FileSystemDirectoryHandle | null> {
    const resolved = picker === undefined ? browserDirectoryPicker() : picker;
    if (!resolved) throw new ResourceError("UNSUPPORTED_BROWSER", "showDirectoryPicker");

    try {
        // 只申请读权限，写权限留到用户点「保存 / 另存为」的手势里
        return await resolved({ mode: "read" });
    } catch (e) {
        if ((e as Error)?.name === "AbortError") return null;
        throw new ResourceError("PERMISSION_DENIED", String(e));
    }
}

/**
 * 查询读/写权限。
 * `read === "denied"` 时 write 必然是 denied，此时若去查 readwrite 只会得到同样的
 * denied，却会让上层误判"还能申请写权限"，所以直接继承。
 */
export async function queryFolderPermission(
    handle: FileSystemDirectoryHandle
): Promise<{ read: FolderPermission; write: FolderPermission }> {
    try {
        const read = await handle.queryPermission({ mode: "read" });
        const write: FolderPermission =
            read === "denied"
                ? "denied"
                : await handle.queryPermission({ mode: "readwrite" });
        return { read, write };
    } catch (e) {
        // 句柄失效（目录被移动/删除、浏览器回收）时 queryPermission 会抛
        throw new ResourceError("HANDLE_EXPIRED", String(e));
    }
}

/**
 * 确保具备指定权限；必须在用户手势内调用才能弹窗。
 * `denied` 直接抛错，不发起无效的 requestPermission。
 */
export async function ensureFolderPermission(
    handle: FileSystemDirectoryHandle,
    mode: "read" | "readwrite"
): Promise<void> {
    let current: PermissionState;
    try {
        current = await handle.queryPermission({ mode });
    } catch (e) {
        throw new ResourceError("HANDLE_EXPIRED", String(e));
    }

    if (current === "granted") return;
    if (current === "denied") {
        throw new ResourceError("PERMISSION_DENIED", `${mode}:denied`);
    }

    let granted: PermissionState;
    try {
        granted = await handle.requestPermission({ mode });
    } catch (e) {
        throw new ResourceError("HANDLE_EXPIRED", String(e));
    }
    if (granted !== "granted") {
        throw new ResourceError("PERMISSION_DENIED", mode);
    }
}

/**
 * 从持久化记录恢复目录并算出权限。
 * 句柄损坏时按 denied 返回（UI 引导重新选择），不抛错、不自动弹授权窗。
 */
export async function restoreFolder(
    store: FolderHandleStore
): Promise<LocalFolderState | null> {
    const stored = await store.get();
    if (!stored) return null;

    let permissions: { read: FolderPermission; write: FolderPermission };
    try {
        permissions = await queryFolderPermission(stored.handle);
    } catch {
        permissions = { read: "denied", write: "denied" };
    }

    let name = "";
    try {
        name = stored.handle.name;
    } catch {
        name = "";
    }

    return {
        folderId: stored.folderId,
        handle: stored.handle,
        name,
        readPermission: permissions.read,
        writePermission: permissions.write,
        restored: true,
    };
}

export async function forgetFolder(store: FolderHandleStore): Promise<void> {
    await store.clear();
}

/**
 * 把路径拆成安全段：拒绝 `.` / `..` / 空段，避免把写入目标带出已授权目录。
 * 返回的数组已去掉首尾斜杠产生的空串。
 */
function splitSafePath(path: string): string[] {
    const parts = path.split("/").filter(Boolean);
    if (parts.some((part) => part === "." || part === "..")) {
        throw new ResourceError("NO_WRITABLE_HANDLE", path);
    }
    return parts;
}

/**
 * 解析相对路径的父目录与文件名，供「保存 / 另存为」定位写入目标。
 * 只做路径解析，不创建任何东西。
 */
export async function resolveParentDirectory(
    dir: FileSystemDirectoryHandle,
    path: string
): Promise<{ dir: FileSystemDirectoryHandle; fileName: string }> {
    const parts = splitSafePath(path);
    const fileName = parts.pop();
    if (!fileName) throw new ResourceError("NO_WRITABLE_HANDLE", path);

    let cursor = dir;
    try {
        for (const part of parts) cursor = await cursor.getDirectoryHandle(part);
    } catch {
        throw new ResourceError("NO_WRITABLE_HANDLE", path);
    }
    return { dir: cursor, fileName };
}

/** 按相对路径定位子目录，空路径即根目录；路径段经过同一套安全校验 */
export async function resolveDirectory(
    root: FileSystemDirectoryHandle,
    path: string
): Promise<FileSystemDirectoryHandle> {
    let cursor = root;
    for (const part of splitSafePath(path)) {
        try {
            cursor = await cursor.getDirectoryHandle(part);
        } catch {
            throw new ResourceError("NO_WRITABLE_HANDLE", path);
        }
    }
    return cursor;
}

/** 定位已存在的文件句柄；文件被删除或不在目录内都视为不可写 */
export async function resolveFileHandle(
    dir: FileSystemDirectoryHandle,
    path: string
): Promise<FileSystemFileHandle> {
    const parent = await resolveParentDirectory(dir, path);
    try {
        return await parent.dir.getFileHandle(parent.fileName);
    } catch {
        throw new ResourceError("NO_WRITABLE_HANDLE", path);
    }
}

/** 与 localSave 的文件名净化使用同一组非法字符，但这里是拒绝而不是替换 */
// eslint-disable-next-line no-control-regex -- 有意匹配 \u0000-\u001f
const ILLEGAL_ENTRY_NAME = /[\\/:*?"<>|\u0000-\u001f]/;

/** 新建条目名：去首尾空白后不得为空，不得含路径分隔符、保留字符或 `..` */
export function validateEntryName(raw: string): string {
    const name = raw.trim();
    if (!name || name === "." || name.includes("..") || ILLEGAL_ENTRY_NAME.test(name)) {
        throw new ResourceError("INVALID_NAME", raw);
    }
    return name;
}

/**
 * 同名条目是否已存在（文件或目录都算）。
 * 类型不匹配（同名但是另一种）表示已占用；其他异常不能当作"不存在"，否则会覆盖判断。
 */
export async function entryTaken(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
    const probes = [
        () => dir.getDirectoryHandle(name),
        () => dir.getFileHandle(name),
    ];
    for (const probe of probes) {
        try {
            await probe();
            return true;
        } catch (e) {
            const errorName = (e as Error)?.name;
            if (errorName === "TypeMismatchError") return true;
            if (errorName !== "NotFoundError") {
                throw new ResourceError("WRITE_FAILED", String(e));
            }
        }
    }
    return false;
}

/**
 * 在选中目录下新建子文件夹（需读写权限）。
 * 只读时由调用方在点击手势内先申请 readwrite；这里只负责复核与落盘，不弹窗。
 */
export async function createFolder(dir: FileSystemDirectoryHandle, rawName: string): Promise<void> {
    const name = validateEntryName(rawName);
    await ensureFolderPermission(dir, "readwrite");
    if (await entryTaken(dir, name)) throw new ResourceError("NAME_CONFLICT", name);
    try {
        await dir.getDirectoryHandle(name, { create: true });
    } catch (e) {
        if (isResourceError(e)) throw e;
        throw new ResourceError("WRITE_FAILED", String(e));
    }
}

/**
 * 读一层目录：目录在前、文件在后，按名称排序；`.txt` 才可打开。
 * 子目录用 `loadChildren` 懒加载，`path` 与树节点一致，保存时可直接复用。
 */
export async function listDirectory(
    dir: FileSystemDirectoryHandle,
    parentPath = ""
): Promise<ResourceTreeNode[]> {
    const nodes: ResourceTreeNode[] = [];
    const join = (name: string) => (parentPath ? `${parentPath}/${name}` : name);

    try {
        for await (const [name, handle] of dir.entries()) {
            const isDir = handle.kind === "directory";
            const path = join(name);
            nodes.push({
                key: path,
                name,
                path,
                kind: isDir ? "dir" : "file",
                openable: !isDir && isTxtFileName(name),
                loaded: isDir ? false : true,
                loadChildren: isDir
                    ? () => listDirectory(handle as FileSystemDirectoryHandle, path)
                    : undefined,
            });
        }
    } catch (e) {
        if (isResourceError(e)) throw e;
        throw new ResourceError("PERMISSION_DENIED", String(e));
    }

    return nodes.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name);
    });
}

/** 单文件降级入口（`<input type="file">`）：校验扩展名与大小后读文本 */
export async function readLocalTxtFile(
    file: File
): Promise<{ text: string; size: number }> {
    if (!isTxtFileName(file.name)) throw new ResourceError("INVALID_FILE", file.name);
    if (file.size > MAX_LOCAL_FILE_BYTES) {
        throw new ResourceError("FILE_TOO_LARGE", String(file.size));
    }
    return { text: await file.text(), size: file.size };
}

export async function readLocalTxt(
    handle: FileSystemFileHandle
): Promise<{ text: string; size: number }> {
    let file: File;
    try {
        file = await handle.getFile();
    } catch (e) {
        // 文件被删/句柄失效：当作普通读取失败，不冒充权限问题
        throw new ResourceError("HANDLE_EXPIRED", String(e));
    }
    return readLocalTxtFile(file);
}
