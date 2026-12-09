<template>
    <div class="resource-panel">
        <!-- 吸顶区：标题、按钮、状态与当前文件固定，下面的列表在它下方滚动 -->
        <div class="panel-sticky">
        <h2>{{ t("资源管理器") }}</h2>

        <!-- 顶部操作区：保存 / 另存 / 下载，始终渲染，按 saveButtons 置灰 -->
        <div class="actions">
            <button
                v-for="item in topButtons"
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
        <p v-if="status.kind === 'loading'" class="muted">{{ loadingText }}</p>
        <p v-else-if="status.kind === 'error'" class="error">{{ statusErrorText }}</p>
        <p v-else-if="statusWarningText" class="warn">{{ statusWarningText }}</p>

        <!-- 当前文件：名称 / 来源 / 大小 / SHA；有草稿时在名称旁显示未保存标记 -->
        <p v-if="currentFile" class="file-meta">
            <strong>{{ currentFile.name }}</strong>
            <span class="meta">
                {{ currentFile.sourceType === "local" ? t("本地") : currentFile.repoName }}
            </span>
            <span class="meta">{{ currentFile.size }} B</span>
            <code v-if="currentFile.sha" class="meta">{{ currentFile.sha }}</code>
            <span v-if="draftIds.has(currentFile.id)" class="dot" :title="t('未保存')">●</span>
        </p>
        </div>

        <!-- 分区一：最近打开的文件；标题右侧是保存全部 / 取消保存全部 -->
        <section class="block">
            <div class="block-head">
                <button class="fold" @click="recentOpen = !recentOpen">
                    <span class="chevron">{{ recentOpen ? "▾" : "▸" }}</span>
                    <span class="block-title">{{ t("最近打开的文件") }}</span>
                </button>
                <div class="head-tools">
                    <button
                        class="icon-btn"
                        :title="t('保存全部')"
                        :disabled="draftIds.size === 0"
                        @click="saveAllDrafts"
                    >
                        ⤓
                    </button>
                    <button
                        class="icon-btn"
                        :title="t('取消保存全部')"
                        :disabled="draftIds.size === 0"
                        @click="discardAllDrafts"
                    >
                        ↺
                    </button>
                </div>
            </div>
            <template v-if="recentOpen">
                <p v-if="saveAllFailuresText" class="warn">{{ saveAllFailuresText }}</p>
                <p v-if="recent.length === 0" class="muted indent">{{ t("暂无最近文件") }}</p>
                <ul class="item-list">
                    <li v-for="file in recent" :key="file.id" :title="formatTime(file.openedAt)">
                        <span class="file-icon">≡</span>
                        <button class="row-label" @click="openRecent(file)">{{ file.name }}</button>
                        <span class="meta ellipsis">
                            {{ file.sourceType === "local" ? file.dirName || t("本地") : file.repoName }}
                        </span>
                        <span v-if="draftIds.has(file.id)" class="dot" :title="t('未保存')">●</span>
                        <button
                            class="row-action"
                            :title="t('删除')"
                            @click="requestRemoveCached(file)"
                        >
                            ×
                        </button>
                    </li>
                </ul>
            </template>
        </section>

        <!-- 分区二：本地目录，标题右侧是读写状态与新增 / 折叠 / 展开 -->
        <section class="block">
            <div class="block-head">
                <button class="fold" @click="localOpen = !localOpen">
                    <span class="chevron">{{ localOpen ? "▾" : "▸" }}</span>
                    <span class="block-title">
                        {{ t("本地目录") }}<template v-if="folder">：{{ folder.name }}</template>
                    </span>
                </button>
                <div v-if="folder" class="head-tools">
                    <span class="badge">{{ folder.writePermission === "granted" ? t("读写") : t("只读") }}</span>
                    <button
                        class="icon-btn"
                        :title="t('新增文件夹')"
                        :disabled="folder.writePermission === 'denied'"
                        @click="openNewFolderDialog"
                    >
                        ＋
                    </button>
                    <button class="icon-btn" :title="t('全部折叠')" :disabled="!localTree.length" @click="collapseAll">
                        ⊟
                    </button>
                    <button class="icon-btn" :title="t('全部展开')" :disabled="!localTree.length" @click="expandAll">
                        ⊞
                    </button>
                </div>
            </div>

            <template v-if="localOpen">
                <template v-if="!folder">
                    <p class="muted indent">{{ t("无打开的文件夹") }}</p>
                    <p class="muted indent">{{ t("尚未打开文件夹。") }}</p>
                </template>
                <template v-else>
                    <p v-if="folderHintText" class="warn indent">{{ folderHintText }}</p>
                    <div class="indent-row">
                        <button
                            v-if="folder.readPermission === 'prompt'"
                            class="text-btn"
                            @click="reauthorizeFolder"
                        >
                            {{ t("重新授权") }}
                        </button>
                        <button
                            v-else-if="folder.readPermission === 'granted'"
                            class="text-btn muted-text"
                            @click="forgetLocalFolder"
                        >
                            {{ t("忘记这个文件夹") }}
                        </button>
                    </div>
                </template>

                <ResourceTreeNodeView
                    v-for="node in localTree"
                    :key="node.key"
                    :node="node"
                    :level="0"
                    :expanded-keys="expandedKeys"
                    :loading-keys="loadingKeys"
                    :truncated-keys="truncatedKeys"
                    :selected-key="selectedKey"
                    @toggle="onToggleNode"
                    @select="onSelectNode"
                    @open="onLocalNodeOpen"
                    @contextmenu="onLocalContextMenu"
                />

                <p v-if="!pickerSupported" class="warn indent">
                    {{ t("当前浏览器不支持文件夹访问") }}
                </p>
                <div class="indent-row">
                    <button class="text-btn" @click="openFolder">
                        {{ pickerSupported ? t("打开文件夹") : t("打开单个 .txt 文件") }}
                    </button>
                    <button class="text-btn" @click="recentOpen = true">
                        {{ t("打开最近的文件") }}（{{ recent.length }}）
                    </button>
                </div>
                <input
                    ref="fileInput"
                    type="file"
                    accept=".txt,text/plain"
                    class="hidden-input"
                    @change="onSingleFileChange"
                />
            </template>
        </section>

        <!-- 分区三：远程仓库；使用量置顶，每个仓库行下可展开自己的目录树 -->
        <section class="block">
            <div class="block-head">
                <button class="fold" @click="remoteOpen = !remoteOpen">
                    <span class="chevron">{{ remoteOpen ? "▾" : "▸" }}</span>
                    <span class="block-title">{{ t("远程仓库") }}</span>
                </button>
            </div>

            <template v-if="remoteOpen">
                <div class="rate indent-row">
                    <span v-if="rate" class="rate-text">
                        {{ rate.remaining }} / {{ rate.limit }}
                    </span>
                    <span v-if="rate" class="meta">{{ t("重置时间") }} {{ rateResetText }}</span>
                    <span v-if="rate" class="meta">{{ t("最后更新") }} {{ rateUpdatedText }}</span>
                    <button class="icon-btn" :disabled="rateLoading" :title="t('刷新')" @click="refreshRateNow">
                        {{ rateLoading ? "…" : "⟳" }}
                    </button>
                </div>
                <p v-if="rateErrorText" class="warn indent">{{ rateErrorText }}</p>

                <ul class="repo-list">
                    <li v-for="repo in repos" :key="repo.id" class="repo-item">
                        <div
                            class="repo-row"
                            :class="{ active: currentRepo?.id === repo.id }"
                            @click="onRepoClick(repo)"
                            @dblclick="onRepoDblClick(repo)"
                        >
                            <button
                                class="chevron-btn"
                                :title="isRepoOpen(repo) ? t('收起') : t('展开')"
                                @click.stop="toggleRepo(repo)"
                            >
                                {{ isRepoOpen(repo) ? "▾" : "▸" }}
                            </button>
                            <span class="repo-name" :class="{ disconnected: !isConnected(repo) }">
                                {{ repo.name }}
                            </span>
                            <span v-if="isConnected(repo)" class="connected" :title="t('已连接')">●</span>
                            <span class="row-actions">
                                <button
                                    v-if="currentRepo?.id === repo.id"
                                    class="row-action"
                                    @click.stop="connectRepo(repo)"
                                >
                                    {{ isConnected(repo) ? t("刷新") : t("连接") }}
                                </button>
                                <button class="row-action" @click.stop="editRepo(repo)">{{ t("编辑") }}</button>
                                <button class="row-action" @click.stop="deleteRepo(repo)">{{ t("删除") }}</button>
                            </span>
                        </div>

                        <p v-if="repoWarningText(repo)" class="warn indent">{{ repoWarningText(repo) }}</p>

                        <template v-if="isConnected(repo) && isRepoOpen(repo)">
                            <ResourceTreeNodeView
                                v-for="node in repoTreeOf(repo)"
                                :key="node.key"
                                :node="node"
                                :level="1"
                                :expanded-keys="expandedKeys"
                                :loading-keys="loadingKeys"
                                :truncated-keys="truncatedKeys"
                                :selected-key="selectedKey"
                                @toggle="onToggleNode"
                                @select="onSelectNode"
                                @open="(target: ResourceTreeNode) => onRepoNodeOpen(repo, target)"
                                @contextmenu="(payload) => onRepoContextMenu(repo, payload)"
                            />
                        </template>
                    </li>
                </ul>

                <div class="indent-row">
                    <button class="text-btn" @click="toggleRepoForm">
                        ＋ {{ t("新增远程仓库") }}
                    </button>
                </div>
                <form v-if="repoFormOpen" class="repo-form" @submit.prevent="submitRepo">
                    <input v-model="repoForm.name" :placeholder="t('仓库名称')" />
                    <input v-model="repoForm.url" :placeholder="t('仓库地址')" />
                    <button type="submit">
                        {{ repoForm.id ? t("保存") : t("添加仓库") }}
                    </button>
                    <button type="button" @click="resetRepoForm">{{ t("取消") }}</button>
                    <button v-if="exampleHidden" type="button" class="text-btn wide-link" @click="fillExample">
                        {{ t("填入示例") }}
                    </button>
                </form>
            </template>
        </section>

        <!-- 打开文件的覆盖式加载层：L1–L4 显示步骤，失败时原位显示红字并 2 秒后消失 -->
        <div
            v-if="opening || overlayFailure"
            class="load-overlay"
            :class="{ failed: !!overlayFailure }"
            role="status"
            aria-live="polite"
        >
            <div class="load-box">
                <template v-if="overlayFailure">
                    <p class="load-error" role="alert">{{ failureText }}</p>
                </template>
                <template v-else>
                    <div class="loader-grid" aria-hidden="true">
                        <span
                            v-for="i in 9"
                            :key="i"
                            class="loader-block"
                            :style="{ animationDelay: loaderDelay(i) }"
                        ></span>
                    </div>
                    <p class="load-text">{{ openingText }}</p>
                </template>
            </div>
        </div>

        <!-- 右键菜单：本地 .txt 为命名 / 复制 / 删除，远程 .txt 只能复制路径（V2.4 D19） -->
        <div v-if="ctxMenu" class="overlay transparent" @click="ctxMenu = null" @contextmenu.prevent="ctxMenu = null">
            <ul class="ctx-menu" :style="{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }" @click.stop>
                <li v-for="item in contextItems" :key="item.id">
                    <button class="ctx-item" @click="onCtxAction(item.id)">{{ t(item.label) }}</button>
                </li>
            </ul>
        </div>

        <!-- 页面内弹窗：未保存提示（D9）、删除确认、命名与新增文件夹输入 -->
        <div v-if="dialog" class="overlay" @click.self="dialog = null">
            <div class="dialog" role="dialog" aria-modal="true">
                <p>{{ dialogMessage }}</p>
                <input
                    v-if="dialogNeedsInput"
                    v-model="dialogInput"
                    class="dialog-input"
                    @keydown.enter.prevent="onDialogButton('confirm')"
                />
                <div class="dialog-actions">
                    <button
                        v-for="button in dialogButtons"
                        :key="button.id"
                        :class="{ primary: button.primary }"
                        @click="onDialogButton(button.id)"
                    >
                        {{ t(button.label) }}
                    </button>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
