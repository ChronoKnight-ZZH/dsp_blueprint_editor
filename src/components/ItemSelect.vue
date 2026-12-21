<template>
    <span
        @click="openModal = true"
        class="icon-select"
        ref="handler"
        tabindex="0"
        role="listbox"
        v-bind="$attrs"
    >
        <BuildingIcon
            v-if="props.itemId !== null"
            :icon-id="itemIconId(props.itemId)"
            :alt="itemName(props.itemId)"
        />
        <span class="icon" v-else>
            <div class="icon-placeholder"></div>
        </span>
    </span>
    <Teleport to="body">
        <dialog
            ref="dialog"
            class="item-picker"
            tabindex="-1"
            aria-modal="true"
            :aria-label="t('物品选取')"
            @close="onDialogClose"
            @click="onDialogClick"
        >
            <div class="station-frame" aria-hidden="true"></div>
            <header class="station-heading">
                <h2>{{ t("物品选取") }}</h2>
                <button
                    type="button"
                    :title="t('关闭')"
                    :aria-label="t('关闭物品选取')"
                    @click="close"
                >
                    <img
                        class="station-sprite"
                        src="@/assets/icons/ui/ui-x-icon.png"
                        alt=""
                        draggable="false"
                    />
                </button>
            </header>
            <nav :aria-label="t('物品分类')">
                <button
                    type="button"
                    :aria-pressed="page === 1"
                    :title="t('组件公式')"
                    @click="page = 1"
                >
                    <img
                        class="station-sprite"
                        src="@/assets/icons/ui/ui-component-icon.png"
                        alt=""
                        draggable="false"
                    />
                    <span>{{ t("组件公式") }}</span>
                </button>
                <button
                    type="button"
                    :aria-pressed="page === 2"
                    :title="t('建筑公式')"
                    @click="page = 2"
                >
                    <img
                        class="station-sprite"
                        src="@/assets/icons/ui/ui-factory-icon.png"
                        alt=""
                        draggable="false"
                    />
                    <span>{{ t("建筑公式") }}</span>
                </button>
            </nav>
            <div
                class="item-picker-grid"
                role="grid"
                :aria-label="t('物品图标网格')"
            >
                <template v-for="(cell, index) in gridCells" :key="index">
                    <button
                        v-if="cell"
                        type="button"
                        role="gridcell"
                        :title="itemName(cell.id)"
                        :aria-label="itemName(cell.id)"
                        :aria-pressed="props.itemId === cell.id"
                        @click="selected(cell)"
                    >
                        <BuildingIcon
                            :icon-id="itemIconId(cell.id)"
                            :alt="itemName(cell.id)"
                        />
                    </button>
                    <span v-else />
                </template>
            </div>
        </dialog>
    </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import { Item } from "@/data";
import { items } from "@/data/itemsData";
import { itemIconId } from "@/data/icons";
import { itemName } from "@/i18n";
import BuildingIcon from "./BuildingIcon.vue";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const handler = ref<undefined | HTMLElement>(undefined);
const dialog = ref<HTMLDialogElement | null>(null);

const props = defineProps<{ itemId: number | null }>();
const emit = defineEmits<{
    (event: "update:itemId", id: number | null): void;
}>();

const openModal = ref(false);
watch(openModal, (o) => {
    if (!o) handler.value?.focus();
});
watchEffect(() => {
    const d = dialog.value;
    if (!d) return;
    if (openModal.value) {
        if (!d.open) {
            d.showModal();
            d.focus();
        }
    } else if (d.open) {
        d.close();
    }
});

const close = () => {
    if (!openModal.value) return;
    openModal.value = false;
    emit("update:itemId", null);
};
const onDialogClose = () => close();
const onDialogClick = (e: MouseEvent) => {
    if (e.target === dialog.value) close();
};

const page = ref<1 | 2>(1);
/** 14×8 网格：格位来自数据表 `grid: [页, 行, 列]`，空位保留占位格 */
const gridCells = computed<(Item | null)[]>(() => {
    const cells: (Item | null)[] = Array.from({ length: 112 }, () => null);
    for (const item of items) {
        if (item.grid[0] !== page.value) continue;
        const index = (item.grid[1] - 1) * 14 + (item.grid[2] - 1);
        if (index >= 0 && index < cells.length) cells[index] = item;
    }
    return cells;
});

const selected = (i: Item | null) => {
    openModal.value = false;
    emit("update:itemId", i ? i.id : null);
};

/**
 * 供外部（3D 视图里"分流器优先输出口二次左键设置筛选"）直接弹出物品选择弹窗，
 * 无需用户再去点这个图标触发器。
 */
const open = () => {
    openModal.value = true;
};
defineExpose({ open });
</script>

<style lang="scss">
@import "./_icon-select";

/* ---------- 物品选取窗口：游戏内 UIItemPicker（692×522） ---------- */
.item-picker {
    position: fixed;
    inset: 0;
    margin: auto;
    padding: 0;
    border: 0;
    border-radius: 0;
    width: 692px;
    height: 522px;
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px);
    overflow: visible;
    overscroll-behavior: contain;
    background: transparent;
    color: #f4f4f4;
    outline: none;
    font: 14px/1 "DSP Saira", "DSP Chinese", sans-serif;
    isolation: isolate;
}

