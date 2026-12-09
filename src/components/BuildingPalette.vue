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
.building-palette {
    /* 外观旋钮：默认值 = 新版底部工作面板；旧布局（src/legacy/AppLegacy.vue）
       在根节点挂 .legacy 覆盖回 acec964 的浮动样式，逻辑共用一份。 */
    --bp-panel-bg: transparent;
    --bp-text: var(--wb-text);
    --bp-text-dim: var(--wb-text-dim);
    --bp-muted: var(--wb-text-muted);
    --bp-accent: var(--wb-accent);
    --bp-cat-num: var(--wb-accent);
    --bp-warning: var(--wb-warning);
    --bp-tile-bg: rgba(255, 255, 255, 0.05);
    --bp-tile-hover-bg: var(--wb-hover);
    --bp-tile-hover-border: var(--wb-accent);
    --bp-tile-active-bg: var(--wb-active);
    --bp-cat-bg: transparent;
    --bp-cat-hover-bg: var(--wb-hover);
    --bp-cat-active-bg: var(--wb-active);
    --bp-action-border: var(--wb-border);
    --bp-action-hover-border: var(--wb-warning);
    --bp-action-hover-bg: rgba(255, 207, 107, 0.12);

    /* 位于底部工作面板内：不再是浮在视口底部的居中浮层 */
    position: static;
    width: 100%;
    min-width: 0;
    background: var(--bp-panel-bg);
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
    border-top: 1px solid var(--wb-border-soft);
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
   取值冻结自提交 acec964：浮在视口底部居中、深色半透明底、方块色块与 #222 分类条。 */
.building-palette.legacy {
    --bp-panel-bg: #000000c0;
    --bp-text: #ffffff;
    --bp-text-dim: #aaa;
    --bp-muted: #888;
    --bp-accent: #4af;
    --bp-cat-num: #64a0dc;
    --bp-warning: #f90;
    --bp-tile-bg: #1a1a2e;
    --bp-tile-hover-bg: #2a2a4e;
    --bp-tile-hover-border: #4a8;
    --bp-tile-active-bg: #2a3a5e;
    --bp-cat-bg: #222;
    --bp-cat-hover-bg: #333;
    --bp-cat-active-bg: #2a3a5e;
    --bp-action-border: #555;
    --bp-action-hover-border: #f90;
    --bp-action-hover-bg: #2e2a22;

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
