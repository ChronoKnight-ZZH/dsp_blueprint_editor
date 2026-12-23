<template>
    <Teleport to="body">
        <div
            class="bw-window"
            :class="{ 'is-ready': ready, 'is-dragging': dragging }"
            :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
            role="dialog"
            :aria-label="t(buildingItem.name)"
        >
            <div
                ref="scaleEl"
                class="bw-scale"
                :class="{
                    'is-production': hasRecipeContent,
                    'is-station': isLogisticsStation,
                }"
            >
                <!-- 有配方建筑：复用游戏内生产建筑窗口容器样式 -->
                <section
                    v-if="hasRecipeContent"
                    class="station-window production-window"
                >
                    <div class="station-frame" aria-hidden="true"></div>
                    <header
                        class="station-heading"
                        @pointerdown="onDragStart"
                        @pointermove="onDragMove"
                        @pointerup="onDragEnd"
                        @pointercancel="onDragEnd"
                        @lostpointercapture="onDragEnd"
                    >
                        <h2>{{ t(buildingItem.name) }}</h2>
                        <div
                            class="production-toolbar"
                            role="group"
                            :aria-label="t('窗口操作')"
                        >
                            <button
                                type="button"
                                :title="t('关闭')"
                                :aria-label="t('关闭建筑窗口')"
                                @pointerdown.stop
                                @click="emit('close')"
                            >
                                <img
                                    class="station-sprite"
                                    src="@/assets/icons/ui/ui-x-icon.png"
                                    alt=""
                                    draggable="false"
                                />
                            </button>
                        </div>
                    </header>
                    <div class="production-body">
                        <div class="production-main">
                            <div class="production-content">
                                <!-- 未指定配方：与游戏一致，点击齿轮/提示打开配方选择器 -->
                                <RecipeSelect
                                    v-if="recipe === null"
                                    :recipe-id="null"
                                    class="production-recipe-picker"
                                    @update:recipe-id="onRecipeSelected"
                                >
                                    <div
                                        class="production-recipe production-recipe-empty"
                                    >
                                        <div
                                            class="production-product production-product-empty"
                                        >
                                            <img
                                                src="@/assets/icons/settings.svg"
                                                alt=""
                                            />
                                        </div>
                                        <div class="production-recipe-info">
                                            <div class="production-rate">
                                                {{ rateText }}
                                                {{ t("/ 分钟") }}
                                            </div>
                                            <div
                                                class="production-cycle"
                                                aria-hidden="true"
                                            >
                                                <i></i><i></i><i></i>
                                            </div>
                                        </div>
                                        <span class="production-empty-label">
                                            <span class="production-caret"></span>
                                            <span>{{
                                                t("请指定制造配方")
                                            }}</span>
                                        </span>
                                    </div>
                                </RecipeSelect>
                                <!-- 已指定配方：产物 → 节拍 → 原料，点击整行可重新选配方 -->
                                <RecipeSelect
                                    v-else
                                    :recipe-id="currentRecipeId"
                                    class="production-recipe-picker"
                                    @update:recipe-id="onRecipeSelected"
                                >
                                    <div
                                        class="production-recipe"
                                        :class="{ 'is-dense': denseRecipe }"
                                    >
                                        <div class="production-products">
                                            <div
                                                v-for="i in recipe.to"
                                                :key="`out-${i.item.id}`"
                                                class="production-product"
                                                :title="t(i.item.name)"
                                            >
                                                <BuildingIcon
                                                    :icon-id="
                                                        itemIconId(i.item.id)
                                                    "
                                                    :alt="t(i.item.name)"
                                                />
                                                <small>{{ i.count }}</small>
                                            </div>
                                        </div>
                                        <div class="production-recipe-info">
                                            <div class="production-rate">
                                                {{ rateText }}
                                                {{ t("/ 分钟") }}
                                            </div>
                                            <div
                                                class="production-cycle"
                                                aria-hidden="true"
                                            >
                                                <i></i><i></i><i></i>
                                            </div>
                                        </div>
                                        <div
                                            class="production-ingredients"
                                            :aria-label="t('配方原料')"
                                        >
                                            <span
                                                v-for="i in recipe.from"
                                                :key="`in-${i.item.id}`"
                                                class="production-ingredient"
                                                :title="t(i.item.name)"
                                            >
                                                <BuildingIcon
                                                    :icon-id="
                                                        itemIconId(i.item.id)
                                                    "
                                                    :alt="t(i.item.name)"
                                                />
                                                <small>{{ i.count }}</small>
                                            </span>
                                        </div>
                                    </div>
                                </RecipeSelect>
                                <div class="production-bonus">
                                    <span class="production-bonus-label">{{
                                        t("增产效果")
                                    }}</span>
                                    <span class="production-bonus-value"
                                        >+0.0 %</span
                                    >
                                    <span class="production-extra">{{
                                        t("额外产出")
                                    }}</span>
                                    <button
                                        type="button"
                                        class="production-toggle"
                                        role="switch"
                                        :aria-checked="extraOutput"
                                        :aria-label="t('额外产出')"
                                        @click.stop="toggleExtraOutput"
                                    >
                                        <span></span>
                                    </button>
                                    <span class="production-bonus-sub"
                                        >+0.0 %</span
                                    >
                                    <span class="production-power">{{
                                        t("电力消耗")
                                    }}</span>
                                    <span class="production-power-value">{{
                                        powerText
                                    }}</span>
                                </div>
                            </div>
                            <div v-if="isLabBuilding" class="production-status">
                                <div
                                    class="production-modes"
                                    role="group"
                                    :aria-label="t('研究模式')"
                                >
                                    <button
                                        v-for="m in labModes"
                                        :key="m"
                                        type="button"
                                        class="production-mode"
                                        :class="{ active: labMode === m }"
                                        @click="setLabMode(m)"
                                    >
                                        {{ t(labModeTexts.get(m)!) }}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                <!-- 物流运输站：分别采用行星 / 星际物流运输站窗口容器样式 -->
                <section
                    v-else-if="isLogisticsStation"
                    class="station-window"
                    :class="isStellarStation ? 'stellar' : 'planetary'"
                >
                    <div class="station-frame" aria-hidden="true"></div>
                    <header
                        class="station-heading"
                        @pointerdown="onDragStart"
                        @pointermove="onDragMove"
                        @pointerup="onDragEnd"
                        @pointercancel="onDragEnd"
                        @lostpointercapture="onDragEnd"
                    >
                        <h2>{{ t(buildingItem.name) }}</h2>
                        <button
                            type="button"
                            class="station-close"
                            :title="t('关闭')"
                            :aria-label="t('关闭建筑窗口')"
                            @pointerdown.stop
                            @click="emit('close')"
                        >
                            <img
                                class="station-sprite"
                                src="@/assets/icons/ui/ui-close-x-m.png"
                                alt=""
                                draggable="false"
                            />
                        </button>
                    </header>
                    <StationInfoWindow :building="building" />
                </section>

                <!-- 非配方建筑：复用通用建筑属性面板，保证所有建筑详情都走弹窗 -->
                <template v-else>
                    <div class="bw-frame">
                        <div class="bw-surface">
                            <!-- 标题栏同时是拖动把手 -->
                            <header
                                class="bw-head"
                                @pointerdown="onDragStart"
                                @pointermove="onDragMove"
                                @pointerup="onDragEnd"
                                @pointercancel="onDragEnd"
                                @lostpointercapture="onDragEnd"
                            >
                                <h2 class="bw-title">
                                    {{ t(buildingItem.name) }}
                                </h2>
                            </header>
                            <div class="bw-content">
                                <div class="bw-info">
                                    <BuildingInfoPanel :building="building" />
                                </div>
                            </div>
                        </div>
                    </div>
                    <button
                        type="button"
                        class="bw-close"
                        :aria-label="t('取消')"
                        @click="emit('close')"
                    >
                        <span class="bw-close-inner">
                            <span>{{ t("取消") }}</span>
                            <img src="@/assets/icons/close.svg" alt="" />
                        </span>
                    </button>
                </template>
            </div>
        </div>
    </Teleport>
