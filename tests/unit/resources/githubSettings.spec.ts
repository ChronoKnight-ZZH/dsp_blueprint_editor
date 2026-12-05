import {
    BUILTIN_REPOS,
    createGithubSettings,
    createRepoConnectionStore,
    createRepoTreeStore,
} from '@/resources/githubSettings';
import type { StorageLike } from '@/resources/githubSettings';
import type { ResourceError } from '@/resources/errors';
import {
    CUSTOM_REPOS_STORAGE_KEY,
    MAX_CUSTOM_REPOS,
    REMOVED_BUILTIN_STORAGE_KEY,
    REPO_CONNECTIONS_SESSION_KEY,
    REPO_TREES_SESSION_KEY,
    TOKEN_STORAGE_KEY,
} from '@/resources/types';

class MemoryStorage implements StorageLike {
    readonly map = new Map<string, string>();
    failGet = false;
    failSet = false;
    failRemove = false;

    getItem(key: string): string | null {
        if (this.failGet) throw new Error('blocked');
        return this.map.get(key) ?? null;
    }

    setItem(key: string, value: string): void {
        if (this.failSet) throw new Error('QuotaExceededError');
        this.map.set(key, value);
    }

    removeItem(key: string): void {
        if (this.failRemove) throw new Error('denied');
        this.map.delete(key);
    }

    reposJson(): unknown {
        return JSON.parse(this.map.get(CUSTOM_REPOS_STORAGE_KEY) ?? '[]');
    }
}

const customRepo = (name: string, url: string) => ({ name, url });

/** 取抛出的错误对象；不抛则直接失败，避免每个用例重复写 try/catch */
function thrown(fn: () => unknown): ResourceError {
    try {
        fn();
    } catch (e) {
        return e as ResourceError;
    }
    throw new Error('expected function to throw');
}

describe('githubSettings - 初始读取', () => {
    test('Token 去空白，自定义仓库清洗掉重复/非法/非对象记录', () => {
        const storage = new MemoryStorage();
        storage.setItem(TOKEN_STORAGE_KEY, '  ghp_example  ');
        storage.setItem(
            CUSTOM_REPOS_STORAGE_KEY,
            JSON.stringify([
                { name: '我的仓库', url: 'https://github.com/owner/repo.git' },
                { name: '重复', url: 'https://github.com/OWNER/REPO' },
                { name: '非法', url: 'https://gitlab.com/x/y' },
                { name: '与内置重复', url: 'https://github.com/TTenYX/TTenYXDSPBlueprints' },
                'not-an-object',
                null,
            ])
        );

        const settings = createGithubSettings(storage);

        expect(settings.state.token).toBe('ghp_example');
        expect(settings.state.customRepos).toEqual([
            {
                id: 'custom:owner/repo',
                name: '我的仓库',
                url: 'https://github.com/owner/repo',
            },
        ]);
    });

    test('损坏 JSON / 非数组一律当空列表，不抛错', () => {
        const broken = new MemoryStorage();
        broken.setItem(CUSTOM_REPOS_STORAGE_KEY, '{oops');
        expect(createGithubSettings(broken).state.customRepos).toEqual([]);

        const notArray = new MemoryStorage();
        notArray.setItem(CUSTOM_REPOS_STORAGE_KEY, '{"a":1}');
        expect(createGithubSettings(notArray).state.customRepos).toEqual([]);
    });

    test('读取抛错（隐私模式）时退化为空状态', () => {
        const storage = new MemoryStorage();
        storage.failGet = true;

        const settings = createGithubSettings(storage);

        expect(settings.state.token).toBe('');
        expect(settings.state.customRepos).toEqual([]);
    });

    test('storage 为 null（无 localStorage）时不抛错', () => {
        const settings = createGithubSettings(null);
        expect(settings.allRepos()).toEqual([...BUILTIN_REPOS]);
    });
});

