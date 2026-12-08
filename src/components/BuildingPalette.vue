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
    /* 位于底部工作面板内：不再是浮在视口底部的居中浮层 */
    position: static;
    width: 100%;
    min-width: 0;
    background: transparent;
    color: var(--wb-text);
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
    background: rgba(255, 255, 255, 0.05);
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
        color: var(--wb-text-muted);
        line-height: 1;
    }

    &:hover {
        background: var(--wb-hover);
        border-color: var(--wb-accent);
    }

    &.selected {
        border-color: var(--wb-accent);
        background: var(--wb-active);
    }

    &.disabled {
        opacity: 0.35;
        cursor: not-allowed;
        &:hover {
            border-color: transparent;
            background: rgba(255, 255, 255, 0.05);
        }
    }

    &.palette-action {
        margin-left: 6px;
        border-color: var(--wb-border);
        &:hover {
            border-color: var(--wb-warning);
            background: rgba(255, 207, 107, 0.12);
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
        color: var(--wb-warning);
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
    background: transparent;
    border: 1px solid transparent;
    border-radius: 3px;
    color: var(--wb-text-dim);
    padding: 3px 8px;
    font-size: 0.8rem;
    cursor: pointer;
    display: flex;
    align-items: baseline;
    gap: 3px;

    .cat-num {
        color: var(--wb-accent);
        font-weight: bold;
    }

    &:hover {
        background: var(--wb-hover);
        color: var(--wb-text);
    }

    &.active {
        background: var(--wb-active);
        border-color: var(--wb-accent);
        color: var(--wb-text);
    }
}
</style>