</template>

<script lang="ts" setup>
import { computed, inject, onMounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import {
    AcceleratorMode,
    AssembleParamerters,
    BlueprintBuilding,
    LabParamerters,
    ResearchMode,
} from "@/blueprint/parser";
import { SetAcceleratorCommand } from "@/blueprint/setAccelerator";
import {
    SetBuildingRecipeCommand,
    SetLabResearchModeCommand,
} from "@/blueprint/setBuildingRecipe";
import { buildingPowerMap } from "@/data/buildingPowerData";
import {
    isAdvancedMiningMachine,
    isInterstellarStation,
    isLab,
    isRecipeBuilding,
    isStation,
    itemsMap,
} from "@/data/items";
import { itemIconId } from "@/data/icons";
import { recipesMap } from "@/data/recipes";
import { commandQueueKey } from "@/define";
import BuildingIcon from "./BuildingIcon.vue";
import BuildingInfoPanel from "./BuildingInfoPanel.vue";
import RecipeSelect from "./RecipeSelect.vue";
import StationInfoWindow from "./StationInfoWindow.vue";

const { t } = useI18n();

const props = defineProps<{
    building: BlueprintBuilding;
}>();

const emit = defineEmits<{
    (event: "close"): void;
}>();

const commandQueue = inject(commandQueueKey)!.value!;

const buildingItem = computed(() => itemsMap.get(props.building.itemId)!);

// 配方 / 加速模式 / 研究模式都写在 building 上，而 data 是 shallowRef：
// 命令执行后必须靠版本号让下面的 computed 重新求值。
// - updateBuildingIcon 回调能覆盖「连续改配方被 merge 掉、stateVersion 不递增」的情况；
// - stateVersion 监听兜底：BlueprintEditor 重建场景时会 updater.clearAll() 清掉上面的回调。
const buildingVersion = ref(0);
const bumpBuildingVersion = () => buildingVersion.value++;
commandQueue.updater.updateBuildingIcon.onMounted((b) => {
    if (b === props.building) bumpBuildingVersion();
});
watch(
    () => commandQueue.stateVersion.value,
    bumpBuildingVersion
);

const currentRecipeId = computed(() => {
    buildingVersion.value;
    return props.building.recipeId;
});

/** 配方建筑走配方视图，其余建筑（传送带 / 分拣器 / 物流塔等）展示通用属性面板 */
const hasRecipeContent = computed(() => {
    buildingVersion.value;
    return (
        isRecipeBuilding(props.building.itemId) || props.building.recipeId > 0
    );
});

/** 行星内物流运输站（2103）/ 星际物流运输站（2104）：使用游戏内物流站窗口 */
const isLogisticsStation = computed(() => {
    const id = props.building.itemId;
    return isStation(id) && !isAdvancedMiningMachine(id);
});
const isStellarStation = computed(() =>
    isInterstellarStation(props.building.itemId)
);

const recipe = computed(() => {
    if (currentRecipeId.value <= 0) return null;
    return recipesMap.get(currentRecipeId.value) ?? null;
});

/** 原料/产物格较多时收紧图标与间距，保证都塞得进配方胶囊 */
const denseRecipe = computed(() => {
    if (recipe.value === null) return false;
    return recipe.value.from.length + recipe.value.to.length >= 5;
});

const speedMultiplier = computed(
    () => buildingPowerMap.get(props.building.itemId)?.speedMultiplier ?? 1
);

/** 节拍：每分钟完成的生产次数，与游戏窗口里的「x / 分钟」同口径 */
const rateText = computed(() => {
    if (recipe.value === null) return "0.0";
    return ((3600 * speedMultiplier.value) / recipe.value.time).toFixed(1);
});

const powerText = computed(() => {
    const kW = buildingPowerMap.get(props.building.itemId)?.basePower;
    if (kW === undefined) return "—";
    if (kW >= 1000) return `${(kW / 1000).toFixed(2)} MW`;
    return `${kW.toFixed(1)} kW`;
});

/** 额外产出 = acceleratorMode 的 ExtraOutput 档；关闭即生产加速档 */
const extraOutput = computed(() => {
    buildingVersion.value;
    const p = props.building.parameters as AssembleParamerters | null;
    return p?.acceleratorMode === AcceleratorMode.ExtraOutput;
});

// ---------- 研究站模式 ----------
const labModeTexts = new Map([
    [ResearchMode.None, "选择模式"],
    [ResearchMode.Compose, "矩阵合成"],
    [ResearchMode.Research, "科研模式"],
]);
const labModes = [
    ResearchMode.None,
    ResearchMode.Compose,
    ResearchMode.Research,
];
const isLabBuilding = computed(() => isLab(props.building.itemId));
const labMode = computed(() => {
    buildingVersion.value;
    return (
        (props.building.parameters as LabParamerters | null)?.researchMode ??
        ResearchMode.None
    );
});
function setLabMode(mode: ResearchMode) {
    commandQueue.push(new SetLabResearchModeCommand(props.building, mode));
}

// ---------- 弹窗尺寸 / 拖动 ----------
/** 非配方信息弹窗缩放：0.5 = 在原始设计尺寸（660px 宽）上缩小一半；需与下方 CSS 的 scale 保持一致 */
const SCALE = 0.5;
/** 拖动时至少保留在视口内的边距，避免窗口被拖到完全找不到 */
const DRAG_MARGIN = 8;
const KEEP_VISIBLE_X = 80;
const KEEP_VISIBLE_Y = 48;

const scaleEl = ref<HTMLElement | null>(null);
const ready = ref(false);
const dragging = ref(false);
const pos = reactive({ x: 0, y: 0 });

function visualSize() {
    const el = scaleEl.value;
    // 生产建筑窗口 / 物流站窗口按参考容器 1:1 展示，通用属性弹窗沿用半尺寸缩放
    const fullSize = hasRecipeContent.value || isLogisticsStation.value;
    const scale = fullSize ? 1 : SCALE;
    const fallbackHeight = hasRecipeContent.value
        ? 204
        : isLogisticsStation.value
        ? isStellarStation.value
            ? 814
            : 678
        : 300;
    return {
        w: (el?.offsetWidth ?? (fullSize ? 600 : 660)) * scale,
        h: (el?.offsetHeight ?? fallbackHeight) * scale,
    };
}

function clamp(v: number, min: number, max: number) {
    return Math.min(Math.max(v, min), max);
}

onMounted(() => {
    const { w, h } = visualSize();
    pos.x = Math.max(DRAG_MARGIN, (window.innerWidth - w) / 2);
    pos.y = Math.max(DRAG_MARGIN, (window.innerHeight - h) / 2);
    ready.value = true;
});

let drag: {
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    target: HTMLElement;
} | null = null;

function onDragStart(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.currentTarget as HTMLElement;
    drag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: pos.x,
        originY: pos.y,
        target,
    };
    dragging.value = true;
    target.setPointerCapture(e.pointerId);
    e.preventDefault();
}

