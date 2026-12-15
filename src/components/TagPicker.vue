<template>
    <Teleport to="body">
        <div
            ref="panelRef"
            class="tag-picker"
            :class="[`tag-picker-${props.mode}`]"
            :style="panelStyle"
            role="dialog"
            aria-modal="false"
            :aria-label="t('图标选取')"
            tabindex="-1"
            @keydown="onKeydown"
        >
            <header class="tag-picker-head">
                <strong>{{ t("图标选取") }}</strong>
                <template v-if="props.mode === 'text'">
                    <button
                        type="button"
                        class="tag-picker-icon-btn tag-picker-pin"
                        :class="{ active: pinned }"
                        :title="
                            pinned
                                ? t('已固定 · 点击后单次插入')
                                : t('固定窗口以连续插入')
                        "
                        :aria-label="t('固定图标选取窗口')"
                        :aria-pressed="pinned"
                        @click="togglePinned"
                    >
                        <img
                            src="@/assets/icons/ui/ui-pin-icon-2.png"
                            alt=""
                            draggable="false"
                        />
                    </button>
                    <!-- 离线模式没有存档科技进度可读，恒为“展示全部”且不可切换 -->
                    <span
                        class="tag-picker-unlock"
                        role="checkbox"
                        aria-checked="true"
                        aria-disabled="true"
                        tabindex="0"
                        :title="t('离线模式显示全部图标，不读取存档科技进度')"
                    >
                        <img
                            src="@/assets/icons/ui/ui-checkbox-on.png"
                            alt=""
                            draggable="false"
                        />
                        {{ t("展示所有的图标") }}
                    </span>
                </template>
                <button
                    v-else
                    type="button"
                    class="tag-picker-icon-btn tag-picker-close"
                    :title="t('关闭')"
                    :aria-label="t('关闭')"
                    @click="emit('close')"
                >
                    <img
                        src="@/assets/icons/ui/ui-close-x-m.png"
                        alt=""
                        draggable="false"
                    />
                </button>
            </header>

            <nav class="tag-picker-tabs" role="tablist">
                <button
                    v-for="cat of availableTagCategories"
                    :key="cat.id"
                    type="button"
                    role="tab"
                    class="tag-picker-tab"
                    :class="{ active: category === cat.id }"
                    :aria-selected="category === cat.id"
                    :aria-label="t(cat.label)"
                    :title="t(cat.label)"
                    @click="selectCategory(cat.id)"
                >
                    <img
                        :src="categoryIcon(cat.id)"
                        alt=""
                        draggable="false"
                    />
                    <span v-if="props.mode === 'thumb'">{{ t(cat.label) }}</span>
                </button>
            </nav>

            <div class="tag-picker-grid" role="grid">
                <template v-for="(entry, cell) in cellItems" :key="cell">
                    <button
                        v-if="entry"
                        :ref="(el) => setCellRef(cell, el)"
                        type="button"
                        role="gridcell"
                        class="tag-picker-cell"
                        :class="[
                            { selected: activeKey === entry.key },
                            tipClass(entry),
                        ]"
                        :title="entry.tag"
                        @click="choose(entry)"
                        @focus="focusCell = cell"
                    >
                        <TagIcon
                            class="tag-picker-cell-icon"
                            :icon-id="entry.iconId"
                        />
                        <span class="tag-picker-tip">
                            <span class="tag-picker-tip-head">
                                <TagIcon :icon-id="entry.iconId" />
                                <b>{{ t(entry.name) }}</b>
                            </span>
                            <code>{{ entry.tag }}</code>
                        </span>
                    </button>
                    <span v-else class="tag-picker-cell tag-picker-empty" />
                </template>
            </div>
        </div>
    </Teleport>
</template>

<script lang="ts" setup>
import {
    computed,
    nextTick,
    onMounted,
    onUnmounted,
    reactive,
    ref,
} from "vue";
import { useI18n } from "vue-i18n";
import {
    TAG_GRID_SIZE,
    TagCategory,
    TagIconEntry,
    availableTagCategories,
    tagIconsByCategory,
    tagIconsByKey,
} from "@/data/iconTags";
import TagIcon from "./TagIcon.vue";

/**
 * 文本图标选择器（游戏内 `UISignalTagPicker` / `UISignalPicker` 的网页版）。
 *
 * 两种模式共用一套 14×10 网格与键盘导航：
 * - `text`：412×388，选中后把 token 插进文本字段；默认固定，可连续插入；
 * - `thumb`：692×614，带分类图标与文字，选中后写回缩略图槽并关闭。
 *
 * 定位用 `fixed` + `transform: scale()`（不用 `zoom`），贴锚点左侧并夹在
 * 视口 8px 边距内；滚动/缩放时重新测量。
 */
