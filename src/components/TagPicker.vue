<template>
    <Teleport to="body">
        <section
            ref="panelRef"
            class="tag-picker signal-picker"
            :class="props.mode === 'text' ? 'text-icons' : 'thumbnail-icons'"
            :style="panelStyle"
            role="dialog"
            aria-modal="false"
            :aria-label="t('图标选取')"
            tabindex="-1"
            @keydown="onKeydown"
        >
            <div
                v-if="props.mode === 'thumb'"
                class="station-frame"
                aria-hidden="true"
            ></div>
            <header>
                <strong>{{ t("图标选取") }}</strong>
                <template v-if="props.mode === 'text'">
                    <button
                        type="button"
                        class="signal-pin"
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
                        class="signal-unlock"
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
                    class="signal-close"
                    :title="t('关闭')"
                    :aria-label="t('关闭')"
                    @click="emit('close')"
                >
                    <img
                        src="@/assets/icons/ui/ui-x-icon.png"
                        alt=""
                        draggable="false"
                    />
                </button>
            </header>

            <nav :aria-label="t('图标分类')">
                <button
                    v-for="cat of availableTagCategories"
                    :key="cat.id"
                    type="button"
                    class="signal-tab"
                    :aria-pressed="category === cat.id"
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

            <div class="signal-grid" role="grid" :aria-label="t('图标网格')">
                <template v-for="(entry, cell) in cellItems" :key="cell">
                    <button
                        v-if="entry"
                        :ref="(el) => setCellRef(cell, el)"
                        type="button"
                        role="gridcell"
                        class="signal-cell"
                        :class="tipClass(entry)"
                        :aria-pressed="activeKey === entry.key"
                        :aria-label="t(entry.name) + ' · ' + entry.iconId"
                        @click="choose(entry)"
                        @focus="focusCell = cell"
                    >
                        <TagIcon
                            class="signal-cell-icon"
                            :icon-id="entry.iconId"
                        />
                        <span class="signal-tip" role="tooltip">
                            <strong>
                                <TagIcon
                                    class="signal-tip-icon"
                                    :icon-id="entry.iconId"
                                />
                                {{ t(entry.name) }}
                            </strong>
                            <span>{{ tipDetail(entry) }}</span>
                        </span>
                    </button>
                    <span v-else class="signal-empty" />
                </template>
            </div>
        </section>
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

/** 文本模式提示图标码；蓝图缩略图模式提示数值图标 ID（与游戏内提示一致） */
function tipDetail(entry: TagIconEntry) {
    return props.mode === "text" ? entry.tag : String(entry.iconId);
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
    // 右侧栏的插入按钮：优先放在左边；左边放不下再放右边；文本模式再左移 100px 避免挡住字段
    let left = rect ? rect.left - w - 8 : vw - w - 8;
    if (left < 8) left = rect ? rect.right + 8 : 8;
    if (props.mode === "text") left -= 100;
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

<style lang="scss">
/* 图标选取弹窗：样式来自 data/resources/main_window/ui-window-containers.css 的 .signal-picker 系列 */
.signal-picker {
    position: fixed;
    inset: auto;
    z-index: 1300;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    width: 412px;
    height: 388px;
    max-width: none;
    max-height: none;
    overflow: visible;
    background: transparent;
    color: #eee;
    font: 14px/1 "DSP Saira", "DSP Chinese", sans-serif;
    box-shadow: 0 0 26px #0008;
    transform-origin: top left;
    outline: none;
}

.signal-picker,
.signal-picker *,
.signal-picker *::before,
.signal-picker *::after {
    box-sizing: border-box;
}

.signal-picker button,
.signal-picker input {
    font: inherit;
    border-radius: 0;
}

.signal-picker button {
    background: transparent;
    color: inherit;
    border: 0;
    padding: 0;
    cursor: pointer;
}

.signal-picker :focus-visible {
    outline: 2px solid #8ee1ff;
    outline-offset: 1px;
}

/* Chromium 的 backdrop-filter 不支持 url(#station-glass)：用 blur + 冷色压暗近似原滤镜 */
.signal-picker::before {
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
}

.signal-picker img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
}

.signal-picker header strong {
    position: absolute;
    top: 10px;
    left: 18px;
    height: 25px;
    line-height: 25px;
    font-weight: normal;
}

.signal-pin {
    position: absolute;
    left: 78px;
    top: 12px;
    width: 16px;
    height: 16px;
    opacity: 0.6;
}

.signal-pin:hover {
    opacity: 1;
}