function onDragMove(e: PointerEvent) {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    const { w } = visualSize();
    pos.x = clamp(
        drag.originX + e.clientX - drag.startX,
        KEEP_VISIBLE_X - w,
        window.innerWidth - KEEP_VISIBLE_X
    );
    pos.y = clamp(
        drag.originY + e.clientY - drag.startY,
        DRAG_MARGIN,
        window.innerHeight - KEEP_VISIBLE_Y
    );
}

function onDragEnd(e: PointerEvent) {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    if (drag.target.hasPointerCapture(e.pointerId))
        drag.target.releasePointerCapture(e.pointerId);
    drag = null;
    dragging.value = false;
}

function onRecipeSelected(recipeId: number | null) {
    // null = 配方弹窗未选择直接关闭，忽略，避免误清空配方
    if (recipeId === null) return;
    commandQueue.push(new SetBuildingRecipeCommand(props.building, recipeId));
}

function toggleExtraOutput() {
    const queue = commandQueue;
    queue.push(
        new SetAcceleratorCommand(queue.data, {
            mode: extraOutput.value
                ? AcceleratorMode.Accelerate
                : AcceleratorMode.ExtraOutput,
            buildingIndexes: [props.building.index],
        })
    );
}
</script>

<style lang="scss">
@import "./_glass";
/* 建筑详情窗口（配方建筑显示配方，其余建筑显示通用属性）：灰色半透明磨砂玻璃 + 左上 / 右下切角，可拖动 */
.bw-window {
    position: fixed;
    z-index: 50;
    width: 0;
    height: 0;
    visibility: hidden;

    &.is-ready {
        visibility: visible;
    }
}

