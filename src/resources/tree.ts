/**
 * GitHub 扁平 tree[] → 前端目录树。
 *
 * 返回值是**根目录的直接子节点数组**，不是隐藏的 root 节点：这样远程树与本地树
 * 都是 `ResourceTreeNode[]`，模板可以共用同一套 `v-for` 与 `ResourceTreeNode.vue`，
 * 不需要分别访问 `.children`。
 *
 * Git Trees API 返回的不一定是完整目录结构（大仓库会 `truncated`），所以子目录
 * 可能只出现在文件路径里。`ensureDir` 按需补齐缺失的父目录，避免文件挂不上树。
 */
import { isTxtFileName } from "./repoUrl";
import type { GithubTreeEntry, ResourceTreeNode } from "./types";

function splitPath(path: string): { parentPath: string; name: string } {
    const slash = path.lastIndexOf("/");
    return slash < 0
        ? { parentPath: "", name: path }
        : { parentPath: path.slice(0, slash), name: path.slice(slash + 1) };
}

function sortTree(node: ResourceTreeNode): void {
    node.children?.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name);
    });
    node.children?.forEach(sortTree);
}

export function buildRepoTree(entries: GithubTreeEntry[]): ResourceTreeNode[] {
    const root: ResourceTreeNode = {
        key: "",
        name: "",
        path: "",
        kind: "dir",
        openable: false,
        children: [],
    };
    // 空字符串代表根：目录条目与"从文件路径推断出的父目录"都要能命中同一份节点
    const dirs = new Map<string, ResourceTreeNode>([["", root]]);

    const ensureDir = (path: string): ResourceTreeNode => {
        const existing = dirs.get(path);
        if (existing) return existing;

        const { parentPath, name } = splitPath(path);
        const parent = ensureDir(parentPath);
        const node: ResourceTreeNode = {
            key: path,
            name,
            path,
            kind: "dir",
            openable: false,
            children: [],
        };
        parent.children!.push(node);
        dirs.set(path, node);
        return node;
    };

    for (const entry of entries) {
        if (entry.type === "tree") {
            // 空目录也要出现在树里
            ensureDir(entry.path);
            continue;
        }

        const { parentPath, name } = splitPath(entry.path);
        const parent = ensureDir(parentPath);
        parent.children!.push({
            key: entry.path,
            name,
            path: entry.path,
            kind: "file",
            // 子模块是 type: "commit"，展示但不可打开
            openable: entry.type === "blob" && isTxtFileName(name),
            sha: entry.sha,
            size: entry.size,
        });
    }

    sortTree(root);
    return root.children ?? [];
}
