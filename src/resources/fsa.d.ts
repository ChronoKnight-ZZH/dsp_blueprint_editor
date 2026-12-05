/**
 * File System Access API 的类型补全。
 *
 * TS 5.1 的 `lib.dom.d.ts` 只包含了 `FileSystemHandle` / `FileSystemFileHandle` /
 * `FileSystemDirectoryHandle` 的基础成员（getFileHandle、createWritable…），
 * 目录迭代、权限查询/申请、`showDirectoryPicker` 仍停留在 WICG 草案，没有进标准 lib。
 *
 * 这里只补本功能实际用到的成员，签名按规范写窄：
 * - 不引入 `any`，避免整个本地目录模块失去类型检查；
 * - 不补 `forEach` / `startIn` 等未使用项，减少与未来 TS 版本自带的声明冲突面。
 * 该文件落在 `tsconfig.json` 的 include 范围内（src 下全部 .ts），属于全局增强，
 * 不需要也没有运行时 import：被 include 就意味着声明对所有模块生效。
 */

declare global {
    /** 权限模式：只读 / 读写；目录先拿 read，写权限在保存手势内按需申请 */
    interface FileSystemHandlePermissionDescriptor {
        mode?: "read" | "readwrite";
    }

    /** `showDirectoryPicker` 的选项子集；`mode` 在 Chromium 122+ 才生效，旧版忽略即可 */
    interface FileSystemDirectoryPickerOptions {
        id?: string;
        mode?: "read" | "readwrite";
    }

    interface FileSystemHandle {
        queryPermission(
            descriptor?: FileSystemHandlePermissionDescriptor
        ): Promise<PermissionState>;
        /** 必须在用户手势内调用；`denied` 时不会弹窗，只返回 denied */
        requestPermission(
            descriptor?: FileSystemHandlePermissionDescriptor
        ): Promise<PermissionState>;
    }

    interface FileSystemDirectoryHandle {
        entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
        keys(): AsyncIterableIterator<string>;
        values(): AsyncIterableIterator<FileSystemHandle>;
        [Symbol.asyncIterator](): AsyncIterableIterator<[string, FileSystemHandle]>;
    }

    interface Window {
        showDirectoryPicker?: (
            options?: FileSystemDirectoryPickerOptions
        ) => Promise<FileSystemDirectoryHandle>;
    }
}

export {};
