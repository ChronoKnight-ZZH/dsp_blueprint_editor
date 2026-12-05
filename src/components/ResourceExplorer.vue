<template>
    <div class="resource-panel">
        <h2>{{ t("资源管理器") }}</h2>

        <!-- 文件夹：未打开 / 已打开只读 / 已打开读写 / 恢复后待授权 / 权限被拒 -->
        <section class="folder-card">
            <template v-if="!folder">
                <p class="muted">{{ t("无打开的文件夹") }}</p>
                <p class="muted">{{ t("尚未打开文件夹。") }}</p>
            </template>
            <template v-else>
                <div class="folder-title">
                    <span class="folder-name">{{ folder.name }}</span>
                    <span v-if="isReadOnly" class="badge">{{ t("只读模式") }}</span>
                    <button class="link" @click="forgetLocalFolder">
                        {{ t("忘记这个文件夹") }}
                    </button>
                </div>
                <p v-if="folderHintText" class="warn">{{ folderHintText }}</p>
                <button
                    v-if="folder.readPermission === 'prompt'"
                    class="wide"
                    @click="reauthorizeFolder"
                >
                    {{ t("重新授权") }}
                </button>
            </template>

            <p v-if="!pickerSupported" class="warn">
                {{ t("当前浏览器不支持文件夹访问") }}
            </p>
            <button class="wide" @click="openFolder">
                {{ pickerSupported ? t("打开文件夹") : t("打开单个 .txt 文件") }}
            </button>
            <button class="wide" @click="recentOpen = !recentOpen">
                {{ t("打开最近的文件") }}（{{ recent.length }}）
            </button>
            <input
                ref="fileInput"
                type="file"
                accept=".txt,text/plain"
                class="hidden-input"
                @change="onSingleFileChange"
            />
        </section>

        <!-- 最近文件 -->
        <section v-if="recentOpen" class="recent">
            <h3>{{ t("最近文件") }}</h3>
            <p v-if="recent.length === 0" class="muted">{{ t("暂无最近文件") }}</p>
            <ul>
                <li v-for="file in recent" :key="file.id">
                    <button class="link" @click="openRecent(file)">{{ file.name }}</button>
                    <span class="meta">
                        {{ file.sourceType === "local" ? file.dirName || t("本地") : file.repoName }}
                    </span>
                    <span class="meta">{{ formatTime(file.openedAt) }}</span>
                    <button class="link" @click="removeCached(file)">{{ t("删除") }}</button>
                </li>
            </ul>
        </section>

        <!-- 示例仓库 + GitHub 额度 -->
        <section class="repos">
            <div class="section-head">
                <h3>{{ t("示例") }}</h3>
                <div v-if="rate" class="rate">
                    <span>{{ rate.remaining }} / {{ rate.limit }}</span>
                    <span class="meta">{{ t("重置时间") }}：{{ rateResetText }}</span>
                    <button class="link" @click="refreshRateNow">{{ t("刷新") }}</button>
                </div>
                <button v-else class="link" @click="refreshRateNow">
                    {{ t("刷新") }}
                </button>
            </div>
            <p v-if="rateErrorText" class="warn">{{ rateErrorText }}</p>

            <div class="repo-list">
                <button
                    v-for="repo in repos"
                    :key="repo.id"
                    class="repo-button"
                    :class="{ active: currentRepo?.id === repo.id }"
                    @click="openRepo(repo)"
                >
                    {{ repo.name }}
                </button>
            </div>

            <form class="repo-form" @submit.prevent="submitRepo">
                <input v-model="repoForm.name" :placeholder="t('仓库名称')" />
                <input v-model="repoForm.url" :placeholder="t('仓库地址')" />
                <button type="submit">
                    {{ repoForm.id ? t("保存") : t("添加仓库") }}
                </button>
                <button v-if="repoForm.id" type="button" @click="resetRepoForm">
                    {{ t("取消") }}
                </button>
            </form>

            <ul class="custom-repos">
                <li v-for="repo in githubSettings.customRepos" :key="repo.id">
                    <span class="repo-name">{{ repo.name }}</span>
                    <button class="link" @click="editRepo(repo)">{{ t("编辑") }}</button>
                    <button class="link" @click="deleteRepo(repo.id)">{{ t("删除") }}</button>
                </li>
            </ul>
        </section>

        <!-- 目录树：远程优先，否则本地 -->
        <section class="tree">
            <p v-if="treeWarningText" class="warn">{{ treeWarningText }}</p>
            <template v-if="currentRepo">
                <ResourceTreeNodeView
                    v-for="node in remoteTree"
                    :key="node.key"
                    :node="node"
                    :level="0"
                    @open="onTreeNodeOpen"
                />
            </template>
            <template v-else>
                <ResourceTreeNodeView
                    v-for="node in localTree"
                    :key="node.key"
                    :node="node"
                    :level="0"
                    @open="onTreeNodeOpen"
                />
            </template>
        </section>

        <!-- 文件文本框 + 三个按钮 -->
        <section class="file">
            <div v-if="currentFile" class="file-meta">
                <strong>{{ currentFile.name }}</strong>
                <span class="meta">
                    {{ currentFile.sourceType === "local" ? t("本地") : currentFile.repoName }}
                </span>
                <span class="meta">{{ currentFile.size }} B</span>
                <code v-if="currentFile.sha" class="meta">{{ currentFile.sha }}</code>
            </div>

            <textarea class="file-text" :value="textValue" readonly></textarea>

            <p v-if="status.kind === 'loading'" class="muted">{{ loadingText }}</p>
            <p v-else-if="status.kind === 'error'" class="error">{{ statusErrorText }}</p>
            <p v-else-if="statusWarningText" class="warn">{{ statusWarningText }}</p>

            <div class="actions">
                <button
                    v-for="item in saveButtons"
                    :key="item.action"
                    :class="item.action"
                    :disabled="!item.enabled"
                    :title="disabledReasonText(item.disabledReason)"
                    @click="onSaveAction(item.action)"
                >
                    {{ t(saveButtonLabel(item.action)) }}
                </button>
            </div>

            <p v-if="noticeText" class="notice">{{ noticeText }}</p>
        </section>
    </div>
