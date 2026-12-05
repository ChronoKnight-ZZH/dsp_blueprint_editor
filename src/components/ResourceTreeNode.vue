<template>
    <div class="tree-node">
        <div
            v-if="node.kind === 'dir'"
            class="tree-row dir"
            :class="{ selected: selectedKey === node.key }"
            :style="{ paddingLeft: `${6 + level * 12}px` }"
            @click="onDirClick"
        >
            <span class="chevron">{{ expanded ? "▾" : "▸" }}</span>
            <span class="label">{{ node.name }}</span>
            <span v-if="loading" class="hint">…</span>
            <span v-else-if="truncated && !expanded" class="hint" :title="t('已超过 3 层，已截断')">
                {{ t("已超过 3 层，已截断") }}
            </span>
        </div>

        <button
            v-else
            class="tree-row file"
            :class="{ disabled: !node.openable }"
            :style="{ paddingLeft: `${16 + level * 12}px` }"
            :disabled="!node.openable"
            @click="onOpen"
            @contextmenu.prevent="onContextMenu"
        >
            <span class="file-icon">≡</span>
            <span class="label">{{ node.name }}</span>
        </button>

        <!-- 递归自引用：SFC 按文件名解析 ResourceTreeNode -->
        <template v-if="node.kind === 'dir' && expanded">
            <ResourceTreeNode
                v-for="child in node.children ?? []"
                :key="child.key"
                :node="child"
                :level="level + 1"
                :expanded-keys="expandedKeys"
                :loading-keys="loadingKeys"
                :truncated-keys="truncatedKeys"
                :selected-key="selectedKey"
                @toggle="emit('toggle', $event)"
                @select="emit('select', $event)"
                @open="emit('open', $event)"
                @contextmenu="emit('contextmenu', $event)"
            />
        </template>
    </div>
</template>

<script setup lang="ts">
/**
 * 目录树节点：只负责渲染与转发事件。
 *
 * 展开、加载、选中、截断提示都由 ResourceExplorer 持有并通过 props 下发：
 * 「全部展开 / 全部折叠」需要从外部一次改掉所有节点的状态，节点自己保存状态就做不到。
 * 子节点直接读 `node.children`，懒加载结果由父级写入，这里不改 props。
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { ResourceTreeNode } from "@/resources/types";

const { t } = useI18n();

const props = defineProps<{
    node: ResourceTreeNode;
    level: number;
    expandedKeys: ReadonlySet<string>;
    loadingKeys: ReadonlySet<string>;
    truncatedKeys: ReadonlySet<string>;
    selectedKey: string;
}>();

const emit = defineEmits<{
    (e: "toggle", node: ResourceTreeNode): void;
    (e: "select", node: ResourceTreeNode): void;
    (e: "open", node: ResourceTreeNode): void;
    (e: "contextmenu", payload: { node: ResourceTreeNode; x: number; y: number }): void;
}>();

const expanded = computed(() => props.expandedKeys.has(props.node.key));
const loading = computed(() => props.loadingKeys.has(props.node.key));
const truncated = computed(() => props.truncatedKeys.has(props.node.key));

function onDirClick() {
    emit("select", props.node);
    emit("toggle", props.node);
}

function onOpen() {
    if (props.node.kind === "file" && props.node.openable) {
        emit("open", props.node);
    }
}

function onContextMenu(event: MouseEvent) {
    emit("contextmenu", { node: props.node, x: event.clientX, y: event.clientY });
}
</script>

<style lang="scss" scoped>
.tree-row {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    height: 22px;
    /* 缩进是内联 padding-left：必须 border-box，否则每层右移撑出横向滚动条 */
    box-sizing: border-box;
    padding: 0 4px;
    border: 0;
    border-radius: 3px;
    /* 关闭原生按钮外观，否则 disabled 的 .txt 会带一层灰色系统底色 */
    appearance: none;
    -webkit-appearance: none;
    background: transparent;
    color: #d8dde3;
    font: inherit;
    font-size: 0.82rem;
    text-align: left;
    cursor: pointer;

    &:hover {
        background: #ffffff12;
    }

    &.selected {
        background: #64a0dc2b;
    }

    &.disabled,
    &:disabled {
        opacity: 0.45;
        background: transparent;
        cursor: default;

        &:hover {
            background: transparent;
        }
    }
}

.chevron {
    flex: none;
    width: 12px;
    color: #cfd6dd;
    font-size: 0.7rem;
    opacity: 0.8;
}

.file-icon {
    flex: none;
    width: 14px;
    color: #8fa3b8;
    font-size: 0.8rem;
    text-align: center;
}

.label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.hint {
    flex: none;
    margin-left: 4px;
    color: #ffffff66;
    font-size: 0.68rem;
    white-space: nowrap;
}
</style>

<i18n>
{
    "zh": {
        "已超过 3 层，已截断": "已超过 3 层，已截断"
    },
    "en": {
        "已超过 3 层，已截断": "Deeper than 3 levels; truncated"
    }
}
</i18n>