/**
 * 资源管理器页面：最近文件 / 本地目录 / 远程仓库三个分区，外加草稿。
 *
 * 状态约定（P0 契约 §6）：
 * - `currentFile` 存当前记录（原文在缓存里），`status` 只管 UI 状态；解析失败时不切换 `currentFile`，
 *   避免「旧预览 + 新记录」组合导致保存把旧蓝图写进新文件；
 * - 所有打开入口共用 `reqSeq`：每个入口第一行先占号，慢响应不能覆盖新选择；
 * - 按钮启用状态只由 `saveButtons` 算出，模板只绑定 `:disabled`，不写判断链；
 * - emit 的 `text` 是归一化文本（BOM + trim），App.vue 用末尾 33 字符判断蓝图是否被替换。
 *
 * 草稿（V2.4）：
 * - 主编辑器每次被改，App.vue 自增 `blueprintRevision`；这里在节流后用 `getBlueprintText()` 与
 *   `baseline`（当前文件加载后的编码文本）比较：不同写草稿，相同删草稿；
 * - `baseline` 只在打开文件后、且 `suppressDraft` 关闭时才记录，避免加载过程被当成编辑。
 *
 * 树的 key：本地树用相对路径；远程树用 `gh:{owner/repo}#{path}`，保证多个仓库同名路径的展开状态互不影响。
 */