.bw-scale {
    position: relative;
    /* 基准宽度按视口收窄：缩放后的可视宽度始终不超过视口 */
    width: min(660px, calc((100vw - 32px) * 2));
    transform: scale(0.5);
    transform-origin: top left;
    filter: drop-shadow(0 12px 30px rgba(0, 10, 28, 0.42));
}

/* 配方建筑 / 物流运输站使用游戏窗口容器：原始尺寸，不再做额外缩放 */
.bw-scale.is-production,
.bw-scale.is-station {
    width: auto;
    transform: none;
    filter: none;
}

/* 外框 / 磨砂面统一走 _glass.scss，与底部物品栏、选择弹窗共享同一套令牌 */
.bw-frame {
    @include glass-frame(32px);
}

.bw-surface {
    @include glass-surface(32px);
}

.bw-head,
.bw-content {
    position: relative;
    z-index: 1;
}

/* 标题栏兼具拖动把手：按住空白处即可移动窗口 */
.bw-head {
    padding: 16px 96px 0 30px;
    cursor: grab;
    user-select: none;
    touch-action: none;
}

.bw-window.is-dragging .bw-head {
    cursor: grabbing;
}

.bw-title {
    margin: 0;
    color: #f4f4f3;
    font-size: 20px;
    font-weight: 700;
    line-height: 28px;
    letter-spacing: 0.5px;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.65);
}

