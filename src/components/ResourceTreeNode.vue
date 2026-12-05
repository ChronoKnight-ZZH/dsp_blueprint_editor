<template>
    <div class="tree-node">
        <div
            v-if="node.kind === 'dir'"
            class="tree-row dir"
            :style="{ paddingLeft: `${level * 16}px` }"
            @click="onToggle"
        >
            <span class="twisty">{{ expanded ? "▾" : "▸" }}</span>
            <span class="label">{{ node.name }}</span>
            <span v-if="loading" class="hint">…</span>
        </div>

        <button
            v-else
            class="tree-row file"
            :class="{ disabled: !node.openable }"
            :style="{ paddingLeft: `${level * 16 + 16}px` }"
            :disabled="!node.openable"
            @click="onOpen"
        >
            {{ node.name }}
        </button>

        <!-- 递归自引用：SFC 按文件名解析 ResourceTreeNode -->
        <template v-if="node.kind === 'dir' && expanded">
            <ResourceTreeNode
                v-for="child in childNodes"
                :key="child.key"
                :node="child"
                :level="level + 1"
                @open="emit('open', $event)"
                @toggle="emit('toggle', $event)"
            />
        </template>
    </div>
</template>

<script setup lang="ts">
/**
 * 目录树节点：只负责渲染、展开与转发事件。
 *
 * 两条约束来自 P0 契约：
 * - 不写 `props.node`（`vue/no-mutating-props` 是 error）：懒加载结果放组件内 `childNodes`，
 *   `loaded` 标记也放本地，父级数据保持只读；
 * - 远程目录由 `buildRepoTree` 预置 `children`、没有 `loadChildren`，必须先判断存在再调用，
 *   否则本地/远程混用时 TypeError。
 */
import { ref } from "vue";
import type { ResourceTreeNode } from "@/resources/types";

const props = defineProps<{
    node: ResourceTreeNode;
    level: number;
}>();

const emit = defineEmits<{
    (e: "open", node: ResourceTreeNode): void;
    (e: "toggle", node: ResourceTreeNode): void;
}>();

const expanded = ref(false);
const loading = ref(false);
// 远程节点进来就带 children；本地子目录首层为空，靠 loadChildren 填
const childNodes = ref<ResourceTreeNode[]>(props.node.children ?? []);
const loadedOnce = ref(Boolean(props.node.loaded));

async function onToggle() {
    const node = props.node;
    if (node.kind !== "dir") return;

    if (node.loadChildren && !loadedOnce.value) {
        loading.value = true;
        try {
            childNodes.value = await node.loadChildren();
            loadedOnce.value = true;
        } catch {
            // 单个目录失败保持收起，不冒泡成未处理的 Promise rejection
            return;
        } finally {
            loading.value = false;
        }
    }

    expanded.value = !expanded.value;
    emit("toggle", node);
}

function onOpen() {
    if (props.node.kind === "file" && props.node.openable) {
        emit("open", props.node);
    }
}
</script>

<style lang="scss" scoped>
.tree-row {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    padding: 2px 4px;
    border: none;
    border-radius: 3px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;

    &:hover {
        background: #ffffff1a;
    }

    &.disabled {
        opacity: 0.45;
        cursor: default;

        &:hover {
            background: transparent;
        }
    }
}

.twisty {
    width: 12px;
    flex: none;
    opacity: 0.7;
}

.label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.hint {
    opacity: 0.6;
}
</style>