import { computed, nextTick, onUnmounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { fromStr } from "@/blueprint/parser";
import ResourceTreeNodeView from "@/components/ResourceTreeNode.vue";
import { createGithubClient } from "@/resources/githubClient";
import {
    createIndexedDbCache,
    createIndexedDbDraftCache,
    createIndexedDbHandleStore,
    localCacheId,
    remoteCacheId,
} from "@/resources/blueprintCache";
import { ResourceError, toResourceError } from "@/resources/errors";
import {
    BUILTIN_REPOS,
    addCustomRepo,
    allRepos,
    githubSettings,
    removeRepo,
    repoConnections,
    repoTrees,
    updateRepo,
} from "@/resources/githubSettings";
import { copyLocalTxt, deleteLocalTxt, renameLocalTxt } from "@/resources/fileOps";
import { isTxtFileName, parseRepoUrl } from "@/resources/repoUrl";
import { buildRepoTree } from "@/resources/tree";
import {
    createFolder,
    createFolderId,
    ensureFolderPermission,
    forgetFolder,
    isFolderPickerSupported,
    listDirectory,
    pickDirectory,
    queryFolderPermission,
    readLocalTxt,
    readLocalTxtFile,
    resolveDirectory,
    resolveFileHandle,
    restoreFolder,
} from "@/resources/localFolder";
import { downloadText, saveTextAs, saveTextToFolder } from "@/resources/localSave";
import {
    DEFAULT_EXPAND_DEPTH,
    DEFAULT_SAVE_FILE_NAME,
    DRAFT_WRITE_THROTTLE_MS,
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
    /** App.vue 注入：复用 bpStrLatest()，只在点击处理器与草稿节流里调用 */
    getBlueprintText: () => string;
    /** 轻量存在性判断（!!data），供 saveButtons 使用，避免渲染期序列化 */
    hasBlueprint: () => boolean;
    /** App.vue 每次蓝图被编辑都会自增；这里靠它追踪草稿，不轮询 */
    blueprintRevision: number;
}>();

const emit = defineEmits<{
    (e: "open-blueprint", payload: OpenBlueprintPayload): void;
}>();

const SINGLE_FILE_FOLDER_ID = "single-file";
const NOTICE_DURATION_MS = 4000;

type DialogState =
    | { kind: "draft"; file: CachedBlueprintFile }
    | { kind: "deleteFile"; node: ResourceTreeNode }
    | { kind: "rename"; node: ResourceTreeNode }
    | { kind: "newFolder"; parentPath: string };
type DialogAction = "save" | "discard" | "confirm" | "cancel";

interface ContextMenuState {
    node: ResourceTreeNode;
    x: number;
    y: number;
    /** 远程节点携带所属仓库；本地节点为 null */
    repo: RepoConfig | null;
}

const client = createGithubClient({ getToken: () => githubSettings.token });
const cache = createIndexedDbCache();
const draftCache = createIndexedDbDraftCache();
const handleStore = createIndexedDbHandleStore();
const pickerSupported = isFolderPickerSupported();

const folder = ref<LocalFolderState | null>(null);
const localTree = ref<ResourceTreeNode[]>([]);
const currentRepo = ref<RepoConfig | null>(null);
const recent = ref<CachedBlueprintFile[]>([]);
const recentOpen = ref(true);
const localOpen = ref(true);
const remoteOpen = ref(true);
/** 已展开的仓库（连接后默认展开） */
const openRepoIds = reactive(new Set<string>());
const repoFormOpen = ref(false);
const status = ref<ResourceStatus>({ kind: "idle" });
const notice = ref<NoticeCode | "">("");
/** 打开文件的覆盖式加载层：null 表示不显示；失败状态单独存，方便 2 秒后自动清除 */
type OpenStage = "download" | "import" | "parse" | "render";
const opening = ref<{ stage: OpenStage; current: number; total: number } | null>(null);
const overlayFailure = ref<{ step: OpenStage; reason: string } | null>(null);
let failureTimer: number | undefined;
const currentFile = ref<CachedBlueprintFile | null>(null);
const rate = ref<RateLimitInfo | null>(null);
const rateError = ref<ResourceErrorCode | "">("");
const rateLoading = ref(false);
const initialized = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const repoForm = reactive({ id: "", name: "", url: "" });

/** 树状态由这里统一持有，节点只负责渲染；「全部展开 / 折叠」才能一次改掉所有节点 */
const expandedKeys = reactive(new Set<string>());
const loadingKeys = reactive(new Set<string>());
const truncatedKeys = reactive(new Set<string>());
const selectedKey = ref("");

/** 有草稿的记录 id：最近列表的白点、保存全部 / 取消保存全部的可用状态都由它决定 */
const draftIds = reactive(new Set<string>());
const saveAllFailures = ref<string[]>([]);
const dialog = ref<DialogState | null>(null);
const dialogInput = ref("");
const ctxMenu = ref<ContextMenuState | null>(null);

let reqSeq = 0;
let lastRateAt = 0;
let noticeTimer: number | undefined;
let draftTimer: number | undefined;
/** 等待写库的草稿所属记录；文本在节流结束时才取，避免每次编辑都序列化整份蓝图 */
let pendingDraftId: string | null = null;
/** 加载文件期间 App 会重新解析，这段时间的变化不是用户编辑 */
let suppressDraft = false;
/** 当前文件加载后、用户编辑前的编码文本；为 null 表示没有可比较的基线（如无文件） */
let baseline: string | null = null;

watch(notice, (value) => {
    if (!value) return;
    globalThis.clearTimeout(noticeTimer);
    noticeTimer = globalThis.setTimeout(() => (notice.value = ""), NOTICE_DURATION_MS);
});
onUnmounted(() => {
    globalThis.clearTimeout(noticeTimer);
    globalThis.clearTimeout(failureTimer);
    void flushDraft();
});

const repos = computed(() => allRepos());

const repoKeyOf = (repo: RepoConfig): string => {
    try {
        return parseRepoUrl(repo.url).key;
    } catch {
        return "";
    }
};

const isConnected = (repo: RepoConfig): boolean => {
    const key = repoKeyOf(repo);
    return !!key && repoConnections.isConnected(key) && !!repoTrees.get(key);
};

const isRepoOpen = (repo: RepoConfig): boolean => openRepoIds.has(repo.id);

const repoTreeOf = (repo: RepoConfig): ResourceTreeNode[] =>
    repoTrees.get(repoKeyOf(repo))?.tree ?? [];

const repoWarningText = (repo: RepoConfig): string => {
    if (!isConnected(repo) || !isRepoOpen(repo)) return "";
    return repoTrees.get(repoKeyOf(repo))?.truncated
        ? t(statusWarningTextKey("TREE_TRUNCATED"))
        : "";
};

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
const rateUpdatedText = computed(() =>
    rate.value ? new Date(rate.value.updatedAt).toLocaleTimeString() : ""
);

const folderHintText = computed(() =>
    folderHint.value ? t(folderHintTextKey(folderHint.value)) : ""
);
const rateErrorText = computed(() =>
    rateError.value ? t(errorTextKey(rateError.value)) : ""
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
const saveAllFailuresText = computed(() =>
    saveAllFailures.value.length
        ? `${t("以下草稿未能保存：")}${saveAllFailures.value.join("、")}`
        : ""
);
const disabledReasonText = (reason?: SaveDisabledReason): string =>
    reason ? t(saveDisabledTextKey(reason)) : "";

const exampleHidden = computed(
    () => !repos.value.some((repo) => repo.id === BUILTIN_REPOS[0].id)
);

const dialogNeedsInput = computed(
    () => dialog.value?.kind === "rename" || dialog.value?.kind === "newFolder"
);
const dialogMessage = computed(() => {
    const current = dialog.value;
    if (!current) return "";
    switch (current.kind) {
        case "draft":
            return t("是否要保存《{name}》的修改？", { name: current.file.name });
        case "deleteFile":
            return t("确定删除《{name}》吗？此操作不可撤销。", { name: current.node.name });
        case "rename":
            return t("重命名为");
        case "newFolder":
            return t("新文件夹名称");
        default:
            return "";
    }
});
const dialogButtons = computed<{ id: DialogAction; label: string; primary?: boolean }[]>(() => {
    const current = dialog.value;
    if (!current) return [];
    if (current.kind === "draft") {
        return [
            { id: "save", label: "保存", primary: true },
            { id: "discard", label: "不保存" },
            { id: "cancel", label: "取消" },
        ];
    }
    if (current.kind === "rename") {
        return [
            { id: "confirm", label: "确定", primary: true },
            { id: "cancel", label: "取消" },
        ];
    }
    if (current.kind === "newFolder") {
        return [
            { id: "confirm", label: "新增", primary: true },
            { id: "cancel", label: "取消" },
        ];
    }
    return [
        { id: "confirm", label: "删除", primary: true },
        { id: "cancel", label: "取消" },
    ];
});

const contextItems = computed(() => {
    const menu = ctxMenu.value;
    if (!menu) return [];
    if (menu.repo) return [{ id: "copyPath", label: "复制路径" }];
    return [
        { id: "rename", label: "命名" },
        { id: "copy", label: "复制" },
        { id: "delete", label: "删除" },
    ];
});

watch(
    () => props.active,
    (active) => {
        if (!active) return;
        if (!initialized.value) {
            initialized.value = true;
            // 刷新页面后目录缓存仍存在：保持已连接并展开，免去用户再点一次
            for (const repo of repos.value) {
                if (isConnected(repo)) openRepoIds.add(repo.id);
            }
            void refreshRecent();
            void refreshDraftIds();
            void restoreLocalFolder(); // prompt 显示「重新授权」，denied 提示重选
        } else {
            // 首页粘贴/导入写在同一个 IndexedDB：切回本页时重读，最近文件立即可见
            void refreshRecent();
        }
        void refreshRateLimit();
    },
    { immediate: true }
);

watch(
    () => props.blueprintRevision,
    () => {
        if (!suppressDraft) trackEdit();
    }
);

const formatTime = (value: number) => new Date(value).toLocaleString();

const saveButtonLabel = (action: SaveAction): string => {
    if (action === "download") return "下载";
    if (action === "save") return "保存";
    return "另存";
};

/** 顶部按钮顺序固定为保存 / 另存 / 下载（R22），与 SAVE_ACTIONS 的契约顺序无关 */
const TOP_BUTTON_ORDER: readonly SaveAction[] = ["save", "saveAs", "download"];
const topButtons = computed<SaveActionState[]>(() =>
    TOP_BUTTON_ORDER.map(
        (action) => saveButtons.value.find((item) => item.action === action)!
    )
);

function findNode(nodes: ResourceTreeNode[], path: string): ResourceTreeNode | undefined {
    for (const node of nodes) {
        if (node.path === path) return node;
        const hit = node.children ? findNode(node.children, path) : undefined;
        if (hit) return hit;
    }
    return undefined;
}

const parentPathOf = (path: string): string => {
    const slash = path.lastIndexOf("/");
    return slash < 0 ? "" : path.slice(0, slash);
};
const baseNameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** 远程节点的 key 加上仓库前缀，多个仓库里的同名路径才不会共用展开状态 */
function scopeRepoTree(nodes: ResourceTreeNode[], scope: string): ResourceTreeNode[] {
    return nodes.map((node) => ({
        ...node,
        key: `${scope}#${node.path}`,
        children: node.children ? scopeRepoTree(node.children, scope) : undefined,
    }));
}

async function refreshRecent() {
    try {
        recent.value = await cache.list();
    } catch {
        recent.value = [];
    }
}

async function refreshDraftIds() {
    draftIds.clear();
    try {
        for (const draft of await draftCache.list()) draftIds.add(draft.id);
    } catch {
        // 草稿库不可用时只是看不到白点，不阻断打开
    }
}

/**
 * 额度刷新：默认 5 秒节流，手动刷新 force 绕过；失败保留上次数据。
 * 并发时直接复用进行中的请求，避免连点「刷新」打出一串请求。
 */
async function refreshRateLimit(force = false) {
    if (rateLoading.value) return;
    const now = Date.now();
    if (!force && now - lastRateAt < RATE_LIMIT_THROTTLE_MS) return;
    lastRateAt = now;
    rateLoading.value = true;
    try {
        rate.value = await client.getRateLimit();
        rateError.value = "";
    } catch (e) {
        rateError.value = toResourceError(e).code;
    } finally {
        rateLoading.value = false;
    }
}

const refreshRateNow = () => void refreshRateLimit(true);

// ---------- 打开文件加载层（L1–L6）----------

const STAGE_LABEL: Record<OpenStage, string> = {
    download: "下载",
    import: "导入",
    parse: "解析",
    render: "渲染",
};

const openingText = computed(() => {
    const state = opening.value;
    if (!state) return "";
    if (state.stage === "download") return t("下载中…");
    if (state.stage === "import") return t("导入中…");
    if (state.stage === "parse") return t("解析中…");
    return t("渲染中（{current}/{total}）", {
        current: state.current,
        total: state.total,
    });
});

const failureText = computed(() => {
    const failure = overlayFailure.value;
    if (!failure) return "";
    return t(`${STAGE_LABEL[failure.step]}失败：{reason}`, { reason: failure.reason });
});

/** 3×3 方块加载动画的错峰延迟（行列斜向波纹） */
const loaderDelay = (index: number): string => {
    const row = Math.floor((index - 1) / 3);
    const col = (index - 1) % 3;
    return `${(row + col) * 0.13}s`;
};

function beginOverlay(stage: OpenStage) {
    globalThis.clearTimeout(failureTimer);
    failureTimer = undefined;
    overlayFailure.value = null;
    opening.value = { stage, current: 0, total: 0 };
}

function setOverlayStage(stage: OpenStage, total = 0) {
    if (!opening.value) return;
    opening.value = { stage, current: 0, total };
}

function closeOverlay() {
    opening.value = null;
}

/** 失败：原位替换成红字，2 秒后自动消失；新流程开始时清掉旧定时器 */
function failOverlay(step: OpenStage, reason: string) {
    opening.value = null;
    overlayFailure.value = { step, reason };
    globalThis.clearTimeout(failureTimer);
    failureTimer = globalThis.setTimeout(() => {
        overlayFailure.value = null;
        failureTimer = undefined;
    }, 2000);
}

/** 错误码 → 现有 i18n 文案（下载 / 导入失败都用它，避免硬编码长句） */
function reasonFromError(error: unknown): string {
    return t(errorTextKey(toResourceError(error).code));
}

/** 解析 / 渲染失败取原始 message，截断到 200 字符 */
function reasonFromMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    return (message || "UNKNOWN").slice(0, 200);
}

function nextFrame(): Promise<void> {
    if (typeof requestAnimationFrame !== "function") return Promise.resolve();
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * L4 渲染进度：渲染器是同步重建，没有逐建筑回调，这里用 rAF 在渲染后
 * 把 0→N 分帧推完，既能看到进度，也不会停在 0/N 直接跳成功。
 */
async function animateRender(seq: number, total: number) {
    if (seq !== reqSeq) return;
    setOverlayStage("render", total);
    if (total <= 0) {
        await nextFrame();
        return;
    }
    const frames = Math.min(Math.max(total, 8), 36);
    for (let i = 1; i <= frames; i++) {
        await nextFrame();
        if (seq !== reqSeq || !opening.value) return;
        opening.value = {
            stage: "render",
            current: Math.round((total * i) / frames),
            total,
        };
    }
}

// ---------- 草稿 ----------

/** 每次编辑只记下所属记录；真正序列化与写库都在停顿 DRAFT_WRITE_THROTTLE_MS 之后 */
function trackEdit() {
    const file = currentFile.value;
    if (!file || baseline === null) return;
    pendingDraftId = file.id;
    globalThis.clearTimeout(draftTimer);
    draftTimer = globalThis.setTimeout(() => void flushDraft(), DRAFT_WRITE_THROTTLE_MS);
}

/** 与基线相同就撤销草稿：改回原样不应继续显示未保存 */
async function flushDraft() {
    globalThis.clearTimeout(draftTimer);
    draftTimer = undefined;
    const id = pendingDraftId;
    pendingDraftId = null;
    if (!id || baseline === null) return;

    const text = props.getBlueprintText();
    if (!text) return;
    if (text === baseline) {
        await clearDraft(id);
        return;
    }
    try {
        await draftCache.put({ id, text, updatedAt: Date.now() });
        draftIds.add(id);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function clearDraft(id: string) {
    await draftCache.remove(id).catch(() => undefined);
    draftIds.delete(id);
}

/** 删除或覆盖文件前调用：先把未写入的编辑落库，再删草稿，避免节流写入把草稿写回来 */
async function dropDraft(id: string) {
    await flushDraft();
    await clearDraft(id);
}

// ---------- 统一打开流程 ----------

function normalizeBlueprintText(text: string): string {
    return text.replace(/^\uFEFF/, "").trim();
}

/**
 * 打开一条记录，同时驱动 L2 导入 → L3 解析 → L4 渲染 → L5 成功。
 * 先按原文解析并建立 baseline（未保存标记以原文为基准），有可解析草稿时再覆盖草稿；
 * 解析失败只切到 L6，不 emit、不改变 currentFile，主编辑器保持打开前状态。
 */
async function presentFile(
    file: CachedBlueprintFile,
    warning?: StatusWarningCode,
    seq: number = ++reqSeq
): Promise<void> {
    await flushDraft();
    suppressDraft = true;
    try {
        if (seq !== reqSeq) return;
        setOverlayStage("parse");

        const original = normalizeBlueprintText(file.text);
        let parsedOriginal: ReturnType<typeof fromStr>;
        try {
            parsedOriginal = fromStr(original);
        } catch (e) {
            failOverlay("parse", reasonFromMessage(e));
            status.value = { kind: "error", error: new ResourceError("PARSE_FAILED", reasonFromMessage(e)) };
            return;
        }

        // L2 收尾：读回草稿；只有能解析的草稿才接管最终展示内容
        const draft = await draftCache.get(file.id).catch(() => null);
        let finalText = original;
        let finalParsed = parsedOriginal;
        if (draft) {
            const draftText = normalizeBlueprintText(draft.text);
            if (draftText !== original) {
                try {
                    finalParsed = fromStr(draftText);
                    finalText = draftText;
                } catch {
                    // 草稿损坏时回退原文，不阻断打开
                }
            }
        }
        if (seq !== reqSeq) return;

        try {
            emit("open-blueprint", { text: original, parsed: parsedOriginal, file });
            currentFile.value = file;
            status.value = { kind: "ready", fileName: file.name, warning };
            await nextTick();
            baseline = props.getBlueprintText();

            if (finalText !== original) {
                emit("open-blueprint", { text: finalText, parsed: finalParsed, file });
                await nextTick();
                draftIds.add(file.id);
            } else if (draft) {
                if (draft.text === baseline) await clearDraft(file.id);
            }
        } catch (e) {
            failOverlay("render", reasonFromMessage(e));
            return;
        }

        await animateRender(seq, finalParsed.buildings?.length ?? 0);
        if (seq !== reqSeq) return;
        closeOverlay();
    } finally {
        suppressDraft = false;
    }
}

function clearCurrentFile() {
    currentFile.value = null;
    baseline = null;
}

async function loadNode(node: ResourceTreeNode): Promise<boolean> {
    if (!node.loadChildren || node.loaded) return true;
    loadingKeys.add(node.key);
    try {
        node.children = await node.loadChildren();
        node.loaded = true;
        return true;
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
        return false;
    } finally {
        loadingKeys.delete(node.key);
    }
}

async function openRemoteFile(node: ResourceTreeNode, repo: RepoConfig) {
    const seq = ++reqSeq;
    beginOverlay("download");
    if (!node.sha || !isTxtFileName(node.name)) {
        failOverlay("download", reasonFromError(new ResourceError("INVALID_FILE")));
        status.value = { kind: "error", error: new ResourceError("INVALID_FILE") };
        return;
    }
    // Trees API 已返回 size：超限直接失败，不消耗 Blob 额度
    if (node.size !== undefined && node.size > MAX_BLOB_BYTES) {
        failOverlay("download", reasonFromError(new ResourceError("FILE_TOO_LARGE")));
        status.value = { kind: "error", error: new ResourceError("FILE_TOO_LARGE") };
        return;
    }

    status.value = { kind: "loading", message: "FILE" };
    try {
        const ref = parseRepoUrl(repo.url);
        const blob = await client.getBlobText(ref, node.sha);
        if (seq !== reqSeq) return;
        // L1 完成：文本进入编辑器上下文，接下来是导入与缓存
        setOverlayStage("import");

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
        await presentFile(record, warning, seq);
        void refreshRateLimit();
    } catch (e) {
        if (seq !== reqSeq) return;
        failOverlay("download", reasonFromError(e));
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function openLocalFile(node: ResourceTreeNode) {
    const seq = ++reqSeq;
    beginOverlay("import");
    const state = folder.value;
    if (!state || state.readPermission !== "granted" || !isTxtFileName(node.name)) {
        failOverlay("import", reasonFromError(new ResourceError("INVALID_FILE")));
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
        await presentFile(record, warning, seq);
        const treeNode = findNode(localTree.value, node.path);
        if (treeNode) treeNode.size = size;
    } catch (e) {
        if (seq !== reqSeq) return;
        failOverlay("import", reasonFromError(e));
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
    beginOverlay("import");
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
        await presentFile(record, warning, seq);
    } catch (e) {
        if (seq !== reqSeq) return;
        failOverlay("import", reasonFromError(e));
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function openRecent(file: CachedBlueprintFile) {
    const seq = ++reqSeq;
    beginOverlay("import");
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
        await presentFile(record, warning, seq);
    } catch (e) {
        if (seq !== reqSeq) return;
        failOverlay("import", reasonFromError(e));
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

/** 删除最近记录：同时删草稿；若它是当前文件，编辑器内容保留，仅清空当前记录 */
async function deleteCacheRecord(file: CachedBlueprintFile) {
    await dropDraft(file.id);
    try {
        await cache.remove(file.id);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
        return;
    }
    await refreshRecent();

    if (currentFile.value?.id === file.id) {
        clearCurrentFile();
        status.value = { kind: "ready", fileName: file.name, warning: "CACHE_DELETED" };
    }
}

/** 只有存在未保存草稿时才弹「保存 / 不保存 / 取消」；否则直接删除记录 */
function requestRemoveCached(file: CachedBlueprintFile) {
    if (draftIds.has(file.id)) {
        dialog.value = { kind: "draft", file };
        return;
    }
    void deleteCacheRecord(file);
}

// ---------- 本地目录 ----------

async function loadLocalTree(dir: FileSystemDirectoryHandle) {
    try {
        localTree.value = await listDirectory(dir);
        await restoreExpanded(localTree.value);
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

/** 刷新后按路径恢复展开状态：新节点没有子节点，需要重新加载已展开的目录 */
async function restoreExpanded(nodes: ResourceTreeNode[]) {
    for (const node of nodes) {
        if (node.kind !== "dir" || !expandedKeys.has(node.key)) continue;
        if (await loadNode(node)) await restoreExpanded(node.children ?? []);
    }
}

/** 文件操作后只刷新受影响的一层，不做整树扫描 */
async function refreshLevel(parentPath: string) {
    const state = folder.value;
    if (!state) return;
    if (!parentPath) {
        localTree.value = await listDirectory(state.handle);
        await restoreExpanded(localTree.value);
        return;
    }
    const node = findNode(localTree.value, parentPath);
    if (!node) return;
    const dir = await resolveDirectory(state.handle, parentPath);
    node.children = await listDirectory(dir, parentPath);
    node.loaded = true;
    await restoreExpanded(node.children);
}

function resetLocalTreeState() {
    expandedKeys.clear();
    loadingKeys.clear();
    truncatedKeys.clear();
    selectedKey.value = "";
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

    resetLocalTreeState();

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
    resetLocalTreeState();
}

// ---------- 目录树交互 ----------

async function onToggleNode(node: ResourceTreeNode) {
    if (node.kind !== "dir") return;
    if (expandedKeys.has(node.key)) {
        expandedKeys.delete(node.key);
        return;
    }
    if (!(await loadNode(node))) return;
    expandedKeys.add(node.key);
}

function onSelectNode(node: ResourceTreeNode) {
    if (node.kind === "dir") selectedKey.value = node.key;
}

/**
 * 全部展开：只展开前 DEFAULT_EXPAND_DEPTH 层（第 1 层为根的子目录）。
 * 第 4 层的文件夹保持收起并标记截断，不继续加载，避免大目录一次性遍历。
 */
async function expandLayers(nodes: ResourceTreeNode[], layer: number): Promise<void> {
    for (const node of nodes) {
        if (node.kind !== "dir") continue;
        if (layer > DEFAULT_EXPAND_DEPTH) {
            truncatedKeys.add(node.key);
            continue;
        }
        if (!(await loadNode(node))) continue;
        expandedKeys.add(node.key);
        await expandLayers(node.children ?? [], layer + 1);
    }
}

async function expandAll() {
    await expandLayers(localTree.value, 1);
}

function collapseAll() {
    expandedKeys.clear();
    truncatedKeys.clear();
}

function onLocalNodeOpen(node: ResourceTreeNode) {
    if (node.kind !== "file" || !node.openable) return;
    void openLocalFile(node);
}

function onLocalContextMenu(payload: { node: ResourceTreeNode; x: number; y: number }) {
    ctxMenu.value = { ...payload, repo: null };
}

function onRepoNodeOpen(repo: RepoConfig, node: ResourceTreeNode) {
    if (node.kind !== "file" || !node.openable) return;
    void openRemoteFile(node, repo);
}

function onRepoContextMenu(
    repo: RepoConfig,
    payload: { node: ResourceTreeNode; x: number; y: number }
) {
    ctxMenu.value = { ...payload, repo };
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
            const next: CachedBlueprintFile = {
                ...file!,
                text,
                size,
                cachedAt: Date.now(),
            };
            currentFile.value = next;
            baseline = text;
            await dropDraft(file!.id);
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
        const name = baseNameOf(path) || DEFAULT_SAVE_FILE_NAME;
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
        currentFile.value = record;
        baseline = text;
        await cache.put(record).catch(() => undefined);
        await refreshRecent();
        await refreshLevel(parentPathOf(path));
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

        const { path } = await saveTextAs(state.handle, preferredPath, text);
        // 另存为是导出副本，不改 currentFile；树里能看到的目录同步一层
        await refreshLevel(parentPathOf(path));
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

// ---------- 保存全部 / 取消保存全部（V2.4 D5 / D12）----------

/**
 * 逐个写回草稿。远程草稿没有可写的原路径，保留草稿并计入失败列表；
 * 写权限只申请一次，避免每个文件都弹一次授权。
 */
async function saveAllDrafts() {
    await flushDraft();
    const drafts = await draftCache.list().catch(() => []);
    const failures: string[] = [];
    let writable: LocalFolderState | null = null;
    let writeTried = false;

    for (const draft of drafts) {
        const record = await cache.get(draft.id);
        if (!record) {
            await clearDraft(draft.id);
            continue;
        }
        if (record.sourceType !== "local" || !record.folderId) {
            failures.push(record.name);
            continue;
        }
        if (!writeTried) {
            writeTried = true;
            writable = await ensureFolderWritable().catch(() => null);
        }
        if (!writable || writable.folderId !== record.folderId) {
            failures.push(record.name);
            continue;
        }
        try {
            const { size } = await saveTextToFolder(writable.handle, record.path, draft.text);
            const next: CachedBlueprintFile = { ...record, text: draft.text, size, cachedAt: Date.now() };
            await cache.put(next);
            await clearDraft(draft.id);
            if (currentFile.value?.id === draft.id) {
                currentFile.value = next;
                baseline = draft.text;
            }
        } catch {
            failures.push(record.name);
        }
    }

    await refreshRecent();
    saveAllFailures.value = failures;
    notice.value = failures.length ? "SAVE_ALL_PARTIAL" : "ALL_SAVED";
}

/** 放弃所有草稿；若当前文件在其中，主编辑器恢复为原文 */
async function discardAllDrafts() {
    await flushDraft();
    const drafts = await draftCache.list().catch(() => []);
    for (const draft of drafts) await clearDraft(draft.id);

    const current = currentFile.value;
    if (current && drafts.some((draft) => draft.id === current.id)) {
        const original = (await cache.get(current.id)) ?? current;
        await presentFile(original);
    }
    saveAllFailures.value = [];
    notice.value = "DRAFTS_DISCARDED";
}

// ---------- 弹窗与右键菜单 ----------

function openNewFolderDialog() {
    dialogInput.value = "";
    dialog.value = { kind: "newFolder", parentPath: selectedKey.value };
}

async function onDialogButton(action: DialogAction) {
    const current = dialog.value;
    if (!current) return;
    if (action === "cancel") {
        dialog.value = null;
        return;
    }
    dialog.value = null;

    try {
        switch (current.kind) {
            case "draft":
                if (action === "save") await saveDraftThenRemove(current.file);
                else if (action === "discard") await deleteCacheRecord(current.file);
                break;
            case "deleteFile":
                await confirmDeleteFile(current.node);
                break;
            case "rename":
                await confirmRename(current.node, dialogInput.value);
                break;
            case "newFolder":
                await confirmNewFolder(current.parentPath, dialogInput.value);
                break;
        }
    } catch (e) {
        // 任何一步失败都不执行后续删除，错误留在页面上
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

/** 未保存提示里选「保存」：写回原路径成功后才删除记录与草稿 */
async function saveDraftThenRemove(file: CachedBlueprintFile) {
    if (file.sourceType !== "local" || !file.folderId) {
        throw new ResourceError("NO_WRITABLE_HANDLE", "remote");
    }
    await flushDraft();
    const draft = await draftCache.get(file.id).catch(() => null);
    const state = await ensureFolderWritable();
    if (state.folderId !== file.folderId) {
        throw new ResourceError("NO_WRITABLE_HANDLE", file.path);
    }
    await saveTextToFolder(state.handle, file.path, draft?.text ?? file.text);
    await deleteCacheRecord(file);
}

async function confirmDeleteFile(node: ResourceTreeNode) {
    await flushDraft();
    const state = await ensureFolderWritable();
    const id = localCacheId(state.folderId, node.path);
    await deleteLocalTxt(state.handle, node.path);

    await dropDraft(id);
    await cache.remove(id).catch(() => undefined);
    if (currentFile.value?.id === id) {
        clearCurrentFile();
        status.value = { kind: "ready", fileName: node.name, warning: "CACHE_DELETED" };
    }
    await refreshLevel(parentPathOf(node.path));
    await refreshRecent();
    notice.value = "FILE_DELETED";
}

/** 改名会迁移缓存记录与草稿到新 id；当前文件若是它，currentFile 同步更新 */
async function confirmRename(node: ResourceTreeNode, input: string) {
    await flushDraft();
    const state = await ensureFolderWritable();
    const oldId = localCacheId(state.folderId, node.path);
    const { path, size } = await renameLocalTxt(state.handle, node.path, input);
    const newId = localCacheId(state.folderId, path);

    if (newId !== oldId) {
        const record = await cache.get(oldId);
        const draft = await draftCache.get(oldId).catch(() => null);
        try {
            if (record) {
                const next: CachedBlueprintFile = {
                    ...record,
                    id: newId,
                    name: baseNameOf(path),
                    path,
                    size,
                };
                await cache.put(next);
                await cache.remove(oldId);
                if (currentFile.value?.id === oldId) currentFile.value = next;
            }
            if (draft) {
                await draftCache.put({ id: newId, text: draft.text, updatedAt: Date.now() });
                await draftCache.remove(oldId);
            }
        } catch (e) {
            status.value = { kind: "error", error: toResourceError(e) };
        }
    }

    await refreshDraftIds();
    await refreshLevel(parentPathOf(node.path));
    await refreshRecent();
    notice.value = "FILE_RENAMED";
}

async function confirmNewFolder(parentPath: string, input: string) {
    const state = await ensureFolderWritable();
    const dir = await resolveDirectory(state.handle, parentPath);
    await createFolder(dir, input);
    await refreshLevel(parentPath);
    notice.value = "FOLDER_CREATED";
}

async function runCopy(node: ResourceTreeNode) {
    try {
        await flushDraft();
        const state = await ensureFolderWritable();
        await copyLocalTxt(state.handle, node.path);
        await refreshLevel(parentPathOf(node.path));
        notice.value = "FILE_COPIED";
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

async function copyRemotePath(node: ResourceTreeNode, repo: RepoConfig) {
    const branch = repoTrees.get(repoKeyOf(repo))?.branch ?? "";
    const html = parseRepoUrl(repo.url).htmlUrl;
    const encodedPath = node.path.split("/").map(encodeURIComponent).join("/");
    try {
        // 非安全上下文（http 且非 localhost）没有 clipboard，按写入失败提示而不是网络错误
        if (!navigator.clipboard?.writeText) {
            throw new ResourceError("WRITE_FAILED", "CLIPBOARD_UNAVAILABLE");
        }
        await navigator.clipboard.writeText(`${html}/blob/${branch}/${encodedPath}`);
        notice.value = "PATH_COPIED";
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

function onCtxAction(id: string) {
    const menu = ctxMenu.value;
    ctxMenu.value = null;
    if (!menu) return;
    const node = menu.node;
    switch (id) {
        case "copyPath":
            if (menu.repo) void copyRemotePath(node, menu.repo);
            break;
        case "rename":
            dialogInput.value = node.name;
            dialog.value = { kind: "rename", node };
            break;
        case "copy":
            void runCopy(node);
            break;
        case "delete":
            dialog.value = { kind: "deleteFile", node };
            break;
    }
}

// ---------- 仓库：选中、连接、刷新 ----------

function selectRepo(repo: RepoConfig) {
    currentRepo.value = repo;
}

/**
 * 连接与刷新共用一条路径：每次都重新请求 Repo + Tree，结果覆盖会话缓存。
 * 失败时保留选中状态，按钮仍是「连接」，用户可以直接重试。
 */
async function connectRepo(repo: RepoConfig) {
    const seq = ++reqSeq;
    selectRepo(repo);
    status.value = { kind: "loading", message: "REPO" };

    try {
        const ref = parseRepoUrl(repo.url);
        const info = await client.getRepo(ref);
        if (seq !== reqSeq) return;
        const { entries, truncated } = await client.getTree(ref, info.defaultBranch, true);
        if (seq !== reqSeq) return;

        repoTrees.set(ref.key, {
            branch: info.defaultBranch,
            tree: scopeRepoTree(buildRepoTree(entries), ref.key),
            truncated,
        });
        repoConnections.setConnected(ref.key, true);
        openRepoIds.add(repo.id);
        status.value = { kind: "idle" };
        void refreshRateLimit();
    } catch (e) {
        if (seq !== reqSeq) return;
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

/** 单击：选中并切换展开 / 收起；行内点击与左侧折叠按钮行为一致 */
function onRepoClick(repo: RepoConfig) {
    currentRepo.value = repo;
    toggleRepo(repo);
}

/** 折叠按钮单独控制展开 / 收起 */
function toggleRepo(repo: RepoConfig) {
    if (openRepoIds.has(repo.id)) openRepoIds.delete(repo.id);
    else openRepoIds.add(repo.id);
}

/** 双击：仅未连接时触发连接；已连接的刷新交给行内「刷新」按钮手动触发 */
function onRepoDblClick(repo: RepoConfig) {
    if (!isConnected(repo)) void connectRepo(repo);
}

function forgetRepoState(repo: RepoConfig) {
    const key = repoKeyOf(repo);
    openRepoIds.delete(repo.id);
    if (!key) return;
    repoConnections.forget(key);
    repoTrees.forget(key);
}

// ---------- 自定义仓库表单 ----------

function toggleRepoForm() {
    if (repoFormOpen.value) resetRepoForm();
    else repoFormOpen.value = true;
}

function resetRepoForm() {
    repoForm.id = "";
    repoForm.name = "";
    repoForm.url = "";
    repoFormOpen.value = false;
}

function fillExample() {
    repoForm.id = "";
    repoForm.name = BUILTIN_REPOS[0].name;
    repoForm.url = BUILTIN_REPOS[0].url;
    repoFormOpen.value = true;
}

function submitRepo() {
    try {
        // 内置仓库的编辑会落为自定义仓库（updateRepo 内部处理），表单无需区分
        if (repoForm.id) {
            const previous = repos.value.find((repo) => repo.id === repoForm.id);
            updateRepo(repoForm.id, { name: repoForm.name, url: repoForm.url });
            if (previous) forgetRepoState(previous);
        } else {
            addCustomRepo({ name: repoForm.name, url: repoForm.url });
        }
        resetRepoForm();
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

function editRepo(repo: RepoConfig) {
    repoForm.id = repo.id;
    repoForm.name = repo.name;
    repoForm.url = repo.url;
    repoFormOpen.value = true;
}

function deleteRepo(repo: RepoConfig) {
    try {
        removeRepo(repo.id);
        forgetRepoState(repo);
        if (currentRepo.value?.id === repo.id) currentRepo.value = null;
        if (repoForm.id === repo.id) resetRepoForm();
    } catch (e) {
        status.value = { kind: "error", error: toResourceError(e) };
    }
}

// ---------- 对工作台暴露的命令与状态 ----------

/**
 * 状态栏显示的当前文件名；未打开文件时为空串。
 * `defineExpose` 的 getter 会在每次读取时重新求值，App 侧的 computed 因而
 * 能跟着 `currentFile` 自动更新，不需要额外抛事件。
 */
const currentFileName = computed(() => currentFile.value?.name ?? "");

const buttonState = (action: SaveAction) =>
    saveButtons.value.find((item) => item.action === action);

/**
 * 顶部菜单与 Ctrl+S 需要的文件命令。
 *
 * 这里只做转发：可用性直接复用 `saveButtons` 矩阵，菜单不必再理解
 * 「目录权限 × 文件来源」的组合规则，也就不会和面板按钮的状态走岔。
 * 侧栏隐藏时组件仍挂载（v-show），因此这些命令照常可用。
 */
defineExpose({
    save: onSave,
    saveAs: onSaveAs,
    download: onDownload,
    closeFolder: forgetLocalFolder,
    clearCurrentFile,
    get canSave() {
        return !!buttonState("save")?.enabled;
    },
    get canSaveAs() {
        return !!buttonState("saveAs")?.enabled;
    },
    get canDownload() {
        return !!buttonState("download")?.enabled;
    },
    get hasFolder() {
        return !!folder.value;
    },
    get currentFileName() {
        return currentFileName.value;
    },
});
</script>

<style lang="scss" scoped>
.resource-panel {
    /* 外观旋钮：默认值即新版工作台；旧布局（src/legacy/AppLegacy.vue）在根节点
       挂 .legacy 只覆盖这些值，模板与逻辑两侧共用一份，避免复制组件。 */
    --re-text: var(--wb-text);
    --re-text-dim: var(--wb-text-dim);
    --re-muted: var(--wb-text-muted);
    --re-meta: var(--wb-text-muted);
    --re-icon: var(--wb-text-muted);
    --re-accent: var(--wb-accent);
    --re-warn: var(--wb-warning);
    --re-danger: var(--wb-danger);
    --re-success: var(--wb-success);
    --re-sticky-bg: var(--wb-side-bg);
    --re-sticky-border: var(--wb-border-soft);
    --re-load-bg: var(--wb-bar-bg);

    /* 左侧栏的整块内容：自己滚动，标题与操作区用 sticky 留在顶部。
       高度由 .wb-side-left 的 flex 布局给出，min-height: 0 才允许内部滚动。 */
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    box-sizing: border-box;
    padding: 8px 10px 12px;
    scrollbar-width: thin;
    scrollbar-color: rgba(100, 160, 220, 0.35) transparent;

    &::-webkit-scrollbar {
        width: 6px;
    }

    &::-webkit-scrollbar-thumb {
        border-radius: 999px;
        background: rgba(100, 160, 220, 0.35);
    }

    h2 {
        /* 上间距交给 .panel-sticky 的 padding，避免外边距溢出在吸顶条上方留缝 */
        margin: 0 0 6px;
        color: var(--re-text);
        font-size: 0.95rem;
        font-weight: 600;
        letter-spacing: 0.02em;
    }
}

.muted {
    color: var(--re-muted);
    margin: 2px 0;
}

.meta {
    color: var(--re-meta);
    font-size: 0.8rem;
}

.warn {
    color: var(--re-warn);
    margin: 4px 0;
    font-size: 0.85rem;
}

.error {
    color: var(--re-danger);
    margin: 4px 0;
    font-size: 0.85rem;
}

.notice {
    color: var(--re-success);
    margin: 4px 0;
    font-size: 0.85rem;
}

/* 吸顶区：左侧栏没有 tab 条，直接贴顶；左右负边距铺满侧栏内边距，
   背景用不透明侧栏色，避免滚动中的列表从标题下方透出来 */
.panel-sticky {
    position: sticky;
    top: -8px;
    z-index: 1;
    margin: -8px -10px 0;
    padding: 8px 10px 4px;
    border-bottom: 1px solid var(--re-sticky-border);
    background: var(--re-sticky-bg);
}

/* 缩进与列表左对齐：树行是 10px 内边距 + 12px 箭头 */
.indent,
.warn.indent,
.muted.indent {
    padding-left: 22px;
}

.indent-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin: 2px 0;
    padding-left: 22px;
}

/* 三个分区用细分隔线区分，标题行高度固定，贴近编辑器资源管理器 */
.block {
    margin: 4px 0;
    padding: 2px 0 6px;
    border-top: 1px solid #ffffff14;
}

.block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    height: 24px;
    min-width: 0;
}

.fold {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 0;
    padding: 0 2px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--re-text);
    font-size: 0.82rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-align: left;
    cursor: pointer;

    &:hover {
        background: #ffffff0f;
    }
}

.chevron {
    flex: none;
    width: 12px;
    font-size: 0.7rem;
    opacity: 0.75;
}

.block-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.head-tools {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: none;
}

/* 标题右侧的小图标按钮：无边框，悬浮才出现底色 */
.icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--re-text-dim);
    font-size: 0.9rem;
    line-height: 1;
    cursor: pointer;

    &:hover:not(:disabled) {
        background: #ffffff1a;
    }

    &:disabled {
        opacity: 0.35;
        cursor: default;
    }
}

.badge {
    flex: none;
    padding: 0 5px;
    border-radius: 3px;
    background: #ffffff1a;
    color: #ffffff99;
    font-size: 0.68rem;
    line-height: 16px;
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

/* 行内文字按钮：比下划线链接更安静，悬浮才出现底色 */
.text-btn {
    padding: 1px 4px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--re-accent);
    font-size: 0.8rem;
    cursor: pointer;

    &:hover:not(:disabled) {
        background: #ffffff14;
    }

    &:disabled {
        opacity: 0.4;
        cursor: default;
    }
}

.muted-text {
    color: #ffffff99;
}

.hidden-input {
    display: none;
}

.dot {
    flex: none;
    color: #ffffff;
    font-size: 0.55rem;
    line-height: 1;
}

.item-list {
    list-style: none;
    margin: 2px 0;
    padding: 0;

    li {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 22px;
        padding: 0 4px 0 10px;
        border-radius: 3px;
        min-width: 0;

        &:hover {
            background: #ffffff12;

            .row-action {
                visibility: visible;
            }
        }
    }
}

.file-icon {
    flex: none;
    width: 14px;
    color: var(--re-icon);
    font-size: 0.8rem;
    text-align: center;
}

.row-label {
    flex: 1;
    min-width: 0;
    padding: 0;
    overflow: hidden;
    border: 0;
    background: transparent;
    color: var(--re-text);
    font-size: 0.82rem;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;

    &:hover {
        text-decoration: underline;
    }
}

.ellipsis {
    max-width: 38%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.row-action {
    flex: none;
    height: 18px;
    padding: 0 4px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--re-text-dim);
    font-size: 0.75rem;
    line-height: 16px;
    cursor: pointer;
    visibility: hidden;

    &:hover {
        background: #ffffff26;
    }
}

.file-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin: 4px 0;
    min-width: 0;
}

.rate {
    gap: 8px;
    margin: 4px 0;
    font-size: 0.78rem;
}

.rate-text {
    color: var(--re-text);
    font-weight: 600;
}

.repo-list {
    list-style: none;
    margin: 4px 0;
    padding: 0;
}

.repo-row {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 4px;
    border-radius: 3px;
    cursor: pointer;
    min-width: 0;

    &:hover {
        background: #ffffff12;
    }

    &.active {
        background: #64a0dc2b;
    }

    .chevron-btn {
        flex: none;
        width: 16px;
        height: 16px;
        padding: 0;
        border: 0;
        border-radius: 2px;
        background: transparent;
        color: var(--re-text-dim);
        font-size: 0.7rem;
        line-height: 1;
        cursor: pointer;

        &:hover {
            background: #ffffff1f;
        }
    }

    .repo-name {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        color: var(--re-text);
        font-size: 0.82rem;
        text-overflow: ellipsis;
        white-space: nowrap;

        &.disconnected {
            color: #ffffff66;
        }
    }

    .connected {
        flex: none;
        color: #6fbf73;
        font-size: 0.5rem;
    }

    .row-actions {
        display: flex;
        gap: 2px;
        flex: none;
        visibility: hidden;
    }

    &:hover .row-actions,
    &.active .row-actions {
        visibility: visible;
    }

    .row-actions .row-action {
        visibility: visible;
    }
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

    .wide-link {
        grid-column: 1 / -1;
        justify-self: start;
    }
}

.actions {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    margin: 6px 0;

    button {
        height: 26px;
        padding: 0 8px;
        font-size: 0.82rem;
    }

    button.save {
        border-color: #64a0dc;
        background: #64a0dc55;
    }
}

/* 打开文件的加载层：覆盖整个视口（含标题栏与左右侧栏），并挡住下方交互；
   z-index 高于标题栏（50）与侧栏，低于页面内弹窗（1000），避免盖住对话框 */
.load-overlay {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(2px);
}

.load-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    min-width: 220px;
    max-width: min(460px, 80vw);
    padding: 24px 28px;
    border: 1px solid #ffffff1f;
    border-radius: 6px;
    background: var(--re-load-bg);
}

.loader-grid {
    display: grid;
    grid-template-columns: repeat(3, 12px);
    grid-auto-rows: 12px;
    gap: 4px;
}

/* 3×3 方块加载动画：错峰呼吸，参考附件 CodePen 的斜向波纹节奏 */
.loader-block {
    width: 12px;
    height: 12px;
    background: var(--re-text);
    opacity: 0.3;
    animation: load-pulse 0.88s ease-in-out infinite alternate;
}

.load-text {
    margin: 0;
    color: var(--re-text);
    font-size: 14px;
    line-height: 1.4;
    text-align: center;
}

.load-error {
    margin: 0;
    color: #ff8a8a;
    font-size: 14px;
    line-height: 1.5;
    text-align: center;
    overflow-wrap: anywhere;
}

@keyframes load-pulse {
    from {
        opacity: 0.25;
    }

    to {
        opacity: 1;
    }
}

.overlay {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #00000080;

    &.transparent {
        background: transparent;
        align-items: stretch;
        justify-content: stretch;
    }
}

.ctx-menu {
    position: fixed;
    min-width: 120px;
    margin: 0;
    padding: 4px 0;
    list-style: none;
    border: 1px solid #ffffff26;
    border-radius: 4px;
    background: #1e2630;
    box-shadow: 0 4px 12px #00000080;

    li {
        display: block;
    }

    .ctx-item {
        display: block;
        width: 100%;
        border: none;
        border-radius: 0;
        background: transparent;
        padding: 4px 12px;
        text-align: left;
    }
}

.dialog {
    min-width: 260px;
    max-width: 90vw;
    padding: 12px;
    border: 1px solid #ffffff26;
    border-radius: 4px;
    background: #1e2630;

    p {
        margin: 0 0 8px;
    }

    .dialog-input {
        width: 100%;
        box-sizing: border-box;
        margin-bottom: 8px;
        padding: 4px 6px;
        border: 1px solid #ffffff26;
        border-radius: 3px;
        background: #00000066;
        color: inherit;
        font: inherit;
    }

    .dialog-actions {
        display: flex;
        justify-content: flex-end;
        gap: 6px;
    }

    button.primary {
        border-color: #64a0dc;
        background: #64a0dc55;
    }
}

/* ---------- 旧布局皮肤（src/legacy/AppLegacy.vue 在根节点挂 .legacy） ----------
   取值冻结自提交 acec964：旧版侧栏自己滚动，吸顶条对齐 tab 条的 60px，
   配色是早期的固定十六进制值。这里只还原外观，模板与逻辑始终共用一份。 */
.resource-panel.legacy {
    --re-text: #d8dde3;
    --re-text-dim: #cfd6dd;
    --re-muted: #ffffff99;
    --re-meta: #ffffff88;
    --re-icon: #8fa3b8;
    --re-accent: #8cc4ff;
    --re-warn: #ffd479;
    --re-danger: #ff8a8a;
    --re-success: #7fd67f;
    --re-sticky-bg: #0b0f14f2;
    --re-sticky-border: #ffffff14;
    --re-load-bg: #0b0f14f2;

    display: block;
    flex: 0 1 auto;
    min-height: auto;
    overflow: visible;
    padding: 0 0 12px;
    box-sizing: content-box;
    scrollbar-width: auto;

    .panel-sticky {
        top: 60px;
        margin: 0 -10px;
        backdrop-filter: blur(6px);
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
        "最近打开的文件": "最近打开的文件",
        "本地目录": "本地目录",
        "读写": "读写",
        "只读": "只读",
        "最近文件": "最近文件",
        "暂无最近文件": "暂无最近文件",
        "删除": "删除",
        "刷新": "刷新",
        "刷新中…": "刷新中…",
        "重置时间": "重置时间",
        "最后更新": "最后更新",
        "仓库名称": "仓库名称",
        "仓库地址": "仓库地址",
        "添加仓库": "添加仓库",
        "新增远程仓库": "新增远程仓库",
        "填入示例": "填入示例",
        "远程仓库": "远程仓库",
        "使用量": "使用量",
        "已连接": "已连接",
        "未连接": "未连接",
        "连接": "连接",
        "下载": "下载",
        "保存": "保存",
        "另存": "另存",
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
        "读取中…": "读取中…",
        "下载中…": "下载中…",
        "导入中…": "导入中…",
        "解析中…": "解析中…",
        "渲染中（{current}/{total}）": "渲染中（{current}/{total}）",
        "下载失败：{reason}": "下载失败：{reason}",
        "导入失败：{reason}": "导入失败：{reason}",
        "解析失败：{reason}": "解析失败：{reason}",
        "渲染失败：{reason}": "渲染失败：{reason}",
        "同名文件或文件夹已存在": "同名文件或文件夹已存在",
        "名称不能为空，且不能包含 / \\ .. 等字符": "名称不能为空，且不能包含 / \\ .. 等字符",
        "草稿保存失败，内容保留在当前页面": "草稿保存失败，内容保留在当前页面",
        "保存全部": "保存全部",
        "取消保存全部": "取消保存全部",
        "未保存": "未保存",
        "不保存": "不保存",
        "新增": "新增",
        "确定": "确定",
        "是否要保存《{name}》的修改？": "是否要保存《{name}》的修改？",
        "确定从最近文件中删除《{name}》吗？": "确定从最近文件中删除《{name}》吗？",
        "确定删除《{name}》吗？此操作不可撤销。": "确定删除《{name}》吗？此操作不可撤销。",
        "重命名为": "重命名为",
        "新文件夹名称": "新文件夹名称",
        "以下草稿未能保存：": "以下草稿未能保存：",
        "新增文件夹": "新增文件夹",
        "全部折叠": "全部折叠",
        "全部展开": "全部展开",
        "收起": "收起",
        "展开": "展开",
        "命名": "命名",
        "复制": "复制",
        "复制路径": "复制路径",
        "已放弃全部未保存修改": "已放弃全部未保存修改",
        "已保存全部草稿": "已保存全部草稿",
        "部分草稿未能保存": "部分草稿未能保存",
        "已重命名": "已重命名",
        "已复制": "已复制",
        "文件已删除": "文件已删除",
        "已新增文件夹": "已新增文件夹",
        "路径已复制": "路径已复制"
    },
    "en": {
        "资源管理器": "Resource Explorer",
        "无打开的文件夹": "No folder open",
        "尚未打开文件夹。": "No folder has been opened yet.",
        "打开文件夹": "Open Folder",
        "打开单个 .txt 文件": "Open a .txt file",
        "打开最近的文件": "Open Recent",
        "最近打开的文件": "Recently Opened",
        "本地目录": "Local Folder",
        "读写": "Read-write",
        "只读": "Read-only",
        "最近文件": "Recent Files",
        "暂无最近文件": "No recent files",
        "删除": "Delete",
        "刷新": "Refresh",
        "刷新中…": "Refreshing…",
        "重置时间": "Reset time",
        "最后更新": "Updated",
        "仓库名称": "Repository Name",
        "仓库地址": "Repository URL",
        "添加仓库": "Add Repository",
        "新增远程仓库": "Add Remote Repository",
        "填入示例": "Fill Example",
        "远程仓库": "Remote Repositories",
        "使用量": "Usage",
        "已连接": "Connected",
        "未连接": "Not connected",
        "连接": "Connect",
        "下载": "Download",
        "保存": "Save",
        "另存": "Save As",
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
        "读取中…": "Loading…",
        "下载中…": "Downloading…",
        "导入中…": "Importing…",
        "解析中…": "Parsing…",
        "渲染中（{current}/{total}）": "Rendering ({current}/{total})",
        "下载失败：{reason}": "Download failed: {reason}",
        "导入失败：{reason}": "Import failed: {reason}",
        "解析失败：{reason}": "Parse failed: {reason}",
        "渲染失败：{reason}": "Render failed: {reason}",
        "同名文件或文件夹已存在": "A file or folder with the same name already exists",
        "名称不能为空，且不能包含 / \\ .. 等字符": "Name cannot be empty or contain / \\ .. characters",
        "草稿保存失败，内容保留在当前页面": "Draft save failed; the content is kept on this page",
        "保存全部": "Save All",
        "取消保存全部": "Discard All Drafts",
        "未保存": "Unsaved",
        "不保存": "Don't Save",
        "新增": "Create",
        "确定": "OK",
        "是否要保存《{name}》的修改？": "Save changes to “{name}”?",
        "确定从最近文件中删除《{name}》吗？": "Remove “{name}” from recent files?",
        "确定删除《{name}》吗？此操作不可撤销。": "Delete “{name}”? This cannot be undone.",
        "重命名为": "Rename to",
        "新文件夹名称": "New folder name",
        "以下草稿未能保存：": "These drafts could not be saved: ",
        "新增文件夹": "New Folder",
        "全部折叠": "Collapse All",
        "全部展开": "Expand All",
        "收起": "Collapse",
        "展开": "Expand",
        "命名": "Rename",
        "复制": "Copy",
        "复制路径": "Copy Path",
        "已放弃全部未保存修改": "All unsaved changes discarded",
        "已保存全部草稿": "All drafts saved",
        "部分草稿未能保存": "Some drafts could not be saved",
        "已重命名": "Renamed",
        "已复制": "Copied",
        "文件已删除": "File deleted",
        "已新增文件夹": "Folder created",
        "路径已复制": "Path copied"
    }
}
</i18n>