describe('githubSettings - Token', () => {
    test('保存成功后同时更新 localStorage 与响应式状态', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);

        expect(settings.saveGithubToken('  ghp_new  ')).toEqual({ ok: true });
        expect(storage.map.get(TOKEN_STORAGE_KEY)).toBe('ghp_new');
        expect(settings.state.token).toBe('ghp_new');
    });

    test('空 Token 被拒绝且不写存储', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);

        expect(settings.saveGithubToken('   ')).toEqual({
            ok: false,
            error: 'EMPTY_TOKEN',
        });
        expect(storage.map.has(TOKEN_STORAGE_KEY)).toBe(false);
    });

    test('写入失败时保留旧值，不制造"界面已保存"的假象', () => {
        const storage = new MemoryStorage();
        storage.setItem(TOKEN_STORAGE_KEY, 'old');
        const settings = createGithubSettings(storage);
        storage.failSet = true;

        expect(settings.saveGithubToken('new')).toEqual({
            ok: false,
            error: 'STORAGE_WRITE_FAILED',
        });
        expect(settings.state.token).toBe('old');
        expect(storage.map.get(TOKEN_STORAGE_KEY)).toBe('old');
    });

    test('清除即删存储并清空内存；删不掉也要清内存', () => {
        const storage = new MemoryStorage();
        storage.setItem(TOKEN_STORAGE_KEY, 'ghp_x');
        const settings = createGithubSettings(storage);

        settings.clearGithubToken();
        expect(storage.map.has(TOKEN_STORAGE_KEY)).toBe(false);
        expect(settings.state.token).toBe('');

        storage.setItem(TOKEN_STORAGE_KEY, 'ghp_y');
        const broken = createGithubSettings(storage);
        storage.failRemove = true;
        broken.clearGithubToken();
        expect(broken.state.token).toBe('');
    });
});

describe('githubSettings - 自定义仓库', () => {
    test('新增：地址规范化、name 缺省用仓库名、id 用 key', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);

        const repo = settings.addCustomRepo(
            customRepo('  ', 'https://github.com/Owner/MyRepo.git')
        );

        expect(repo).toEqual({
            id: 'custom:owner/myrepo',
            name: 'MyRepo',
            url: 'https://github.com/Owner/MyRepo',
        });
        expect(settings.state.customRepos).toEqual([repo]);
        expect(storage.reposJson()).toEqual([repo]);
    });

    test('重复仓库（含与内置重复）被拒绝且列表不变', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);

        const builtinDup = thrown(() =>
            settings.addCustomRepo(
                customRepo('x', 'https://github.com/TTenYX/TTenYXDSPBlueprints')
            )
        );
        expect(builtinDup.code).toBe('INVALID_REPO_URL');
        expect(builtinDup.message).toBe('DUPLICATE');

        settings.addCustomRepo(customRepo('a', 'owner/repo'));
        const dup = thrown(() =>
            settings.addCustomRepo(customRepo('b', 'https://github.com/Owner/Repo'))
        );
        expect(dup.message).toBe('DUPLICATE');

        expect(settings.state.customRepos).toHaveLength(1);
    });

    test('超过上限抛 TOO_MANY_REPOS', () => {
        const storage = new MemoryStorage();
        storage.setItem(
            CUSTOM_REPOS_STORAGE_KEY,
            JSON.stringify(
                Array.from({ length: MAX_CUSTOM_REPOS }, (_, i) =>
                    customRepo(`r${i}`, `owner/repo${i}`)
                )
            )
        );
        const settings = createGithubSettings(storage);
        expect(settings.state.customRepos).toHaveLength(MAX_CUSTOM_REPOS);

        const error = thrown(() => settings.addCustomRepo(customRepo('x', 'owner/extra')));
        expect(error.message).toBe('TOO_MANY_REPOS');
    });

    test('持久化失败时回滚内存，并抛 CACHE_WRITE_FAILED', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        storage.failSet = true;

        const error = thrown(() => settings.addCustomRepo(customRepo('a', 'owner/repo')));
        expect(error.code).toBe('CACHE_WRITE_FAILED');
        expect(settings.state.customRepos).toEqual([]);
    });

    test('编辑：改名保留 id，改地址后 id 随之变化', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        const repo = settings.addCustomRepo(customRepo('旧名', 'owner/repo'));

        const renamed = settings.updateCustomRepo(repo.id, customRepo('新名', 'owner/repo'));
        expect(renamed.id).toBe(repo.id);
        expect(renamed.name).toBe('新名');

        const moved = settings.updateCustomRepo(renamed.id, customRepo('新名', 'owner/other'));
        expect(moved.id).toBe('custom:owner/other');
        expect(settings.state.customRepos).toEqual([moved]);
    });

    test('编辑：目标不存在抛 NOT_FOUND；与自身地址相同不算重复', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        const repo = settings.addCustomRepo(customRepo('a', 'owner/repo'));

        const missing = thrown(() =>
            settings.updateCustomRepo('custom:none', customRepo('x', 'owner/x'))
        );
        expect(missing.message).toBe('NOT_FOUND');

        expect(() =>
            settings.updateCustomRepo(repo.id, customRepo('b', 'owner/repo'))
        ).not.toThrow();
    });

    test('编辑持久化失败时回滚', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        const repo = settings.addCustomRepo(customRepo('a', 'owner/repo'));
        const before = [...settings.state.customRepos];
        storage.failSet = true;

        const error = thrown(() =>
            settings.updateCustomRepo(repo.id, customRepo('b', 'owner/other'))
        );
        expect(error.code).toBe('CACHE_WRITE_FAILED');
        expect(settings.state.customRepos).toEqual(before);
    });

    test('删除：存在则移除并落库，不存在是 no-op', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        const repo = settings.addCustomRepo(customRepo('a', 'owner/repo'));

        settings.removeCustomRepo('custom:none');
        expect(settings.state.customRepos).toHaveLength(1);

        settings.removeCustomRepo(repo.id);
        expect(settings.state.customRepos).toEqual([]);
        expect(storage.reposJson()).toEqual([]);
    });

    test('删除持久化失败时回滚', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        const repo = settings.addCustomRepo(customRepo('a', 'owner/repo'));
        storage.failSet = true;

        const error = thrown(() => settings.removeCustomRepo(repo.id));
        expect(error.code).toBe('CACHE_WRITE_FAILED');
        expect(settings.state.customRepos).toHaveLength(1);
    });

    test('allRepos 永远把内置仓库排在自定义之前', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        settings.addCustomRepo(customRepo('a', 'owner/repo'));

        const all = settings.allRepos();
        expect(all[0]).toBe(BUILTIN_REPOS[0]);
        expect(all.map((repo) => repo.name)).toEqual(['TTenYX', 'a']);
    });
});