.item-picker,
.item-picker *,
.item-picker *::before,
.item-picker *::after {
    box-sizing: border-box;
}

.item-picker:focus {
    outline: none;
}

.item-picker :focus-visible {
    outline: 2px solid #8ee1ff;
    outline-offset: 1px;
}

.item-picker::backdrop {
    background: transparent;
}

/* Chromium 的 backdrop-filter 不支持 url(#station-glass)：用 blur + 冷色压暗近似原滤镜 */
.item-picker::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background: linear-gradient(
        180deg,
        #0a263a4d,
        #07182659 55%,
        #06131f66
    );
    -webkit-backdrop-filter: blur(8px) saturate(1.12) brightness(0.62);
    backdrop-filter: blur(8px) saturate(1.12) brightness(0.62);
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-content-3.png")
        9 30 12 12 fill / 9px 30px 12px 12px;
    mask-box-image: url("@/assets/icons/ui/ui-window-content-3.png") 9 30 12 12
        fill / 9px 30px 12px 12px;
}

.station-frame {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: #c4f4ff;
}

.item-picker > .station-frame {
    inset: -1px;
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-border-2.png")
        31 42 25 22 fill / 31px 42px 25px 22px;
    mask-box-image: url("@/assets/icons/ui/ui-window-border-2.png") 31 42 25 22
        fill / 31px 42px 25px 22px;
}

.item-picker button {
    font: inherit;
    border-radius: 0;
}

.item-picker .station-heading h2 {
    position: absolute;
    top: 10px;
    left: 18px;
    height: 25px;
    display: flex;
    align-items: center;
    margin: 0;
    font: 16px/1 "DSP Bold", "DSP Heading", "DSP Chinese", sans-serif;
    font-weight: normal;
}

.station-heading button {
    display: grid;
    place-items: center;
    border: 0;
    padding: 0;
    background: transparent;
    color: #b9efff;
    cursor: pointer;
}

.station-heading button:hover {
    background: #c4f4ff24;
}

.station-heading button:focus-visible {
    outline-offset: -3px;
}

.station-sprite {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
}

.item-picker .station-heading > button {
    position: absolute;
    right: 18px;
    top: 12px;
    width: 21px;
    height: 21px;
    opacity: 0.6;
}

.item-picker .station-heading > button:hover {
    opacity: 1;
}

.item-picker nav {
    position: absolute;
    top: 40px;
    left: 16px;
    display: flex;
}

.item-picker nav button {
    position: relative;
    width: 70px;
    height: 70px;
    border: 0;
    background: transparent;
    padding: 0;
    color: white;
    cursor: pointer;
}

.item-picker nav button[aria-pressed="true"]::before {
    content: "";
    position: absolute;
    inset: 0;
    border-image: url("@/assets/icons/ui/ui-panel-1.png") 14 8 8 14 fill / 14px
        8px 8px 14px;
    opacity: 0.12;
    pointer-events: none;
}

.item-picker nav .station-sprite {
    position: absolute;
    top: 13px;
    left: 19px;
    width: 32px;
    height: 32px;
    opacity: 0.9333;
}

.item-picker nav button:hover .station-sprite,
.item-picker nav button[aria-pressed="true"] .station-sprite {
    opacity: 1;
}

.item-picker nav span {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    height: 24px;
    font-size: 12px;
    line-height: 24px;
    text-align: center;
}

.item-picker-grid {
    position: absolute;
    top: 128px;
    left: 24px;
    width: 644px;
    height: 368px;
    display: grid;
    grid-template-columns: repeat(14, 46px);
    grid-template-rows: repeat(8, 46px);
    background: #111e2080;
}

.item-picker-grid::before {
    content: "";
    position: absolute;
    inset: -8px -7px;
    pointer-events: none;
    border-image: url("@/assets/icons/ui/ui-window-border-4.png") 23 43 26 15 / 23px
        43px 26px 15px;
    opacity: 0.35;
}

.item-picker-grid > * {
    width: 46px;
    height: 46px;
    min-width: 0;
    border: 1px solid #14252855;
    background: #c0e9ff08;
    padding: 3px;
}

.item-picker-grid > button {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
}

.item-picker-grid > button .icon {
    display: block;
    position: relative;
    width: 100%;
    height: 100%;
    padding-bottom: 0;
}

.item-picker-grid > button .icon img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}

.item-picker-grid > button:hover:not(:disabled) {
    background: #8cd7f233;
    outline: 1px solid #b1e5f6;
    outline-offset: -1px;
}

.item-picker-grid > button[aria-pressed="true"] {
    outline: 1px solid #b1e5f6;
    outline-offset: -1px;
}

.item-picker-grid > button:disabled {
    opacity: 0.35;
}

.item-picker .icon-select {
    cursor: pointer;
    display: inline-block;
}
</style>

<i18n>
{
    "zh": {
        "物品选取": "物品选取",
        "关闭": "关闭",
        "关闭物品选取": "关闭物品选取",
        "物品分类": "物品分类",
        "物品图标网格": "物品图标网格"
    },
    "en": {
        "物品选取": "Select Item",
        "关闭": "Close",
        "关闭物品选取": "Close item picker",
        "物品分类": "Item categories",
        "物品图标网格": "Item icon grid"
    }
}
</i18n>