const props = defineProps<{
    mode: "text" | "thumb";
    anchor?: Element | null;
    activeKey?: string;
    initialCategory?: TagCategory;
}>();

const emit = defineEmits<{
    (event: "select", entry: TagIconEntry): void;
    /** `outside` 表示点了面板外：此时不要抢回编辑器焦点 */
    (event: "close", reason?: "outside"): void;
}>();

const { t } = useI18n();

const PIN_KEY = "dsp-tag-picker-pinned";
const pinned = ref(readPinned());

function readPinned() {
    try {
        const raw = localStorage.getItem(PIN_KEY);
        return raw === null ? true : raw === "1";
    } catch {
        return true;
    }
}

const initialCategory = (): TagCategory => {
    if (props.initialCategory) return props.initialCategory;
    const hit = props.activeKey
        ? tagIconsByKey.get(props.activeKey)
        : undefined;
    return hit?.category ?? "item";
};

const category = ref<TagCategory>(initialCategory());
const focusCell = ref(-1);
const panelRef = ref<HTMLElement | null>(null);
const cellButtons = new Map<number, HTMLButtonElement>();

const PANEL_SIZE = {
    text: { width: 412, height: 388 },
    thumb: { width: 692, height: 614 },
};

const pos = reactive({ left: 8, top: 8, scale: 1 });

const panelStyle = computed(() => {
    const { width, height } = PANEL_SIZE[props.mode];
    return {
        width: `${width}px`,
        height: `${height}px`,
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        transform: `scale(${pos.scale})`,
        "--cell": props.mode === "text" ? "26px" : "46px",
        "--gap": "1px",
    };
});

const cellMap = computed(() => {
    const map = new Map<number, TagIconEntry>();
    for (const entry of tagIconsByCategory[category.value])
        map.set(entry.cell, entry);
    return map;
});

const cellItems = computed<(TagIconEntry | null)[]>(() => {
    const map = cellMap.value;
    return Array.from(
        { length: TAG_GRID_SIZE },
        (_, cell) => map.get(cell) ?? null
    );
});

/** 顶部两三行向下弹提示，靠右的列右对齐，避免超出面板 */
function tipClass(entry: TagIconEntry) {
    return {
        "tip-below": entry.cell < 42,
        "tip-right": entry.cell % 14 >= 9,
    };
}

const categoryIcons: Record<TagCategory, string> = {
    signal: require("@/assets/icons/ui/ui-warning-icon.png"),
    vein: require("@/assets/icons/ui/ui-vein-icon-256.png"),
    item: require("@/assets/icons/ui/ui-component-icon.png"),
    building: require("@/assets/icons/ui/ui-factory-icon.png"),
    recipe: require("@/assets/icons/ui/ui-select-recipe.png"),
    tech: require("@/assets/icons/ui/ui-tech-icon.png"),
    upgrade1: require("@/assets/icons/ui/ui-upgrade-icon.png"),
    upgrade2: require("@/assets/icons/ui/ui-upgrade-icon.png"),
};

const categoryIcon = (id: TagCategory) => categoryIcons[id];

function updatePosition() {
    const { width, height } = PANEL_SIZE[props.mode];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scale = Math.min(1, (vw - 16) / width, (vh - 16) / height);
    const rect = props.anchor?.getBoundingClientRect();
    const w = width * scale;
    const h = height * scale;
    // 右侧栏的插入按钮：优先放在左边；左边放不下再放右边
    let left = rect ? rect.left - w - 8 : vw - w - 8;
    if (left < 8) left = rect ? rect.right + 8 : 8;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const top = Math.max(
        8,
        Math.min((rect?.top ?? 8) - 36, vh - h - 8)
    );
    pos.left = left;
    pos.top = top;
    pos.scale = scale;
}

function onDocPointerDown(e: PointerEvent) {
    const target = e.target as Node;
    if (panelRef.value?.contains(target)) return;
    if (props.anchor?.contains(target)) return;
    emit("close", "outside");
}

function onViewportChange() {
    updatePosition();
}

function selectCategory(id: TagCategory) {
    category.value = id;
    focusCell.value = tagIconsByCategory[id][0]?.cell ?? -1;
    nextTick(() => focusCellButton());
}