.bw-content {
    padding: 10px 30px 28px;
}

/* ---------- 非配方建筑：通用属性面板 ---------- */
.bw-info {
    max-height: calc((100vh - 140px) * 2);
    overflow-y: auto;
    padding-right: 6px;
    color: #f4f4f3;
    font-size: 15px;
    line-height: 1.4;
    scrollbar-width: thin;
    scrollbar-color: rgba(128, 124, 124, 0.5) rgba(255, 255, 255, 0.08);

    &::-webkit-scrollbar {
        width: 6px;
    }

    &::-webkit-scrollbar-track {
        background: transparent;
    }

    &::-webkit-scrollbar-thumb {
        border-radius: 999px;
        background: rgba(150, 195, 234, 0.4);
    }

    /* 弹窗标题已展示建筑名，隐藏面板自带标题避免重复 */
    > h2 {
        display: none;
    }

    h3 {
        margin: 12px 0 4px;
        font-size: 1rem;
    }

    /* 与底部建筑信息面板保持一致的表单样式（原依赖侧栏 / 面板容器选择器） */
    select,
    input[type="text"],
    textarea {
        background: #ffffff40;
        border: 0;
        font-size: 0.9rem;
        box-sizing: border-box;
        color: inherit;

        &:focus {
            background: #4f6671;
        }
    }
}

/* ---------- 游戏内窗口容器：生产建筑窗口 / 物流运输站窗口（参考 ui-window-containers.css） ---------- */
.bw-window .station-window {
    position: relative;
    width: 600px;
    height: 814px;
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 24px);
    padding: 0;
    border: 0;
    border-radius: 0;
    overflow: visible;
    background: transparent;
    color: #f4f4f4;
    outline: none;
    font: 14px/1 "DSP Saira", "DSP Chinese", sans-serif;
    isolation: isolate;
}

