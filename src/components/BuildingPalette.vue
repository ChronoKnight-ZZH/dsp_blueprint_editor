<template>
    <div class="building-palette" :class="{ collapsed }">
        <div class="palette-buildings">
            <button
                v-for="(b, i) in currentBuildings"
                :key="b.itemId"
                v-show="!collapsed"
                class="palette-building"
                :class="{ disabled: b.disabled, selected: isSelected(b) }"
                :title="b.disabled ? t('暂不支持') : t(b.nameKey)"
                @click="onSelect(b)"
            >
                <BuildingIcon :icon-id="b.itemId" :alt="t(b.nameKey)" />
                <span class="fn-key">F{{ i + 1 }}</span>
            </button>
            <template v-if="isFoundationCategory">
                <button
                    v-show="!collapsed"
                    class="palette-building palette-action"
                    :title="t('导入照片生成地基蓝图')"
                    @click="emit('import-photo')"
                >
                    <span class="action-icon">照片</span>
                    <span class="fn-key">{{ t("导入照片") }}</span>
                </button>
                <button
                    v-show="!collapsed"
                    class="palette-building palette-action"
                    :title="t('自定义色槽 RGBA')"
                    @click="emit('open-rgba')"
                >
                    <span class="action-icon">RGBA</span>
                    <span class="fn-key">{{ t("RGBA 上色") }}</span>
                </button>
            </template>
        </div>
        <div class="palette-categories">
            <button
                v-for="cat in buildingCategories"
                :key="cat.key"
                class="palette-category"
                :class="{ active: placement.categoryIndex === cat.key }"
                @click="onCategory(cat.key)"
            >
                <span class="cat-num">{{ cat.key }}</span>
                <span class="cat-name">{{ t(cat.nameKey) }}</span>
            </button>
        </div>
    </div>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import BuildingIcon from "./BuildingIcon.vue";
import {
    buildingCategories,
    CategoryBuilding,
} from "@/data/buildingCategories";
import {
    usePlacement,
    selectBuilding,
    selectFoundation,
} from "@/editor/placementState";

const { t } = useI18n();
const placement = usePlacement();

const emit = defineEmits<{
    (e: "import-photo"): void;
    (e: "open-rgba"): void;
}>();

const currentBuildings = computed(() => {
    const cat = buildingCategories.find(
        (c) => c.key === placement.categoryIndex
    );
    return cat ? cat.buildings : [];
});

const isFoundationCategory = computed(() => placement.categoryIndex === 9);

const isSelected = (b: CategoryBuilding) =>
    placement.selectedItemId === b.itemId &&
    (b.foundation
        ? placement.mode === "reforming"
        : placement.mode === "placing");

const onSelect = (b: CategoryBuilding) => {
    if (b.disabled) return;
    if (isSelected(b)) {
        // Clicking the selected building again exits placing
        placement.mode = "idle";
        placement.selectedItemId = null;
        placement.selectedModelIndex = null;
    } else if (b.foundation) {
        selectFoundation();
    } else {
        selectBuilding(b.itemId, b.modelIndex);
    }
};

const collapsed = ref(true); // 进入编辑模式即折叠
function collapse() {
    collapsed.value = true;
}
function expand() {
    collapsed.value = false;
}
/** 点击分类：切换分类并展开 */
const onCategory = (key: number) => {
    placement.categoryIndex = key;
    collapsed.value = false;
};
defineExpose({ collapse, expand });
</script>

