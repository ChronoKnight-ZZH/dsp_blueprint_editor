<template>
    <div v-if="variant === 'sidebar'" class="overview overview-sidebar">
        <header>
            <span>{{ t("包含设施") }}</span>
            <strong>{{ t("{total} 个设施", { total: totalText }) }}</strong>
        </header>
        <ul>
            <li
                v-for="[itemId, count] in buildingCounter"
                :key="itemId"
                tabindex="0"
                :title="
                    itemId === FOUNDATION_ITEM_ID
                        ? t('地基不可在此剔除')
                        : `${itemName(itemId)} × ${count}`
                "
                :aria-label="
                    itemId === FOUNDATION_ITEM_ID
                        ? t('地基不可在此剔除')
                        : `${itemName(itemId)} × ${count}`
                "
                @contextmenu.prevent="onIconContextMenu(itemId)"
            >
                <BuildingIcon
                    :icon-id="itemIconId(itemId)"
                    :alt="itemName(itemId)"
                />
                <span>{{ count }}</span>
            </li>
        </ul>
    </div>
    <div v-else class="overview overview-panel">
        <h2 class="overview-header">
            <span class="overview-title">{{ t("包含设施") }}</span>
        </h2>
        <div class="overview-hint">
            {{ t("右键点击剔除") }}
        </div>
        <p>{{ t("共{total}个", { total }) }}</p>
        <div class="overview-icons">
            <span
                v-for="[itemId, count] in buildingCounter"
                :key="itemId"
                class="overview-icon-item"
                :title="
                    itemId === FOUNDATION_ITEM_ID
                        ? t('地基不可在此剔除')
                        : t('右键删除全部此类建筑')
                "
                @contextmenu.prevent="onIconContextMenu(itemId)"
            >
                <BuildingIcon
                    :icon-id="itemIconId(itemId)"
                    :alt="itemName(itemId)"
                    :count="count"
                />
            </span>
        </div>
    </div>
</template>

<script lang="ts" setup>
import { computed, inject, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { commandQueueKey } from "@/define";
import type { CommandQueue } from "@/render/command";
import BuildingIcon from "./BuildingIcon.vue";
import { itemIconId } from "@/data/icons";
import { itemName } from "@/i18n";

const { t } = useI18n();

const emit = defineEmits<{
    (e: "remove-by-item", itemId: number): void;
}>();

/**
 * 展示变体：
 * - `panel`（默认）：底部工作面板用的旧版式，标题右侧是操作提示、下面单列总数；
 * - `sidebar`：右侧信息页版式，标题与设施数并排一行，省掉提示行（提示挂在图标 title 上）。
 */
const props = withDefaults(
    defineProps<{
        variant?: "panel" | "sidebar";
    }>(),
    { variant: "panel" }
);
const variant = computed(() => props.variant);

const commandQueueRef = inject(commandQueueKey)!;

/**
 * 设施列表的数据源：`commandQueue.data.buildings`（建筑）与
 * `data.reformData.rects`（地基，按矩形瓦片数计入）。
 *
 * 生命周期：`parseBp` 替换 `data` → App 的 `commandQueue` computed 重建实例；
 * 之后每条命令（含 silent）只保证 `stateVersion` 递增，`execVersion` 仅非 silent 递增。
 * 因此这里不能只订阅 `execVersion`，也不能在 setup 时把队列解包成常量：
 * - 载入新蓝图 → 访问注入的 queue ref 才能拿到新实例；
 * - 任意命令 → 读 `statsTick` 才能收到更新。
 * `statsTick` 是 `stateVersion` 的 50ms 防抖镜像：连续删除时只统计最后一次，
 * 避免每次命令都完整遍历建筑数组。
 */
const statsTick = ref(0);
let statsTimer: number | null = null;
let lastQueue: CommandQueue | null = null;

const flushStats = () => {
    if (statsTimer !== null) {
        window.clearTimeout(statsTimer);
        statsTimer = null;
    }
    statsTick.value++;
};

watch(
    () => commandQueueRef.value?.stateVersion.value,
    () => {
        const queue = commandQueueRef.value;
        if (queue !== lastQueue) {
            lastQueue = queue;
            flushStats();
            return;
        }
        if (statsTimer === null) statsTimer = window.setTimeout(flushStats, 50);
    },
    { immediate: true }
);

onUnmounted(() => {
    if (statsTimer !== null) {
        window.clearTimeout(statsTimer);
        statsTimer = null;
    }
});

const currentQueue = () => {
    const q = commandQueueRef.value;
    // 只跟防抖后的信号走；直接读 stateVersion 会让防抖失效
    statsTick.value;
    return q;
};

/** 地基对应的 itemId（items 表中 "地基"） */
const FOUNDATION_ITEM_ID = 1131;

const onIconContextMenu = (itemId: number) => {
    // 地基来自 reformData（地形改造），不属于 buildings 数组，无法通过剔除命令删除
    if (itemId === FOUNDATION_ITEM_ID) return;
    // 右键列表图标：一键剔除全部同类建筑（可 Ctrl+Z 撤销）
    emit("remove-by-item", itemId);
};

/** 地基瓦片数 = Σ(矩形宽 × 高) */
const foundationTiles = computed(() => {
    const rects = currentQueue()?.data.reformData?.rects;
    if (!rects) return 0;
    let tiles = 0;
    for (const r of rects) tiles += r.w * r.h;
    return tiles;
});

const total = computed(() => {
    // 每次蓝图更新（载入新蓝图 / 任意命令 / 撤销 / 重做）后重新统计
    const queue = currentQueue();
    if (!queue) return 0;
    return queue.data.buildings.length + foundationTiles.value;
});

/** 带千分位的设施总数（侧栏显示用） */
const totalText = computed(() => total.value.toLocaleString());

const buildingCounter = computed(() => {
    const counter = new Map<number, number>();
    const buildings = currentQueue()?.data.buildings;
    if (buildings) {
        for (const b of buildings) {
            const count = counter.get(b.itemId) ?? 0;
            counter.set(b.itemId, count + 1);
        }
    }
    // 地基按瓦片数作为一项建筑计入列表
    const tiles = foundationTiles.value;
    if (tiles > 0)
        counter.set(
            FOUNDATION_ITEM_ID,
            (counter.get(FOUNDATION_ITEM_ID) ?? 0) + tiles
        );
    return counter;
});
</script>

<style>
.overview-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}