/* 生产建筑窗口 600×204；行星物流运输站 600×678；星际物流运输站沿用 600×814 */
.bw-window .station-window.production-window {
    height: 204px;
}

.bw-window .station-window.planetary {
    height: 678px;
}

.bw-window .station-window,
.bw-window .station-window *,
.bw-window .station-window *::before,
.bw-window .station-window *::after {
    box-sizing: border-box;
}

/* Chromium 的 backdrop-filter 不支持 url(#station-glass)：用 blur + 冷色压暗近似原滤镜 */
.bw-window .station-window::before {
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
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-trsl-1.png") 57
        57 42 236 fill / 57px 57px 42px 236px;
    mask-box-image: url("@/assets/icons/ui/ui-window-trsl-1.png") 57 57 42 236
        fill / 57px 57px 42px 236px;
}

.bw-window .station-window > .station-frame {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: #c4f4ff;
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-border-1.png") 57
        57 42 236 fill / 57px 57px 42px 236px;
    mask-box-image: url("@/assets/icons/ui/ui-window-border-1.png") 57 57 42 236
        fill / 57px 57px 42px 236px;
}

.bw-window .station-window > .station-heading {
    height: 56px;
    flex-shrink: 0;
    cursor: move;
    touch-action: none;
    user-select: none;
}

.bw-window .station-window.production-window > .station-heading {
    height: 55px;
}

.bw-window.is-dragging .station-window > .station-heading {
    cursor: grabbing;
}

.bw-window .station-window .station-heading h2 {
    position: absolute;
    top: 20px;
    left: 40px;
    height: 36px;
    display: flex;
    align-items: center;
    margin: 0;
    font: 18px/1 "DSP Bold", "DSP Heading", "DSP Chinese", sans-serif;
}

.bw-window .station-window.production-window .station-heading h2 {
    top: 19px;
    left: 24px;
}

.bw-window .station-window .station-heading .station-close {
    position: absolute;
    right: 30px;
    top: 15px;
    display: grid;
    place-items: center;
    width: 40px;
    height: 30px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #b9efff;
    cursor: pointer;
    border-image: url("@/assets/icons/ui/ui-hex-border-up-30.png") 0 14 fill / 0
        14px;
    transition: background-color 120ms, border-color 120ms, color 120ms;

    &:hover {
        background: #c4f4ff24;
    }

    &:focus-visible {
        outline: 2px solid #8ee1ff;
        outline-offset: -3px;
    }
}

.bw-window .station-window .station-close .station-sprite {
    display: block;
    width: 18px;
    height: 18px;
    object-fit: contain;
    pointer-events: none;
}

.bw-window .production-toolbar {
    position: absolute;
    top: 14px;
    right: 15px;
    width: 30px;
    height: 27px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1px;
    border-image: url("@/assets/icons/ui/ui-hex-border-up-30.png") 0 14 fill / 0
        14px;
}

.bw-window .production-toolbar button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 22px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #b9efff;
    cursor: pointer;
    transition: background-color 120ms, border-color 120ms, color 120ms;

    &:hover {
        background: #c4f4ff24;
    }

    &:focus-visible {
        outline: 2px solid #8ee1ff;
        outline-offset: -3px;
    }
}

.bw-window .production-toolbar .station-sprite {
    display: block;
    width: 14px;
    height: 14px;
    object-fit: contain;
    pointer-events: none;
}

.bw-window .production-body {
    flex: 1;
    min-height: 0;
    padding: 10px 26px 20px 23px;
    font-family: "DSP Regular", "DSP Chinese", sans-serif;
}

.bw-window .production-main {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
}

.bw-window .production-content {
    flex: 1;
    min-width: 0;
}

.bw-window .production-recipe-picker {
    display: block;
    cursor: pointer;
}

.bw-window .production-recipe {
    display: flex;
    align-items: center;
    height: 60px;
}

.bw-window .production-products {
    flex: none;
    display: flex;
    align-items: center;
    gap: 4px;
}