describe('githubSettings - 内置仓库删除与恢复', () => {
    const TTENYX = BUILTIN_REPOS[0].id;

    test('删除内置仓库只记录 id，内置数据本身不变，刷新后仍隐藏', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);

        settings.removeRepo(TTENYX);
        expect(settings.allRepos()).toEqual([]);
        expect(JSON.parse(storage.map.get(REMOVED_BUILTIN_STORAGE_KEY) ?? '[]')).toEqual([TTENYX]);
        expect(BUILTIN_REPOS[0].name).toBe('TTenYX');

        const reloaded = createGithubSettings(storage);
        expect(reloaded.allRepos()).toEqual([]);
        expect(reloaded.state.removedBuiltinIds).toEqual([TTENYX]);
    });

    test('删除内置仓库后可用同一地址新增自定义仓库，且刷新后不被误丢', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        settings.removeRepo(TTENYX);

        const repo = settings.addCustomRepo(
            customRepo('My TTenYX', 'https://github.com/TTenYX/TTenYXDSPBlueprints')
        );
        expect(repo.id).toBe('custom:ttenyx/ttenyxdspblueprints');

        const reloaded = createGithubSettings(storage);
        expect(reloaded.state.customRepos.map((item) => item.id)).toEqual([repo.id]);
    });

    test('恢复内置仓库清除删除记录，并返回原内置数据（填入示例）', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        settings.removeRepo(TTENYX);

        expect(settings.restoreBuiltinRepo()).toBe(BUILTIN_REPOS[0]);
        expect(settings.allRepos()).toEqual([...BUILTIN_REPOS]);
        expect(storage.map.get(REMOVED_BUILTIN_STORAGE_KEY)).toBe('[]');
    });

    test('恢复时若同地址自定义仓库已存在，拒绝重复', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        settings.removeRepo(TTENYX);
        settings.addCustomRepo(customRepo('x', 'https://github.com/TTenYX/TTenYXDSPBlueprints'));

        const error = thrown(() => settings.restoreBuiltinRepo());
        expect(error.message).toBe('DUPLICATE');
        expect(settings.state.removedBuiltinIds).toEqual([TTENYX]);
    });

    test('持久化失败时删除内置仓库回滚内存', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        storage.failSet = true;

        const error = thrown(() => settings.removeRepo(TTENYX));
        expect(error.code).toBe('CACHE_WRITE_FAILED');
        expect(settings.allRepos()).toEqual([...BUILTIN_REPOS]);
    });

    test('编辑内置仓库：落为自定义仓库并隐藏内置项，刷新后同地址不会被清洗掉', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);

        const edited = settings.updateRepo(
            TTENYX,
            customRepo('改过的名字', 'https://github.com/TTenYX/TTenYXDSPBlueprints.git')
        );
        expect(edited).toEqual({
            id: 'custom:ttenyx/ttenyxdspblueprints',
            name: '改过的名字',
            url: 'https://github.com/TTenYX/TTenYXDSPBlueprints',
        });
        expect(settings.allRepos()).toEqual([edited]);

        const reloaded = createGithubSettings(storage);
        expect(reloaded.allRepos()).toEqual([edited]);
    });

    test('编辑内置仓库为已存在的其他地址时拒绝，内置项保持不变', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        settings.addCustomRepo(customRepo('a', 'owner/repo'));

        const error = thrown(() => settings.updateRepo(TTENYX, customRepo('x', 'owner/repo')));
        expect(error.message).toBe('DUPLICATE');
        expect(settings.allRepos().map((repo) => repo.id)).toEqual([TTENYX, 'custom:owner/repo']);
    });

    test('updateRepo 对自定义仓库等同于 updateCustomRepo', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);
        const repo = settings.addCustomRepo(customRepo('a', 'owner/repo'));

        const renamed = settings.updateRepo(repo.id, customRepo('b', 'owner/repo'));
        expect(renamed.name).toBe('b');
        expect(settings.state.removedBuiltinIds).toEqual([]);
    });

    test('删除不存在的内置 id 或已删除项是 no-op，不写存储', () => {
        const storage = new MemoryStorage();
        const settings = createGithubSettings(storage);

        settings.removeRepo('builtin:none');
        settings.removeRepo('custom:none');
        expect(storage.map.has(REMOVED_BUILTIN_STORAGE_KEY)).toBe(false);

        settings.removeRepo(TTENYX);
        storage.failSet = true;
        expect(() => settings.removeRepo(TTENYX)).not.toThrow();
    });

    test('损坏的删除记录被忽略，未知 id 不生效', () => {
        const storage = new MemoryStorage();
        storage.setItem(REMOVED_BUILTIN_STORAGE_KEY, JSON.stringify(['builtin:ghost', 42, TTENYX, TTENYX]));

        const settings = createGithubSettings(storage);
        expect(settings.state.removedBuiltinIds).toEqual([TTENYX]);
        expect(settings.allRepos()).toEqual([]);
    });
});