/* 侧栏变体：标题与设施数靠左并排，不要把设施数顶到最右边 */
.overview-sidebar .overview-header {
    justify-content: flex-start;
    gap: 12px;
}

/* 标题不参与压缩：提示文案很长时会把标题挤成竖排 */
.overview-title {
    flex: none;
    white-space: nowrap;
}

.overview-total {
    font-size: 0.85rem;
    font-weight: normal;
    color: rgba(255, 255, 255, 0.75);
    white-space: nowrap;
}

.overview-hint {
    font-size: 0.78rem;
    font-weight: normal;
    color: rgba(255, 255, 255, 0.55);
    white-space: nowrap;
}

.overview-icons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
}

.overview-icon-item {
    display: inline-block;
    cursor: context-menu;
    border-radius: 4px;

    &:hover {
        outline: 1px solid rgba(230, 80, 80, 0.7);
    }
}
</style>

<i18n>
{
    "zh": {
        "共{total}个": "共{total}个",
        "{total} 个设施": "{total} 个设施",
        "右键点击剔除": "右键点击建筑可剔除；右键图标删除全部同类",
        "右键删除全部此类建筑": "右键一键删除全部此类建筑（可撤销）",
        "地基不可在此剔除": "地基（地形改造），按瓦片计数，不可在此剔除",
    },
    "en": {
        "共{total}个": "{total} in total",
        "{total} 个设施": "{total} facilities",
        "右键点击剔除": "Right-click a building to remove it; right-click an icon to remove all of that type",
        "右键删除全部此类建筑": "Right-click to remove all buildings of this type (undoable)",
        "地基不可在此剔除": "Foundation (terrain reform), counted by tile; cannot be removed here",
    },
    "fr": {
        "共{total}个": "{total} au total",
        "{total} 个设施": "{total} installations",
        "右键点击剔除": "Clic droit sur un bâtiment pour le retirer ; clic droit sur une icône pour tout retirer du même type",
        "右键删除全部此类建筑": "Clic droit pour retirer tous les bâtiments de ce type (annulable)",
        "地基不可在此剔除": "Fondation (terrain), comptée par tuile ; suppression impossible ici",
    }
}
</i18n>