.bw-window .production-product {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: 58px;
    height: 58px;
    border-radius: 50%;
    background: #00000059;
    box-shadow:
        0 0 0 1px #00000040,
        inset 0 0 10px #00000052;

    .icon {
        display: block;
        width: 46px;
        height: 46px;

        img {
            display: block;
            width: 100%;
            height: 100%;
            object-fit: contain;
        }
    }

    small {
        position: absolute;
        right: -2px;
        bottom: -1px;
        color: #5adcf7;
        font: 12px/1 "DSP Saira", sans-serif;
        text-shadow: 0 0 5px #55dcff;
    }
}

.bw-window .production-product-empty {
    img {
        width: 28px;
        height: 28px;
        opacity: 0.85;
    }
}

.bw-window .production-recipe-info {
    margin-left: 12px;
    width: 63px;
    flex: none;
}

.bw-window .production-rate {
    color: #e8a35e;
    font-size: 13px;
    line-height: 1.1;
    white-space: nowrap;
    text-shadow: 0 0 5px #e89a4c55;
}

.bw-window .production-cycle {
    display: flex;
    gap: 4px;
    margin-top: 6px;
    padding-left: 2px;

    i {
        display: block;
        width: 9px;
        height: 9px;
        background: #cf8853;
        clip-path: polygon(0 50%, 100% 0, 100% 100%);
        opacity: 0.9;
    }
}

.bw-window .production-ingredients {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 46px;
    margin-left: 4px;
    padding: 0 9px;
    border-radius: 23px;
    background: #0000003b;
    min-width: 0;
}

.bw-window .production-ingredient {
    position: relative;
    display: block;
    flex: none;
    width: 30px;
    height: 30px;

    > .icon {
        display: block;
        width: 100%;
        height: 100%;

        img {
            display: block;
            width: 100%;
            height: 100%;
            object-fit: contain;
        }
    }

    small {
        position: absolute;
        right: -8px;
        bottom: -8px;
        color: #ff5d49;
        font: 12px/1 "DSP Saira", sans-serif;
        text-shadow: 0 0 5px #ff4538aa;
    }
}

/* 原料 / 产物格较多时（例如宇宙矩阵 6 进 1 出）收紧尺寸，避免撑出窗口 */
.bw-window .production-recipe.is-dense {
    .production-product {
        width: 46px;
        height: 46px;

        .icon {
            width: 34px;
            height: 34px;
        }
    }

    .production-recipe-info {
        width: 55px;
        margin-left: 6px;
    }

    .production-ingredients {
        gap: 5px;
        height: 40px;
        margin-left: 2px;
        padding: 0 6px;
    }

    .production-ingredient {
        width: 24px;
        height: 24px;

        small {
            right: -6px;
            bottom: -7px;
            font-size: 11px;
        }
    }
}

.bw-window .production-recipe-empty {
    .production-product-empty {
        img {
            width: 28px;
            height: 28px;
            opacity: 0.85;
        }
    }
}

.bw-window .production-empty-label {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-left: 10px;
    color: #f1f1f0;
    font-size: 15px;
    letter-spacing: 0.5px;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
}

.bw-window .production-caret {
    width: 0;
    height: 0;
    border-top: 6px solid transparent;
    border-right: 8px solid #e6e8e8;
    border-bottom: 6px solid transparent;
    opacity: 0.85;
}

.bw-window .production-bonus {
    display: grid;
    grid-template-columns: 74px 58px 58px auto;
    align-items: center;
    margin-top: 17px;
    font-size: 13px;
    line-height: 21px;
}

.bw-window .production-bonus-label {
    color: #ededed;
}

.bw-window .production-bonus-value {
    color: #52dcff;
    text-shadow: 0 0 6px #42d5ff66;
}

.bw-window .production-bonus-sub {
    grid-column: 2;
    color: #b9bdc1;
}

.bw-window .production-extra {
    color: #52dcff;
    text-shadow: 0 0 6px #42d5ff55;
}

.bw-window .production-power {
    grid-column: 3;
    color: #dcdcdc;
}