.signal-pin[aria-pressed="true"] {
    opacity: 1;
    filter: drop-shadow(0 0 3px #68daff) drop-shadow(0 0 2px #68daff);
}

.signal-unlock {
    position: absolute;
    top: 10px;
    right: 18px;
    height: 25px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: #ddd;
    cursor: help;
}

.signal-unlock img {
    width: 20px;
    height: 20px;
    opacity: 0.6;
}

.signal-picker nav {
    position: absolute;
    left: 16px;
    top: 40px;
    display: flex;
    gap: 4px;
}

.signal-picker nav button {
    position: relative;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
}

.signal-picker nav button img {
    width: 32px;
    height: 32px;
    opacity: 0.9333;
}

.signal-picker nav button:hover {
    background: #a7e9ff18;
}

.signal-picker nav button[aria-pressed="true"] {
    background: #a7e9ff26;
    box-shadow: inset 0 2px #acebffdd;
}

.signal-picker nav button:hover img,
.signal-picker nav button[aria-pressed="true"] img {
    opacity: 1;
}

.signal-grid {
    --cell: 26px;
    position: absolute;
    top: 104px;
    left: 24px;
    width: calc(14 * var(--cell));
    height: calc(10 * var(--cell));
    display: grid;
    grid-template-columns: repeat(14, var(--cell));
    grid-template-rows: repeat(10, var(--cell));
}

.signal-grid::before {
    content: "";
    position: absolute;
    inset: -8px;
    z-index: -1;
    border: 1px solid #a7e9ff32;
    background: #0000009d;
    pointer-events: none;
}

.signal-grid > button,
.signal-grid > span {
    width: var(--cell);
    height: var(--cell);
    padding: 1px;
}

.signal-grid > button {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
}

.signal-grid button:hover,
.signal-grid button:focus-visible,
.signal-grid button[aria-pressed="true"] {
    background: #a7eaff15;
    outline: 1px solid #b0eaff;
    outline-offset: -1px;
}

.signal-picker .signal-grid > button .signal-cell-icon {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}

.signal-tip {
    position: absolute;
    left: 50%;
    bottom: calc(100% + 6px);
    z-index: 3;
    width: max-content;
    max-width: 210px;
    padding: 9px 12px;
    transform: translateX(-50%);
    background: #142127f5;
    border: 1px solid #a7e9ff66;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    font-size: 12px;
    line-height: 1.4;
    text-align: left;
    white-space: nowrap;
}

.signal-grid > button:hover .signal-tip,
.signal-grid > button:focus-visible .signal-tip {
    visibility: visible;
    animation: signal-tip-show 0s 0.4s forwards;
}

@keyframes signal-tip-show {
    to {
        opacity: 1;
    }
}

.signal-tip strong {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-bottom: 7px;
    font-size: 14px;
    font-weight: normal;
}

.signal-tip > span {
    display: block;
    color: #adc6d1;
}

.signal-picker .signal-tip .signal-tip-icon {
    width: 20px;
    height: 20px;
    flex: 0 0 20px;
}

.signal-cell.tip-below .signal-tip {
    top: calc(100% + 6px);
    bottom: auto;
}

.signal-cell.tip-right .signal-tip {
    left: auto;
    right: 0;
    transform: none;
}

/* ---------- 蓝图缩略图模式：带边框的 692×614 窗口 ---------- */
.station-frame {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: #c4f4ff;
}

.thumbnail-icons {
    width: 692px;
    height: 614px;
}

.thumbnail-icons::before {
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-content-3.png")
        9 30 12 12 fill / 9px 30px 12px 12px;
    mask-box-image: url("@/assets/icons/ui/ui-window-content-3.png") 9 30 12 12
        fill / 9px 30px 12px 12px;
}

.thumbnail-icons > .station-frame {
    inset: -1px;
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-border-2.png")
        31 42 25 22 fill / 31px 42px 25px 22px;
    mask-box-image: url("@/assets/icons/ui/ui-window-border-2.png") 31 42 25 22
        fill / 31px 42px 25px 22px;
}

.thumbnail-icons header strong {
    font-family: "DSP Bold", "DSP Chinese", sans-serif;
    font-size: 16px;
}

.signal-close {
    position: absolute;
    top: 12px;
    right: 18px;
    width: 21px;
    height: 21px;
    opacity: 0.6;
}

.signal-close:hover {
    opacity: 1;
}

.thumbnail-icons nav {
    gap: 0;
}

.thumbnail-icons nav button {
    width: 70px;
    height: 70px;
    display: block;
}

.thumbnail-icons nav button img {
    position: absolute;
    left: 19px;
    top: 13px;
}

.thumbnail-icons nav button span {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 24px;
    line-height: 24px;
    font-size: 12px;
    text-align: center;
}

.thumbnail-icons nav button[aria-pressed="true"] {
    background: transparent;
    box-shadow: none;
}

.thumbnail-icons nav button[aria-pressed="true"]::before {
    content: "";
    position: absolute;
    inset: 0;
    border-image: url("@/assets/icons/ui/ui-panel-1.png") 14 8 8 14 fill / 14px
        8px 8px 14px;
    opacity: 0.12;
    pointer-events: none;
}

.thumbnail-icons .signal-grid {
    --cell: 46px;
    top: 128px;
}

.thumbnail-icons .signal-grid::before {
    inset: -8px -7px;
    border: 0;
    border-image: url("@/assets/icons/ui/ui-window-border-4.png") 23 43 26 15 /
        23px 43px 26px 15px;
}

.thumbnail-icons .signal-grid > button,
.thumbnail-icons .signal-grid > span {
    padding: 3px;
    border: 1px solid #14252855;
    background-color: #c0e9ff08;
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
        "展示所有的图标": "展示所有的图标",
        "图标分类": "图标分类",
        "图标网格": "图标网格"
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
        "展示所有的图标": "Show all icons",
        "图标分类": "Icon categories",
        "图标网格": "Icon grid"
    }
}
</i18n>