function togglePinned() {
    pinned.value = !pinned.value;
    try {
        localStorage.setItem(PIN_KEY, pinned.value ? "1" : "0");
    } catch {
        // 隐私模式下 localStorage 不可写：只影响本次会话的固定状态
    }
}

function setCellRef(cell: number, el: unknown) {
    if (el instanceof HTMLButtonElement) cellButtons.set(cell, el);
    else cellButtons.delete(cell);
}

function focusCellButton() {
    if (focusCell.value < 0) return;
    cellButtons.get(focusCell.value)?.focus();
}

function choose(entry: TagIconEntry) {
    emit("select", entry);
    if (props.mode === "text" && pinned.value) {
        focusCell.value = entry.cell;
        return;
    }
    emit("close");
}

function onKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
        e.preventDefault();
        emit("close");
        return;
    }
    const delta =
        e.key === "ArrowRight"
            ? 1
            : e.key === "ArrowLeft"
            ? -1
            : e.key === "ArrowDown"
            ? 14
            : e.key === "ArrowUp"
            ? -14
            : 0;
    if (delta !== 0) {
        e.preventDefault();
        moveFocus(delta);
    }
}

function moveFocus(delta: number) {
    const step = delta > 0 ? 1 : -1;
    const start = focusCell.value < 0 ? (delta > 0 ? -1 : TAG_GRID_SIZE) : focusCell.value;
    for (let c = start + delta; c >= 0 && c < TAG_GRID_SIZE; c += step) {
        if (cellMap.value.has(c)) {
            focusCell.value = c;
            cellButtons.get(c)?.focus();
            return;
        }
        // 左右移动不跨行：走到行首/行尾就停
        if (Math.abs(delta) === 1 && Math.floor(c / 14) !== Math.floor(start / 14))
            return;
    }
}

onMounted(() => {
    updatePosition();
    focusCell.value =
        (props.activeKey
            ? tagIconsByCategory[category.value].find(
                  (e) => e.key === props.activeKey
              )?.cell
            : undefined) ??
        tagIconsByCategory[category.value][0]?.cell ??
        -1;
    nextTick(() => {
        panelRef.value?.focus();
        focusCellButton();
    });
    document.addEventListener("pointerdown", onDocPointerDown, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
});

onUnmounted(() => {
    document.removeEventListener("pointerdown", onDocPointerDown, true);
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, true);
});
</script>

