import { buildRepoTree } from '@/resources/tree';
import type { GithubTreeEntry, ResourceTreeNode } from '@/resources/types';

const entry = (
    path: string,
    type: GithubTreeEntry['type'] = 'blob',
    extra: Partial<GithubTreeEntry> = {}
): GithubTreeEntry => ({
    path,
    type,
    mode: type === 'tree' ? '040000' : '100644',
    sha: `sha-${path}`,
    ...extra,
});

/** 按名字取子节点，找不到返回 undefined（断言用，避免深层可选链） */
const child = (nodes: ResourceTreeNode[], name: string) =>
    nodes.find((node) => node.name === name);

describe('buildRepoTree - 结构', () => {
    test('返回根的直接子节点数组，而不是隐藏的 root 节点', () => {
        const tree = buildRepoTree([entry('a.txt'), entry('dir', 'tree')]);

        expect(Array.isArray(tree)).toBe(true);
        expect(tree.map((node) => node.name)).toEqual(['dir', 'a.txt']);
    });

    test('空仓库返回空数组', () => {
        expect(buildRepoTree([])).toEqual([]);
    });

    test('目录在前、文件在后，各自按名称排序', () => {
        const tree = buildRepoTree([
            entry('b.txt'),
            entry('a.txt'),
            entry('zdir', 'tree'),
            entry('adir', 'tree'),
        ]);

        expect(tree.map((node) => node.name)).toEqual(['adir', 'zdir', 'a.txt', 'b.txt']);
    });

    test('嵌套目录的排序递归生效', () => {
        const tree = buildRepoTree([
            entry('dir/b.txt'),
            entry('dir/a.txt'),
            entry('dir/sub', 'tree'),
        ]);

        const dir = child(tree, 'dir');
        expect(dir?.children?.map((node) => node.name)).toEqual(['sub', 'a.txt', 'b.txt']);
    });

    test('缺失的父目录按文件路径自动补齐，文件不会挂丢', () => {
        // 故意不提供 a/ 与 a/b/ 的 tree 条目
        const tree = buildRepoTree([entry('a/b/c.txt')]);

        const a = child(tree, 'a');
        const ab = child(a?.children ?? [], 'b');
        const file = child(ab?.children ?? [], 'c.txt');
        expect(file?.path).toBe('a/b/c.txt');
        expect(a?.kind).toBe('dir');
    });

    test('父目录同时作为 tree 条目出现时不会重复', () => {
        const tree = buildRepoTree([entry('a', 'tree'), entry('a/b.txt')]);

        expect(tree.filter((node) => node.name === 'a')).toHaveLength(1);
        expect(child(tree, 'a')?.children).toHaveLength(1);
    });

    test('空目录也出现在树里（tree 条目没有子文件）', () => {
        const tree = buildRepoTree([entry('empty', 'tree')]);

        expect(child(tree, 'empty')).toMatchObject({ kind: 'dir', children: [] });
    });
});

describe('buildRepoTree - 可打开性', () => {
    test('只有 blob 且 .txt 才可打开（大小写不敏感）', () => {
        const tree = buildRepoTree([
            entry('a.txt'),
            entry('B.TXT'),
            entry('c.md'),
            entry('dir', 'tree'),
            entry('submodule', 'commit'),
        ]);

        expect(child(tree, 'a.txt')?.openable).toBe(true);
        expect(child(tree, 'B.TXT')?.openable).toBe(true);
        expect(child(tree, 'c.md')?.openable).toBe(false);
        expect(child(tree, 'dir')?.openable).toBe(false);
        // 子模块 type 为 commit：展示但不可打开
        expect(child(tree, 'submodule')).toMatchObject({ kind: 'file', openable: false });
    });

    test('保留 sha 与 size，供 Blobs API 与大小预检使用', () => {
        const tree = buildRepoTree([entry('a.txt', 'blob', { size: 1234 })]);

        expect(child(tree, 'a.txt')).toMatchObject({
            sha: 'sha-a.txt',
            size: 1234,
            path: 'a.txt',
            key: 'a.txt',
        });
    });
});