describe('githubSettings - 仓库连接状态（sessionStorage）', () => {
    test('连接、断开、忘记：写入会话存储并可跨实例恢复', () => {
        const session = new MemoryStorage();
        const store = createRepoConnectionStore(session);

        store.setConnected('owner/repo', true);
        expect(store.isConnected('owner/repo')).toBe(true);
        expect(JSON.parse(session.map.get(REPO_CONNECTIONS_SESSION_KEY) ?? '{}')).toEqual({
            'owner/repo': true,
        });

        const restored = createRepoConnectionStore(session);
        expect(restored.isConnected('owner/repo')).toBe(true);

        restored.setConnected('owner/repo', false);
        expect(restored.isConnected('owner/repo')).toBe(false);

        store.setConnected('owner/other', true);
        store.forget('owner/other');
        expect(store.isConnected('owner/other')).toBe(false);
    });

    test('存储损坏或不可写时仍以内存值工作，不抛错', () => {
        const broken = new MemoryStorage();
        broken.setItem(REPO_CONNECTIONS_SESSION_KEY, '[oops');
        const store = createRepoConnectionStore(broken);
        expect(store.isConnected('owner/repo')).toBe(false);

        broken.failSet = true;
        expect(() => store.setConnected('owner/repo', true)).not.toThrow();
        expect(store.isConnected('owner/repo')).toBe(true);
    });

    test('无存储（null）时退化为纯内存', () => {
        const store = createRepoConnectionStore(null);
        store.setConnected('owner/repo', true);
        expect(store.isConnected('owner/repo')).toBe(true);
    });
});

describe('githubSettings - 仓库目录会话缓存', () => {
    const cached = {
        branch: 'main',
        tree: [{ key: 'a.txt', name: 'a.txt', path: 'a.txt', kind: 'file' as const, openable: true }],
        truncated: false,
    };

    test('写入后可跨实例读取，删除后消失', () => {
        const session = new MemoryStorage();
        const store = createRepoTreeStore(session);

        store.set('owner/repo', cached);
        expect(store.get('owner/repo')).toEqual(cached);

        expect(createRepoTreeStore(session).get('owner/repo')).toEqual(cached);

        store.forget('owner/repo');
        expect(store.get('owner/repo')).toBeUndefined();
        expect(createRepoTreeStore(session).get('owner/repo')).toBeUndefined();
    });

    test('损坏条目被忽略，合法条目保留', () => {
        const session = new MemoryStorage();
        session.setItem(
            REPO_TREES_SESSION_KEY,
            JSON.stringify({ 'owner/bad': { branch: 1 }, 'owner/repo': cached })
        );

        const store = createRepoTreeStore(session);
        expect(store.get('owner/bad')).toBeUndefined();
        expect(store.get('owner/repo')).toEqual(cached);
    });

    test('配额不足时仍保留内存值，本次会话可用', () => {
        const session = new MemoryStorage();
        const store = createRepoTreeStore(session);
        session.failSet = true;

        expect(() => store.set('owner/repo', cached)).not.toThrow();
        expect(store.get('owner/repo')).toEqual(cached);
    });
});