.bw-window .production-power-value {
    grid-column: 4;
    color: #52dcff;
    text-shadow: 0 0 6px #42d5ff55;
}

.bw-window .production-toggle {
    position: relative;
    justify-self: start;
    width: 32px;
    height: 17px;
    padding: 0;
    border: 0;
    border-radius: 9px;
    background: #44c6f2;
    cursor: pointer;

    span {
        position: absolute;
        left: 1px;
        top: 1px;
        width: 15px;
        height: 15px;
        border-radius: 50%;
        background: white;
        transition:
            transform 120ms,
            background-color 120ms;
    }

    &[aria-checked="false"] {
        background: #60727a;

        span {
            transform: translateX(15px);
        }
    }
}

.bw-window .production-status {
    flex: none;
    width: 116px;
    margin-top: -6px;
    text-align: right;
}

.bw-window .production-modes {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
}

.bw-window .production-mode {
    width: 100%;
    min-height: 26px;
    padding: 4px 8px;
    border: 1px solid #b9efff66;
    background: #6acde41a;
    color: #d1f4ff;
    font: 13px/1.2 "DSP Regular", "DSP Chinese", sans-serif;
    cursor: pointer;
    transition:
        background-color 120ms,
        border-color 120ms;

    &:hover {
        background: #b9efff30;
    }

    &:focus-visible {
        outline: 2px solid #8ee1ff;
        outline-offset: 1px;
    }

    &.active {
        border-color: #b9efff;
        background: #3c8ba6;
        color: #fff;
    }
}

/* ---------- 关闭按钮：贴在右上角的切角标签 ---------- */
.bw-close {
    position: absolute;
    top: -13px;
    right: 12px;
    padding: 1px;
    border: 0;
    background: rgba(113, 165, 210, 0.82);
    clip-path: polygon(
        0 0,
        100% 0,
        100% 100%,
        16px 100%,
        0 calc(100% - 16px)
    );
    cursor: pointer;
}

.bw-close-inner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px;
    background: rgba(13, 49, 88, 0.72);
    backdrop-filter: blur(6px);
    clip-path: polygon(
        0 0,
        100% 0,
        100% 100%,
        15px 100%,
        0 calc(100% - 15px)
    );
    color: #f4f4f3;
    font-size: 13px;
    letter-spacing: 0.5px;

    img {
        width: 14px;
        height: 14px;
        opacity: 0.9;
    }
}

.bw-close:hover .bw-close-inner {
    background: rgba(24, 73, 119, 0.8);
}

</style>

<i18n>
{
    "zh": {
        "取消": "取消",
        "关闭": "关闭",
        "关闭建筑窗口": "关闭建筑窗口",
        "窗口操作": "窗口操作",
        "研究模式": "研究模式",
        "配方原料": "配方原料",
        "请指定制造配方": "请指定制造配方",
        "增产效果": "增产效果",
        "额外产出": "额外产出",
        "电力消耗": "电力消耗",
        "/ 分钟": "/ 分钟"
    },
    "en": {
        "取消": "Cancel",
        "关闭": "Close",
        "关闭建筑窗口": "Close building window",
        "窗口操作": "Window actions",
        "研究模式": "Research mode",
        "配方原料": "Recipe ingredients",
        "请指定制造配方": "Please select a recipe",
        "增产效果": "Proliferation",
        "额外产出": "Extra Output",
        "电力消耗": "Power Usage",
        "/ 分钟": "/ min"
    },
    "fr": {
        "取消": "Annuler",
        "关闭": "Fermer",
        "关闭建筑窗口": "Fermer la fenêtre du bâtiment",
        "窗口操作": "Actions de la fenêtre",
        "研究模式": "Mode de recherche",
        "配方原料": "Ingrédients de la recette",
        "请指定制造配方": "Veuillez choisir une recette",
        "增产效果": "Prolifération",
        "额外产出": "Production bonus",
        "电力消耗": "Consommation",
        "/ 分钟": "/ min"
    }
}
</i18n>