<style lang="scss" scoped>
@import "./_game-window";
.building-palette {
    /* 外观旋钮：深色磨砂玻璃配色与通用弹窗同源（_game-window.scss）。
       旧布局（.legacy）只覆盖布局，颜色不再分叉。 */
    --bp-text: #e5e6e6;
    --bp-text-dim: #b9c5cb;
    --bp-muted: rgba(197, 222, 244, 0.65);
    --bp-accent: rgba(183, 216, 245, 0.72);
    --bp-cat-num: #9fe6ff;
    --bp-warning: #ffd794;
    --bp-tile-bg: rgba(7, 31, 63, 0.3);
    --bp-tile-hover-bg: rgba(17, 58, 101, 0.4);
    --bp-tile-hover-border: rgba(184, 216, 244, 0.52);
    --bp-tile-active-bg: rgba(54, 111, 168, 0.34);
    --bp-cat-bg: rgba(8, 32, 63, 0.3);
    --bp-cat-hover-bg: rgba(95, 151, 204, 0.24);
    --bp-cat-active-bg: rgba(54, 111, 168, 0.34);
    --bp-action-border: rgba(155, 199, 236, 0.3);
    --bp-action-hover-border: rgba(255, 207, 107, 0.7);
    --bp-action-hover-bg: rgba(255, 207, 107, 0.12);

    /* 位于底部工作面板内：不再是浮在视口底部的居中浮层 */
    position: static;
    width: 100%;
    min-width: 0;
    @include dsp-window-fill;
    border: 1px solid rgba(196, 244, 255, 0.42);
    color: var(--bp-text);
    user-select: none;

    /* 折叠态只保留分类行；建筑按钮本身用 v-show 隐藏，外层留白一并去掉 */
    &.collapsed .palette-buildings {
        display: none;
    }
}

.palette-buildings {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
    gap: 2px;
    padding: 6px 8px;
    overflow-x: auto;
}

.palette-building {
    position: relative;
    flex: none;
    background: var(--bp-tile-bg);
    border: 2px solid transparent;
    border-radius: 3px;
    padding: 2px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    transition: border-color 0.1s, background 0.1s;

    .icon {
        width: 2.25rem;
        height: 2.25rem;
        img {
            width: 100%;
            height: 100%;
            object-fit: contain;
        }
    }

    .fn-key {
        font-size: 0.65rem;
        color: var(--bp-muted);
        line-height: 1;
    }

    &:hover {
        background: var(--bp-tile-hover-bg);
        border-color: var(--bp-tile-hover-border);
    }

    &.selected {
        border-color: var(--bp-accent);
        background: var(--bp-tile-active-bg);
    }

    &.disabled {
        opacity: 0.35;
        cursor: not-allowed;
        &:hover {
            border-color: transparent;
            background: var(--bp-tile-bg);
        }
    }

    &.palette-action {
        margin-left: 6px;
        border-color: var(--bp-action-border);
        &:hover {
            border-color: var(--bp-action-hover-border);
            background: var(--bp-action-hover-bg);
        }
    }

    .action-icon {
        width: 2.25rem;
        height: 2.25rem;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 0.68rem;
        font-weight: bold;
        letter-spacing: 0.5px;
        color: var(--bp-warning);
        line-height: 1;
    }
}

.palette-categories {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
    gap: 2px;
    padding: 0 8px 6px;
    border-top: 1px solid rgba(155, 199, 236, 0.2);
    padding-top: 6px;
}

.palette-category {
    background: var(--bp-cat-bg);
    border: 1px solid transparent;
    border-radius: 3px;
    color: var(--bp-text-dim);
    padding: 3px 8px;
    font-size: 0.8rem;
    cursor: pointer;
    display: flex;
    align-items: baseline;
    gap: 3px;

    .cat-num {
        color: var(--bp-cat-num);
        font-weight: bold;
    }

    &:hover {
        background: var(--bp-cat-hover-bg);
        color: var(--bp-text);
    }

    &.active {
        background: var(--bp-cat-active-bg);
        border-color: var(--bp-accent);
        color: var(--bp-text);
    }
}

/* ---------- 旧布局皮肤（src/legacy/AppLegacy.vue 在根节点挂 .legacy） ----------
   配色已与新版统一为玻璃风，这里只保留「浮在视口底部居中」的布局差异。 */
.building-palette.legacy {
    position: absolute;
    bottom: 0;
    left: 50%;
    right: auto;
    transform: translateX(-50%);
    width: max-content;
    max-width: 100vw;
    z-index: 10;

    .palette-buildings {
        flex-wrap: nowrap;
        padding: 4px 8px;
    }

    /* 旧版折叠时不隐藏整行，靠按钮自己的 v-show 留出这一段留白 */
    &.collapsed .palette-buildings {
        display: flex;
    }

    .palette-building {
        flex: 0 1 auto;
        border-radius: 0;
    }

    .palette-categories {
        flex-wrap: nowrap;
        gap: 1px;
        padding: 0 8px 4px;
        border-top: 0;
    }

    .palette-category {
        border: 0;
        border-radius: 0;
    }
}
</style>