</template>

<script setup lang="ts">
/**
 * 资源管理器页面：本地文件夹 + GitHub 仓库 + 最近文件。
 *
 * 状态约定（P0 契约 §6）：
 * - `textValue` 存文本框原文，`currentFile` 存当前记录，`status` 只管 UI 状态；
 *   三者分开，解析失败时才能"保留原文 + 保留旧预览"；
 * - 所有打开入口共用 `reqSeq`：每个入口第一行先占号，慢响应不能覆盖新选择；
 * - 按钮启用状态只由 `saveButtons` 算出，模板只绑定 `:disabled`，不写判断链；
 * - emit 的 `text` 是归一化文本（BOM + trim），App.vue 用末尾 33 字符判断蓝图是否被替换。
 */
import { computed, onUnmounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { fromStr } from "@/blueprint/parser";
import ResourceTreeNodeView from "@/components/ResourceTreeNode.vue";
import { createGithubClient } from "@/resources/githubClient";
import {
    createIndexedDbCache,
    createIndexedDbHandleStore,
    localCacheId,
    remoteCacheId,
} from "@/resources/blueprintCache";
import { ResourceError, toResourceError } from "@/resources/errors";
import {
    addCustomRepo,
    allRepos,
    githubSettings,
    removeCustomRepo,
    updateCustomRepo,
} from "@/resources/githubSettings";
import { isTxtFileName, parseRepoUrl } from "@/resources/repoUrl";
import { buildRepoTree } from "@/resources/tree";
import {
    createFolderId,
    ensureFolderPermission,
    forgetFolder,
    isFolderPickerSupported,
    listDirectory,
    pickDirectory,
    queryFolderPermission,
    readLocalTxt,
    readLocalTxtFile,
    resolveFileHandle,
    restoreFolder,
} from "@/resources/localFolder";
import { downloadText, saveTextAs, saveTextToFolder } from "@/resources/localSave";
import {
    DEFAULT_SAVE_FILE_NAME,
    MAX_BLOB_BYTES,
    RATE_LIMIT_THROTTLE_MS,
} from "@/resources/types";
import {
    errorTextKey,
    folderHintTextKey,
    loadingTextKey,
    noticeTextKey,
    saveDisabledTextKey,
    statusWarningTextKey,
} from "@/resources/messages";
import type { FolderHintCode, NoticeCode } from "@/resources/messages";
import type { ResourceErrorCode } from "@/resources/errors";
import type {
    CachedBlueprintFile,
    LocalFolderState,
    OpenBlueprintPayload,
    RateLimitInfo,
    RepoConfig,
    ResourceStatus,
    ResourceTreeNode,
    SaveAction,
    SaveActionState,
    SaveDisabledReason,
    StatusWarningCode,
} from "@/resources/types";

const { t } = useI18n();

const props = defineProps<{
    active: boolean;
    /** App.vue 注入：复用 bpStrLatest()，只在点击处理器里调用 */
    getBlueprintText: () => string;
    /** 轻量存在性判断（!!data），供 saveButtons 使用，避免渲染期序列化 */
    hasBlueprint: () => boolean;
}>();

const emit = defineEmits<{
    (e: "open-blueprint", payload: OpenBlueprintPayload): void;
}>();

const SINGLE_FILE_FOLDER_ID = "single-file";
const NOTICE_DURATION_MS = 4000;

const client = createGithubClient({ getToken: () => githubSettings.token });
const cache = createIndexedDbCache();
const handleStore = createIndexedDbHandleStore();
const pickerSupported = isFolderPickerSupported();

const folder = ref<LocalFolderState | null>(null);
// 本地与远程树统一为 ResourceTreeNode[]，模板共用一套渲染
const localTree = ref<ResourceTreeNode[]>([]);
const remoteTree = ref<ResourceTreeNode[]>([]);
const currentRepo = ref<RepoConfig | null>(null);
/** 仓库树会话缓存：同一仓库重复点击不再请求 Repo + Tree */
const repoTreeCache = new Map<
    string,
    { branch: string; tree: ResourceTreeNode[]; truncated: boolean }
>();
const treeWarning = ref<StatusWarningCode | "">("");
const notice = ref<NoticeCode | "">("");
const recent = ref<CachedBlueprintFile[]>([]);
const recentOpen = ref(false);
const status = ref<ResourceStatus>({ kind: "idle" });
const textValue = ref("");
const currentFile = ref<CachedBlueprintFile | null>(null);
const rate = ref<RateLimitInfo | null>(null);
const rateError = ref<ResourceErrorCode | "">("");
const initialized = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const repoForm = reactive({ id: "", name: "", url: "" });

let reqSeq = 0;
let lastRateAt = 0;
let noticeTimer: number | undefined;

watch(notice, (value) => {
    if (!value) return;
    globalThis.clearTimeout(noticeTimer);
    noticeTimer = globalThis.setTimeout(() => (notice.value = ""), NOTICE_DURATION_MS);
});
onUnmounted(() => globalThis.clearTimeout(noticeTimer));

const repos = computed(() => allRepos());

const isReadOnly = computed(
    () =>
        !!folder.value &&
        folder.value.readPermission === "granted" &&
        folder.value.writePermission !== "granted"
);

const folderHint = computed<FolderHintCode | "">(() => {
    const state = folder.value;
    if (!state) return "";
    if (state.readPermission === "denied") return "FOLDER_PERMISSION_DENIED";
    if (state.writePermission === "denied") return "READ_ONLY_WRITE_DENIED";
    return "";
});

const rateResetText = computed(() =>
    rate.value ? new Date(rate.value.reset * 1000).toLocaleString() : ""
);

// 模板只渲染这些已翻译好的文本：把"码 → 文案"留在脚本里，模板不直接算
const folderHintText = computed(() =>
    folderHint.value ? t(folderHintTextKey(folderHint.value)) : ""
);
const rateErrorText = computed(() =>
    rateError.value ? t(errorTextKey(rateError.value)) : ""
);
const treeWarningText = computed(() =>
    treeWarning.value ? t(statusWarningTextKey(treeWarning.value)) : ""
);
const loadingText = computed(() =>
    status.value.kind === "loading" ? t(loadingTextKey(status.value.message)) : ""
);
const statusErrorText = computed(() =>
    status.value.kind === "error" ? t(errorTextKey(status.value.error.code)) : ""
);
const statusWarningText = computed(() =>
    status.value.kind === "ready" && status.value.warning
        ? t(statusWarningTextKey(status.value.warning))
        : ""
);
const noticeText = computed(() => (notice.value ? t(noticeTextKey(notice.value)) : ""));
const disabledReasonText = (reason?: SaveDisabledReason): string =>
    reason ? t(saveDisabledTextKey(reason)) : "";

watch(
    () => props.active,
    (active) => {
        if (!active) return;
        if (!initialized.value) {
            initialized.value = true;
            void refreshRecent();
            void restoreLocalFolder(); // prompt 显示「重新授权」，denied 提示重选
        }
        void refreshRateLimit();
    },
    { immediate: true }
);

const formatTime = (value: number) => new Date(value).toLocaleString();

const saveButtonLabel = (action: SaveAction): string => {
    if (action === "download") return "下载";
    if (action === "save") return "保存";
    return "另存为";
};

function findNode(
    nodes: ResourceTreeNode[],
    path: string
): ResourceTreeNode | undefined {
    for (const node of nodes) {
        if (node.path === path) return node;
        const hit = node.children ? findNode(node.children, path) : undefined;
        if (hit) return hit;
    }
    return undefined;
}

async function refreshRecent() {
    try {
        recent.value = await cache.list();
    } catch {
        recent.value = [];
    }
}

/** 额度刷新：默认 5 秒节流，手动刷新 force 绕过；失败保留上次数据 */
async function refreshRateLimit(force = false) {
    const now = Date.now();
    if (!force && now - lastRateAt < RATE_LIMIT_THROTTLE_MS) return;
    lastRateAt = now;
    try {
        rate.value = await client.getRateLimit();
        rateError.value = "";
    } catch (e) {
        rateError.value = toResourceError(e).code;
    }
}

const refreshRateNow = () => void refreshRateLimit(true);

// ---------- 统一打开流程 ----------

/**
 * 打开成功后的收尾：写文本框 → 解析 → emit。
 * 解析失败不 emit，保留当前 3D 预览（方案 §3.4 / R11）。
 */
function handleLoadedText(
    text: string,
    file: CachedBlueprintFile,
    warning?: StatusWarningCode
) {
    textValue.value = text;
    currentFile.value = file;
    status.value = { kind: "ready", fileName: file.name, warning };

    const normalized = text.replace(/^\uFEFF/, "").trim();
    try {
        const parsed = fromStr(normalized);
        emit("open-blueprint", { text: normalized, parsed, file });
    } catch (e) {
        status.value = {
            kind: "error",
            error: new ResourceError("PARSE_FAILED", String(e)),
        };
    }
}

async function openRepo(repo: RepoConfig) {
    // 先占号：切换仓库会让在途的 Blob / 本地文件请求失效
    const seq = ++reqSeq;
    currentRepo.value = repo;
    remoteTree.value = [];
    treeWarning.value = "";
    status.value = { kind: "loading", message: "REPO" };

    try {
        const ref = parseRepoUrl(repo.url);
        const cached = repoTreeCache.get(ref.key);
        if (cached) {
            remoteTree.value = cached.tree;
            treeWarning.value = cached.truncated ? "TREE_TRUNCATED" : "";
            status.value = { kind: "idle" };
            return;
        }

        const info = await client.getRepo(ref);
        if (seq !== reqSeq) return;
        const { entries, truncated } = await client.getTree(ref, info.defaultBranch, true);
        if (seq !== reqSeq) return;

        const tree = buildRepoTree(entries);
        repoTreeCache.set(ref.key, { branch: info.defaultBranch, tree, truncated });
        remoteTree.value = tree;
        treeWarning.value = truncated ? "TREE_TRUNCATED" : "";
        status.value = { kind: "idle" };
        void refreshRateLimit();
    } catch (e) {
        if (seq !== reqSeq) return;
        remoteTree.value = [];
        treeWarning.value = "";
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function openRemoteFile(node: ResourceTreeNode, repo: RepoConfig) {
    const seq = ++reqSeq;
    if (!node.sha || !isTxtFileName(node.name)) {
        status.value = { kind: "error", error: new ResourceError("INVALID_FILE") };
        return;
    }
    // Trees API 已返回 size：超限直接失败，不消耗 Blob 额度
    if (node.size !== undefined && node.size > MAX_BLOB_BYTES) {
        status.value = { kind: "error", error: new ResourceError("FILE_TOO_LARGE") };
        return;
    }

    status.value = { kind: "loading", message: "FILE" };
    try {
        const ref = parseRepoUrl(repo.url);
        const blob = await client.getBlobText(ref, node.sha);
        if (seq !== reqSeq) return;

        const record: CachedBlueprintFile = {
            id: remoteCacheId(ref.key, node.path),
            name: node.name,
            path: node.path,
            text: blob.text,
            sourceType: "github",
            size: blob.size,
            cachedAt: Date.now(),
            openedAt: Date.now(),
            repoKey: ref.key,
            repoName: repo.name,
            repoUrl: ref.htmlUrl,
            sha: blob.sha,
        };
        let warning: StatusWarningCode | undefined;
        try {
            await cache.put(record);
            await refreshRecent();
        } catch {
            warning = "CACHE_WRITE_FAILED";
        }
        if (seq !== reqSeq) return;
        handleLoadedText(blob.text, record, warning);
        void refreshRateLimit();
    } catch (e) {
        if (seq !== reqSeq) return;
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function openLocalFile(node: ResourceTreeNode) {
    const seq = ++reqSeq;
    const state = folder.value;
    if (!state || state.readPermission !== "granted" || !isTxtFileName(node.name)) {
        status.value = { kind: "error", error: new ResourceError("INVALID_FILE") };
        return;
    }

    status.value = { kind: "loading", message: "FILE" };
    try {
        const handle = await resolveFileHandle(state.handle, node.path);
        // readLocalTxt 内部再校验扩展名与大小上限
        const { text, size } = await readLocalTxt(handle);
        if (seq !== reqSeq) return;

        const record: CachedBlueprintFile = {
            // 缓存 ID 用 folderId，同名目录不会串记录
            id: localCacheId(state.folderId, node.path),
            name: node.name,
            path: node.path,
            text,
            sourceType: "local",
            size,
            cachedAt: Date.now(),
            openedAt: Date.now(),
            folderId: state.folderId,
            dirName: state.name,
        };
        let warning: StatusWarningCode | undefined;
        try {
            await cache.put(record);
            await refreshRecent();
        } catch {
            warning = "CACHE_WRITE_FAILED";
        }
        if (seq !== reqSeq) return;
        handleLoadedText(text, record, warning);
        const treeNode = findNode(localTree.value, node.path);
        if (treeNode) treeNode.size = size;
    } catch (e) {
        if (seq !== reqSeq) return;
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

/** 单文件降级：没有目录句柄，currentFile 不带 folderId → 保存按钮按「用户输入」处理 */
async function onSingleFileChange(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ""; // 允许重复选择同一个文件
    if (!file) return;

    const seq = ++reqSeq;
    status.value = { kind: "loading", message: "FILE" };
    try {
        const { text, size } = await readLocalTxtFile(file);
        if (seq !== reqSeq) return;

        const record: CachedBlueprintFile = {
            id: localCacheId(SINGLE_FILE_FOLDER_ID, file.name),
            name: file.name,
            path: file.name,
            text,
            sourceType: "local",
            size,
            cachedAt: Date.now(),
            openedAt: Date.now(),
        };
        let warning: StatusWarningCode | undefined;
        try {
            await cache.put(record);
            await refreshRecent();
        } catch {
            warning = "CACHE_WRITE_FAILED";
        }
        if (seq !== reqSeq) return;
        handleLoadedText(text, record, warning);
    } catch (e) {
        if (seq !== reqSeq) return;
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function openRecent(file: CachedBlueprintFile) {
    const seq = ++reqSeq;
    status.value = { kind: "loading", message: "FILE" };
    try {
        const record = await cache.get(file.id);
        if (seq !== reqSeq) return;
        if (!record) throw new ResourceError("CACHE_UNAVAILABLE", "MISSING");

        record.openedAt = Date.now();
        let warning: StatusWarningCode | undefined;
        try {
            await cache.put(record);
            await refreshRecent();
        } catch {
            warning = "CACHE_WRITE_FAILED";
        }
        if (seq !== reqSeq) return;
        handleLoadedText(record.text, record, warning);
    } catch (e) {
        if (seq !== reqSeq) return;
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function removeCached(file: CachedBlueprintFile) {
    try {
        await cache.remove(file.id);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
        return;
    }
    await refreshRecent();

    if (currentFile.value?.id === file.id) {
        // 文本框保留原文，仅提示缓存已删除；currentFile 清空避免误判保存目标
        currentFile.value = null;
        status.value = { kind: "ready", fileName: file.name, warning: "CACHE_DELETED" };
    }
}

// ---------- 本地目录 ----------

async function loadLocalTree(dir: FileSystemDirectoryHandle) {
    try {
        localTree.value = await listDirectory(dir);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function restoreLocalFolder() {
    const state = await restoreFolder(handleStore).catch(() => null);
    if (!state) return;
    folder.value = state;

    if (state.readPermission === "denied") {
        // requestPermission 在 denied 下不会弹窗，由 UI 引导重新选择
        localTree.value = [];
        return;
    }
    if (state.readPermission === "prompt") {
        // 等用户点「重新授权」，不自动弹窗（浏览器要求用户手势）
        return;
    }
    await loadLocalTree(state.handle);
}

async function openFolder() {
    if (!pickerSupported) {
        fileInput.value?.click();
        return;
    }

    let dir: FileSystemDirectoryHandle | null;
    try {
        dir = await pickDirectory(); // 只拿读权限
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
        return;
    }
    if (!dir) return; // 用户取消：静默

    let permissions: { read: LocalFolderState["readPermission"]; write: LocalFolderState["writePermission"] };
    try {
        permissions = await queryFolderPermission(dir);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
        return;
    }

    // 切回本地目录：清掉远程选择，模板按 currentRepo 决定渲染哪棵树
    currentRepo.value = null;
    remoteTree.value = [];
    treeWarning.value = "";

    const folderId = createFolderId();
    folder.value = {
        folderId,
        handle: dir,
        name: dir.name,
        readPermission: permissions.read,
        writePermission: permissions.write,
        restored: false,
    };
    // 句柄持久化失败不阻断浏览，下次刷新重选即可
    await handleStore.put(folderId, dir).catch(() => undefined);
    await loadLocalTree(dir);
}

async function reauthorizeFolder() {
    const state = folder.value;
    if (!state || state.readPermission === "denied") return;
    try {
        // 写权限还能申请时一并请求 readwrite，省掉用户再点一次「保存」
        const mode = state.writePermission === "prompt" ? "readwrite" : "read";
        await ensureFolderPermission(state.handle, mode);
        const { read, write } = await queryFolderPermission(state.handle);
        folder.value = { ...state, readPermission: read, writePermission: write };
        await loadLocalTree(state.handle);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function forgetLocalFolder() {
    await forgetFolder(handleStore).catch(() => undefined);
    folder.value = null;
    localTree.value = [];
}

// ---------- 保存按钮矩阵 ----------

/**
 * 三个按钮始终渲染，启用状态由「目录状态 × 当前文件来源」算出（方案 §5.8）。
 * 注意这里只用 `hasBlueprint()`，不调 `getBlueprintText()`：后者在 codeExpired
 * 时会序列化整份蓝图，放进 computed 等于把序列化塞进渲染路径。
 */
const saveButtons = computed<SaveActionState[]>(() => {
    const hasText = props.hasBlueprint();
    const state = folder.value;
    const file = currentFile.value;

    const hasFolder = !!state && state.readPermission === "granted";
    const writeDenied = !!state && state.writePermission === "denied";
    const writeReady = hasFolder && !writeDenied;

    const localFile =
        hasFolder &&
        !!file &&
        file.sourceType === "local" &&
        !!file.folderId &&
        !!file.path &&
        file.folderId === state!.folderId;
    const remoteFile = !!file && file.sourceType === "github";
    // 无 currentFile，或本地单文件降级（没有目录内 folderId），都按「用户输入」处理
    const userInput = !file || (file.sourceType === "local" && !file.folderId);

    const saveEnabled = hasText && writeReady && (localFile || userInput);
    const saveAsEnabled = hasText && writeReady;

    let saveReason: SaveDisabledReason | undefined;
    if (!hasText) saveReason = "NO_BLUEPRINT";
    // 句柄还在但读权限待授权/已被拒：写同样不可用，用 WRITE_DENIED 比 NO_FOLDER 准确
    else if (!state) saveReason = "NO_FOLDER";
    else if (!hasFolder || writeDenied) saveReason = "WRITE_DENIED";
    else if (remoteFile) saveReason = "REMOTE_NO_PATH";
    else if (!saveEnabled) saveReason = "NO_WRITABLE_HANDLE";

    let saveAsReason: SaveDisabledReason | undefined;
    if (!hasText) saveAsReason = "NO_BLUEPRINT";
    else if (!state) saveAsReason = "NO_FOLDER";
    else if (!hasFolder || writeDenied) saveAsReason = "WRITE_DENIED";

    return [
        {
            action: "download",
            enabled: hasText,
            requiresWritePermission: false,
            disabledReason: hasText ? undefined : "NO_BLUEPRINT",
        },
        {
            action: "save",
            enabled: saveEnabled,
            requiresWritePermission: true,
            disabledReason: saveReason,
        },
        {
            action: "saveAs",
            enabled: saveAsEnabled,
            requiresWritePermission: true,
            disabledReason: saveAsReason,
        },
    ];
});

const saveFileName = () => currentFile.value?.name || DEFAULT_SAVE_FILE_NAME;

const onTreeNodeOpen = (node: ResourceTreeNode) => {
    if (node.kind !== "file" || !node.openable) return;
    if (currentRepo.value) void openRemoteFile(node, currentRepo.value);
    else void openLocalFile(node);
};

// ---------- 写入 ----------

/** 写权限闸门：必须在点击手势内先调用，denied 时不再发无效授权请求 */
async function ensureFolderWritable(): Promise<LocalFolderState> {
    const state = folder.value;
    if (!state || state.readPermission !== "granted") {
        throw new ResourceError("PERMISSION_DENIED", "read");
    }
    if (state.writePermission === "granted") return state;

    try {
        await ensureFolderPermission(state.handle, "readwrite");
    } catch (e) {
        // 被拒后把最新权限同步回状态，按钮立即置灰并给出「重新选择文件夹」提示
        const latest = await queryFolderPermission(state.handle).catch(() => null);
        if (latest) folder.value = { ...state, ...latest };
        throw e;
    }

    const { read, write } = await queryFolderPermission(state.handle);
    const next: LocalFolderState = {
        ...state,
        readPermission: read,
        writePermission: write,
    };
    folder.value = next;
    if (write !== "granted") {
        throw new ResourceError("PERMISSION_DENIED", "readwrite");
    }
    return next;
}

function onDownload() {
    try {
        downloadText(props.getBlueprintText(), saveFileName());
        notice.value = "DOWNLOADED";
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function onSave() {
    const text = props.getBlueprintText();
    if (!text) return;

    try {
        const state = await ensureFolderWritable();
        const file = currentFile.value;
        const isLocalFile =
            !!file &&
            file.sourceType === "local" &&
            !!file.path &&
            !!file.folderId &&
            file.folderId === state.folderId;

        if (isLocalFile) {
            // 本地目录文件：覆盖原相对路径
            const { size } = await saveTextToFolder(state.handle, file!.path, text);
            textValue.value = text;
            const next: CachedBlueprintFile = {
                ...file!,
                text,
                size,
                cachedAt: Date.now(),
            };
            currentFile.value = next;
            await cache.put(next).catch(() => undefined);
            await refreshRecent();
            const node = findNode(localTree.value, file!.path);
            if (node) node.size = size;
            notice.value = "SAVED";
            return;
        }

        if (file?.sourceType === "github") {
            // 远程文件没有可覆盖的原路径，按钮本应已置灰
            throw new ResourceError("NO_WRITABLE_HANDLE", "remote");
        }

        // 用户输入 / 单文件降级：在目录根自动命名创建
        const preferredPath = file?.name || DEFAULT_SAVE_FILE_NAME;
        const { path, size } = await saveTextAs(state.handle, preferredPath, text);
        const name = path.split("/").filter(Boolean).pop() ?? DEFAULT_SAVE_FILE_NAME;
        const record: CachedBlueprintFile = {
            id: localCacheId(state.folderId, path),
            name,
            path,
            text,
            sourceType: "local",
            size,
            cachedAt: Date.now(),
            openedAt: Date.now(),
            folderId: state.folderId,
            dirName: state.name,
        };
        textValue.value = text;
        currentFile.value = record;
        await cache.put(record).catch(() => undefined);
        await refreshRecent();
        notice.value = "SAVED";
    } catch (e) {
        // 失败不动缓存、不动预览、不破坏原文件
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function onSaveAs() {
    const text = props.getBlueprintText();
    if (!text) return;

    try {
        const state = await ensureFolderWritable();
        const file = currentFile.value;

        let preferredPath: string;
        if (
            file?.sourceType === "local" &&
            file.path &&
            file.folderId === state.folderId
        ) {
            // 本地文件：在原目录生成副本
            preferredPath = file.path;
        } else if (file?.sourceType === "github") {
            preferredPath = file.name;
        } else {
            preferredPath = file?.name || DEFAULT_SAVE_FILE_NAME;
        }

        const { path, size } = await saveTextAs(state.handle, preferredPath, text);
        // 另存为是导出副本，不改 currentFile；仅在树里已有同名节点时同步大小
        const node = findNode(localTree.value, path);
        if (node) node.size = size;
        notice.value = "SAVED_AS";
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

const onSaveAction = (action: SaveAction) => {
    if (action === "download") onDownload();
    else if (action === "save") void onSave();
    else void onSaveAs();
};

// ---------- 自定义仓库表单 ----------

function resetRepoForm() {
    repoForm.id = "";
    repoForm.name = "";
    repoForm.url = "";
}

function submitRepo() {
    try {
        if (repoForm.id) {
            updateCustomRepo(repoForm.id, { name: repoForm.name, url: repoForm.url });
        } else {
            addCustomRepo({ name: repoForm.name, url: repoForm.url });
        }
        resetRepoForm();
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

function editRepo(repo: RepoConfig) {
    if (repo.builtin) return; // 内置仓库只读
    repoForm.id = repo.id;
    repoForm.name = repo.name;
    repoForm.url = repo.url;
}

function deleteRepo(id: string) {
    try {
        removeCustomRepo(id);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}
</script>

<style lang="scss" scoped>
.resource-panel {
    padding-bottom: 12px;

    h2 {
        font-size: 1.05rem;
        margin: 8px 0;
    }

    h3 {
        font-size: 0.95rem;
        margin: 8px 0 4px;
    }
}

.muted {
    color: #ffffff99;
    margin: 2px 0;
}

.meta {
    color: #ffffff88;
    font-size: 0.8rem;
}

.warn {
    color: #ffd479;
    margin: 4px 0;
    font-size: 0.85rem;
}

.error {
    color: #ff8a8a;
    margin: 4px 0;
    font-size: 0.85rem;
}

.notice {
    color: #7fd67f;
    margin: 4px 0;
    font-size: 0.85rem;
}

.folder-card,
.recent,
.repos,
.tree,
.file {
    margin: 10px 0;
}

.folder-title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
}

.folder-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.badge {
    flex: none;
    padding: 0 6px;
    border-radius: 3px;
    background: #ffffff1f;
    color: #ffffffb3;
    font-size: 0.75rem;
}

button {
    font: inherit;
    color: inherit;
    background: #ffffff14;
    border: 1px solid #ffffff26;
    border-radius: 3px;
    padding: 4px 8px;
    cursor: pointer;

    &:hover:not(:disabled) {
        background: #ffffff26;
    }

    &:disabled {
        opacity: 0.4;
        cursor: default;
    }
}

button.wide {
    display: block;
    width: 100%;
    margin: 4px 0;
    padding: 6px 8px;
}

button.link {
    background: transparent;
    border: none;
    padding: 0 4px;
    color: #8cc4ff;
    text-decoration: underline;
}

.hidden-input {
    display: none;
}

.recent ul,
.custom-repos {
    list-style: none;
    margin: 0;
    padding: 0;

    li {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 2px 0;
        min-width: 0;
    }

    .repo-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
}

.section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
}

.rate {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8rem;
}

.repo-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 6px 0;
}

.repo-button.active {
    border-color: #64a0dc;
    background: #64a0dc33;
}

.repo-form {
    display: grid;
    grid-template-columns: 1fr 1.6fr auto auto;
    gap: 4px;
    margin: 6px 0;

    input {
        min-width: 0;
        padding: 4px 6px;
        border: 1px solid #ffffff26;
        border-radius: 3px;
        background: #00000066;
        color: inherit;
        font: inherit;
    }
}

.tree {
    max-height: 32vh;
    overflow-y: auto;
}

.file-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 4px;
}

.file-text {
    width: 100%;
    box-sizing: border-box;
    min-height: 160px;
    max-height: 40vh;
    padding: 6px;
    border: 1px solid #ffffff26;
    border-radius: 3px;
    background: #00000066;
    color: inherit;
    font-family: monospace;
    font-size: 0.78rem;
    resize: vertical;
}

.actions {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    margin-top: 6px;

    button.save {
        border-color: #64a0dc;
        background: #64a0dc55;
    }
}
</style>

<i18n>
{
    "zh": {
        "资源管理器": "资源管理器",
        "无打开的文件夹": "无打开的文件夹",
        "尚未打开文件夹。": "尚未打开文件夹。",
        "打开文件夹": "打开文件夹",
        "打开单个 .txt 文件": "打开单个 .txt 文件",
        "打开最近的文件": "打开最近的文件",
        "最近文件": "最近文件",
        "暂无最近文件": "暂无最近文件",
        "删除": "删除",
        "示例": "示例",
        "刷新": "刷新",
        "重置时间": "重置时间",
        "仓库名称": "仓库名称",
        "仓库地址": "仓库地址",
        "添加仓库": "添加仓库",
        "下载": "下载",
        "保存": "保存",
        "另存为": "另存为",
        "取消": "取消",
        "编辑": "编辑",
        "本地": "本地",
        "只读模式": "只读模式",
        "重新授权": "重新授权",
        "忘记这个文件夹": "忘记这个文件夹",
        "当前浏览器不支持文件夹访问": "当前浏览器不支持文件夹访问",
        "仓库地址无效，仅支持 GitHub 仓库": "仓库地址无效，仅支持 GitHub 仓库",
        "仅支持 .txt 文件": "仅支持 .txt 文件",
        "网络请求失败": "网络请求失败",
        "Token 无效或已过期": "Token 无效或已过期",
        "没有访问权限": "没有访问权限",
        "仓库或文件不存在": "仓库或文件不存在",
        "GitHub API 额度已用尽": "GitHub API 额度已用尽",
        "仓库过大，目录结构不完整": "仓库过大，目录结构不完整",
        "文件内容为空": "文件内容为空",
        "文件过大，已停止读取": "文件过大，已停止读取",
        "文件内容无法解码": "文件内容无法解码",
        "蓝图解析失败": "蓝图解析失败",
        "本地缓存不可用": "本地缓存不可用",
        "缓存写入失败，本次仍可打开": "缓存写入失败，本次仍可打开",
        "未获得文件夹权限": "未获得文件夹权限",
        "当前文件不在已授权目录中，无法直接保存": "当前文件不在已授权目录中，无法直接保存",
        "文件夹句柄已失效，请重新选择文件夹": "文件夹句柄已失效，请重新选择文件夹",
        "写入文件失败": "写入文件失败",
        "GitHub 返回了无法识别的数据": "GitHub 返回了无法识别的数据",
        "当前没有可保存的蓝图文本": "当前没有可保存的蓝图文本",
        "未打开文件夹，无法保存": "未打开文件夹，无法保存",
        "远程文件没有可覆盖的原路径": "远程文件没有可覆盖的原路径",
        "文件没有可写的目录路径": "文件没有可写的目录路径",
        "当前为只读模式，如需保存请重新选择文件夹": "当前为只读模式，如需保存请重新选择文件夹",
        "权限已被拒绝，请重新选择文件夹": "权限已被拒绝，请重新选择文件夹",
        "已保存": "已保存",
        "已另存为": "已另存为",
        "已下载": "已下载",
        "缓存已删除": "缓存已删除",
        "Token 已保存": "Token 已保存",
        "Token 已清除": "Token 已清除",
        "Token 保存失败": "Token 保存失败",
        "请输入 Token": "请输入 Token",
        "读取仓库…": "读取仓库…",
        "读取中…": "读取中…"
    },
    "en": {
        "资源管理器": "Resource Explorer",
        "无打开的文件夹": "No folder open",
        "尚未打开文件夹。": "No folder has been opened yet.",
        "打开文件夹": "Open Folder",
        "打开单个 .txt 文件": "Open a .txt file",
        "打开最近的文件": "Open Recent",
        "最近文件": "Recent Files",
        "暂无最近文件": "No recent files",
        "删除": "Delete",
        "示例": "Examples",
        "刷新": "Refresh",
        "重置时间": "Reset time",
        "仓库名称": "Repository Name",
        "仓库地址": "Repository URL",
        "添加仓库": "Add Repository",
        "下载": "Download",
        "保存": "Save",
        "另存为": "Save As",
        "取消": "Cancel",
        "编辑": "Edit",
        "本地": "Local",
        "只读模式": "Read-only mode",
        "重新授权": "Re-authorize",
        "忘记这个文件夹": "Forget this folder",
        "当前浏览器不支持文件夹访问": "This browser does not support folder access",
        "仓库地址无效，仅支持 GitHub 仓库": "Invalid repository URL; GitHub only",
        "仅支持 .txt 文件": "Only .txt files are supported",
        "网络请求失败": "Network request failed",
        "Token 无效或已过期": "Token is invalid or expired",
        "没有访问权限": "No access permission",
        "仓库或文件不存在": "Repository or file not found",
        "GitHub API 额度已用尽": "GitHub API rate limit reached",
        "仓库过大，目录结构不完整": "Repository is too large; the tree is incomplete",
        "文件内容为空": "File is empty",
        "文件过大，已停止读取": "File is too large and was not read",
        "文件内容无法解码": "File content could not be decoded",
        "蓝图解析失败": "Blueprint parse failed",
        "本地缓存不可用": "Local cache unavailable",
        "缓存写入失败，本次仍可打开": "Cache write failed; this file can still be opened",
        "未获得文件夹权限": "Folder permission was not granted",
        "当前文件不在已授权目录中，无法直接保存": "This file is outside the authorized folder and cannot be saved in place",
        "文件夹句柄已失效，请重新选择文件夹": "The folder handle is no longer valid; select the folder again",
        "写入文件失败": "Failed to write the file",
        "GitHub 返回了无法识别的数据": "GitHub returned an unrecognized response",
        "当前没有可保存的蓝图文本": "No blueprint text to save",
        "未打开文件夹，无法保存": "No folder is open; cannot save",
        "远程文件没有可覆盖的原路径": "Remote files have no original path to overwrite",
        "文件没有可写的目录路径": "This file has no writable folder path",
        "当前为只读模式，如需保存请重新选择文件夹": "Read-only mode; reselect the folder to enable saving",
        "权限已被拒绝，请重新选择文件夹": "Folder permission was denied; select the folder again",
        "已保存": "Saved",
        "已另存为": "Saved as",
        "已下载": "Downloaded",
        "缓存已删除": "Cache deleted",
        "Token 已保存": "Token saved",
        "Token 已清除": "Token cleared",
        "Token 保存失败": "Failed to save the token",
        "请输入 Token": "Enter a token",
        "读取仓库…": "Loading repository…",
        "读取中…": "Loading…"
    }
}
</i18n>
