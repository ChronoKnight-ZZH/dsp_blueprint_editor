/**
 * 手写的 File System Access 假实现（仅测试用）。
 *
 * 只实现 localFolder / localSave 真正用到的成员：目录条目迭代、按名取子目录/文件、
 * 权限查询与申请、`createWritable` 写入。全部无依赖、无 jsdom，靠类字段记录调用，
 * 便于断言「denied 时没有发起 requestPermission」这类关键行为。
 */

export function notFoundError(): Error {
    const error = new Error("NotFoundError");
    error.name = "NotFoundError";
    return error;
}

export function typeMismatchError(): Error {
    const error = new Error("TypeMismatchError");
    error.name = "TypeMismatchError";
    return error;
}

/** 读取写入内容：调用方可能传 Blob、字符串或字节视图 */
async function toText(data: BlobPart): Promise<string> {
    if (typeof data === "string") return data;
    if (data instanceof Blob) return data.text();
    return new TextDecoder().decode(data as ArrayBufferView);
}

export class FakeFileHandle {
    readonly kind = "file" as const;
    /** 依次记录每次写入的内容，用于断言"整份覆盖"而非追加 */
    readonly writes: string[] = [];
    /** 非 null 时 createWritable 直接失败，模拟磁盘满/权限被收回 */
    failWrite: Error | null = null;
    text: string;
    size: number;

    constructor(
        readonly name: string,
        text = "",
        size?: number
    ) {
        this.text = text;
        this.size = size ?? new TextEncoder().encode(text).byteLength;
    }

    async getFile(): Promise<File> {
        return {
            name: this.name,
            size: this.size,
            text: async () => this.text,
        } as unknown as File;
    }

    async createWritable(): Promise<{
        write: (data: BlobPart) => Promise<void>;
        close: () => Promise<void>;
    }> {
        if (this.failWrite) throw this.failWrite;
        return {
            write: async (data) => {
                const next = await toText(data);
                this.writes.push(next);
                this.text = next;
                this.size = new TextEncoder().encode(next).byteLength;
            },
            close: async () => undefined,
        };
    }
}

export class FakeDirectoryHandle {
    readonly kind = "directory" as const;
    readonly dirs = new Map<string, FakeDirectoryHandle>();
    readonly files = new Map<string, FakeFileHandle>();

    readPermission: PermissionState = "granted";
    writePermission: PermissionState = "prompt";
    /** 下一次 requestPermission 的结果；申请后会写回对应权限字段 */
    requestResult: PermissionState = "granted";
    queryThrows: Error | null = null;
    entriesThrows: Error | null = null;
    readonly queryLog: Array<"read" | "readwrite"> = [];
    readonly requestLog: Array<"read" | "readwrite"> = [];

    constructor(readonly name: string) {}

    addDir(name: string): FakeDirectoryHandle {
        const dir = new FakeDirectoryHandle(name);
        this.dirs.set(name, dir);
        return dir;
    }

    addFile(name: string, text = "", size?: number): FakeFileHandle {
        const file = new FakeFileHandle(name, text, size);
        this.files.set(name, file);
        return file;
    }

    async queryPermission(
        descriptor: { mode?: "read" | "readwrite" } = {}
    ): Promise<PermissionState> {
        const mode = descriptor.mode ?? "read";
        this.queryLog.push(mode);
        if (this.queryThrows) throw this.queryThrows;
        return mode === "read" ? this.readPermission : this.writePermission;
    }

    async requestPermission(
        descriptor: { mode?: "read" | "readwrite" } = {}
    ): Promise<PermissionState> {
        const mode = descriptor.mode ?? "read";
        this.requestLog.push(mode);
        if (mode === "read") this.readPermission = this.requestResult;
        else this.writePermission = this.requestResult;
        return this.requestResult;
    }

    async getDirectoryHandle(
        name: string,
        options: { create?: boolean } = {}
    ): Promise<FakeDirectoryHandle> {
        if (this.files.has(name)) throw typeMismatchError();
        let dir = this.dirs.get(name);
        if (!dir) {
            if (!options.create) throw notFoundError();
            dir = this.addDir(name);
        }
        return dir;
    }

    async getFileHandle(
        name: string,
        options: { create?: boolean } = {}
    ): Promise<FakeFileHandle> {
        if (this.dirs.has(name)) throw typeMismatchError();
        let file = this.files.get(name);
        if (!file) {
            if (!options.create) throw notFoundError();
            file = this.addFile(name);
        }
        return file;
    }

    async removeEntry(name: string): Promise<void> {
        if (this.files.delete(name) || this.dirs.delete(name)) return;
        throw notFoundError();
    }

    async *entries(): AsyncGenerator<[string, FileSystemHandle]> {
        if (this.entriesThrows) throw this.entriesThrows;
        for (const [name, dir] of this.dirs) {
            yield [name, dir as unknown as FileSystemHandle];
        }
        for (const [name, file] of this.files) {
            yield [name, file as unknown as FileSystemHandle];
        }
    }

    async isSameEntry(): Promise<boolean> {
        return false;
    }

    async resolve(): Promise<string[] | null> {
        return null;
    }
}

export const asDirectory = (dir: FakeDirectoryHandle): FileSystemDirectoryHandle =>
    dir as unknown as FileSystemDirectoryHandle;

export const asFile = (file: FakeFileHandle): FileSystemFileHandle =>
    file as unknown as FileSystemFileHandle;