<style lang="scss" scoped>
.tag-picker {
    position: fixed;
    z-index: 1300;
    transform-origin: top left;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    padding: 8px 10px 10px;
    background: linear-gradient(
        180deg,
        rgba(28, 38, 50, 0.98),
        rgba(18, 26, 36, 0.98)
    );
    border: 1px solid var(--wb-border, #47515e);
    box-shadow: 0 0 26px rgba(0, 0, 0, 0.55);
    color: var(--wb-text, #e1e8f1);
    font: 13px/1.2 "DSP Saira", "DSP Chinese", sans-serif;
    overflow: visible;
    outline: none;

    button {
        font: inherit;
        color: inherit;
        border: 0;
        border-radius: 0;
        background: transparent;
        cursor: pointer;
    }
}

.tag-picker-head {
    flex: none;
    display: flex;
    align-items: center;
    height: 28px;
    gap: 6px;

    strong {
        margin-right: 4px;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.5px;
    }
}

.tag-picker-unlock {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    font-size: 11px;
    line-height: 1;
    color: var(--wb-text-dim, #b8c4d3);
    white-space: nowrap;
    cursor: default;
    user-select: none;

    img {
        width: 14px;
        height: 14px;
        object-fit: contain;
        display: block;
    }
}

.tag-picker-icon-btn {
    width: 24px;
    height: 24px;
    padding: 2px;

    img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
    }

    &.active {
        background: var(--wb-active, rgba(141, 186, 255, 0.18));
    }

    &:hover {
        background: var(--wb-hover, rgba(141, 186, 255, 0.1));
    }
}

.tag-picker-close {
    margin-left: 2px;
}

.tag-picker-tabs {
    flex: none;
    display: flex;
    align-items: stretch;
    min-height: 32px;
}

.tag-picker-text .tag-picker-tabs {
    height: 34px;
}

.tag-picker-thumb .tag-picker-tabs {
    height: 60px;
}

.tag-picker-tab {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 0 2px;
    opacity: 0.65;
    border-bottom: 2px solid transparent;
    white-space: nowrap;
    overflow: hidden;

    img {
        width: 30px;
        height: 30px;
        object-fit: contain;
    }

    span {
        overflow: hidden;
        text-overflow: ellipsis;
    }

    &:hover {
        opacity: 1;
        background: var(--wb-hover, rgba(141, 186, 255, 0.1));
    }

    &.active {
        opacity: 1;
        border-bottom-color: var(--wb-accent, #8dbaff);
        background: var(--wb-active, rgba(141, 186, 255, 0.18));
    }
}

.tag-picker-thumb .tag-picker-tab {
    flex-direction: column;
    gap: 1px;
    font-size: 12px;

    img {
        width: 34px;
        height: 34px;
    }
}

.tag-picker-grid {
    flex: none;
    display: grid;
    grid-template-columns: repeat(14, var(--cell));
    grid-auto-rows: var(--cell);
    gap: var(--gap);
    margin-top: 6px;
    padding: 2px;
    background: rgba(0, 0, 0, 0.22);
    border: 1px solid var(--wb-border-soft, rgba(255, 255, 255, 0.08));
}

.tag-picker-cell {
    position: relative;
    width: var(--cell);
    height: var(--cell);
    padding: 1px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;

    :deep(.tag-picker-cell-icon),
    :deep(.tag-icon) {
        width: 100%;
        height: 100%;
        object-fit: contain;
    }

    &:hover,
    &:focus-visible {
        background: rgba(141, 186, 255, 0.22);
        outline: 1px solid var(--wb-accent, #8dbaff);
        outline-offset: -1px;
    }

    &.selected {
        background: var(--wb-active, rgba(141, 186, 255, 0.18));
        outline: 1px solid var(--wb-accent, #8dbaff);
        outline-offset: -1px;
    }
}

.tag-picker-empty {
    background: rgba(255, 255, 255, 0.03);
    cursor: default;
}

.tag-picker-tip {
    display: none;
    position: absolute;
    bottom: calc(100% + 6px);
    left: 50%;
    z-index: 2;
    transform: translateX(-50%);
    padding: 6px 8px;
    background: rgba(10, 16, 24, 0.98);
    border: 1px solid var(--wb-accent, #8dbaff);
    box-shadow: var(--wb-shadow, 0 8px 24px rgba(0, 0, 0, 0.45));
    text-align: left;
    white-space: nowrap;
    pointer-events: none;

    :deep(.tag-icon) {
        width: 22px;
        height: 22px;
    }

    b {
        font-weight: 700;
    }

    code {
        display: block;
        margin-top: 2px;
        color: var(--wb-text-dim, #b8c4d3);
        font-size: 11px;
    }
}

.tag-picker-tip-head {
    display: flex;
    align-items: center;
    gap: 4px;
}

.tag-picker-cell.tip-below .tag-picker-tip {
    top: calc(100% + 6px);
    bottom: auto;
}

.tag-picker-cell.tip-right .tag-picker-tip {
    left: auto;
    right: 0;
    transform: none;
}

.tag-picker-cell:hover .tag-picker-tip,
.tag-picker-cell:focus-visible .tag-picker-tip {
    display: block;
}
</style>

<i18n>
{
    "zh": {
        "图标选取": "图标选取",
        "信号": "信号",
        "矿脉": "矿脉",
        "物品": "物品",
        "建筑": "建筑",
        "配方": "配方",
        "科技": "科技",
        "升级 I": "升级 I",
        "升级 II": "升级 II",
        "固定": "固定",
        "取消固定": "取消固定",
        "关闭": "关闭",
        "已固定 · 点击后单次插入": "已固定 · 点击后单次插入",
        "固定窗口以连续插入": "固定窗口以连续插入",
        "固定图标选取窗口": "固定图标选取窗口",
        "离线模式显示全部图标，不读取存档科技进度": "离线模式显示全部图标，不读取存档科技进度",
        "展示所有的图标": "展示所有的图标"
    },
    "en": {
        "图标选取": "Select Icon",
        "信号": "Signals",
        "矿脉": "Veins",
        "物品": "Items",
        "建筑": "Buildings",
        "配方": "Recipes",
        "科技": "Tech",
        "升级 I": "Upgrade I",
        "升级 II": "Upgrade II",
        "固定": "Pin",
        "取消固定": "Unpin",
        "关闭": "Close",
        "已固定 · 点击后单次插入": "Pinned · click to insert once",
        "固定窗口以连续插入": "Pin window for repeated insertion",
        "固定图标选取窗口": "Pin icon picker window",
        "离线模式显示全部图标，不读取存档科技进度": "Offline mode shows all icons without reading save tech progress",
        "展示所有的图标": "Show all icons"
    }
}
</i18n>
