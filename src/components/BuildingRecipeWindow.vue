<template>
    <Teleport to="body">
        <div
            class="bw-window"
            :class="{ 'is-ready': ready, 'is-dragging': dragging }"
            :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
            role="dialog"
            :aria-label="t(buildingItem.name)"
        >
            <div ref="scaleEl" class="bw-scale">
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
                            <!-- 研究站额外保留模式切换，避免弹窗取代面板后无法改模式 -->
                            <div v-if="isLabBuilding" class="bw-modes">
                                <button
                                    v-for="m in labModes"
                                    :key="m"
                                    type="button"
                                    class="bw-mode"
                                    :class="{ active: labMode === m }"
                                    @click="setLabMode(m)"
                                >
                                    {{ t(labModeTexts.get(m)!) }}
                                </button>
                            </div>

                            <!-- 未指定配方：与游戏一致，点击齿轮/提示打开配方选择器 -->
                            <RecipeSelect
                                v-if="recipe === null"
                                :recipe-id="null"
                                class="bw-recipe-picker"
                                @update:recipe-id="onRecipeSelected"
                            >
                                <div class="bw-empty">
                                    <span class="bw-gear">
                                        <img
                                            src="@/assets/icons/settings.svg"
                                            alt=""
                                        />
                                    </span>
                                    <span class="bw-empty-label">
                                        <span class="bw-caret"></span>
                                        <span>{{ t("请指定制造配方") }}</span>
                                    </span>
                                </div>
                            </RecipeSelect>
                            <!-- 已指定配方：原料 → 节拍 → 产物，点击整行可重新选配方 -->
                            <template v-else>
                                <RecipeSelect
                                    :recipe-id="currentRecipeId"
                                    class="bw-recipe-picker"
                                    @update:recipe-id="onRecipeSelected"
                                >
                                    <div
                                        class="bw-recipe-main"
                                        :class="{ 'bw-dense': denseRecipe }"
                                    >
                                        <div class="bw-slots bw-slots-in">
                                            <div
                                                v-for="i in recipe.from"
                                                :key="`in-${i.item.id}`"
                                                class="bw-slot"
                                            >
                                                <BuildingIcon
                                                    :icon-id="
                                                        itemIconId(i.item.id)
                                                    "
                                                    :alt="t(i.item.name)"
                                                />
                                                <span class="bw-count">{{
                                                    i.count
                                                }}</span>
                                            </div>
                                        </div>
                                        <div class="bw-rate">
                                            <div class="bw-rate-line">
                                                <span class="bw-rate-value">{{
                                                    rateText
                                                }}</span>
                                                <span class="bw-rate-unit">{{
                                                    t("/ 分钟")
                                                }}</span>
                                            </div>
                                            <div class="bw-rate-arrows">
                                                <span
                                                    v-for="n in 4"
                                                    :key="n"
                                                    >&#9664;</span
                                                >
                                            </div>
                                        </div>
                                        <div class="bw-slots bw-slots-out">
                                            <div
                                                v-for="i in recipe.to"
                                                :key="`out-${i.item.id}`"
                                                class="bw-slot"
                                            >
                                                <BuildingIcon
                                                    :icon-id="
                                                        itemIconId(i.item.id)
                                                    "
                                                    :alt="t(i.item.name)"
                                                />
                                                <span class="bw-count">{{
                                                    i.count
                                                }}</span>
                                            </div>
                                        </div>
                                    </div>
                                </RecipeSelect>
                                <div class="bw-stats">
                                    <div class="bw-stat-col">
                                        <div class="bw-stat-row">
                                            <span class="bw-stat-label">{{
                                                t("增产效果")
                                            }}</span>
                                            <span class="bw-stat-value"
                                                >+0.0 %</span
                                            >
                                        </div>
                                        <div class="bw-stat-row">
                                            <span class="bw-stat-label"></span>
                                            <span class="bw-stat-value"
                                                >+0.0 %</span
                                            >
                                        </div>
                                    </div>
                                    <div class="bw-stat-col">
                                        <div class="bw-stat-row">
                                            <span class="bw-stat-label">{{
                                                t("额外产出")
                                            }}</span>
                                            <button
                                                type="button"
                                                class="bw-toggle"
                                                :class="{ on: extraOutput }"
                                                :aria-pressed="extraOutput"
                                                @click.stop="toggleExtraOutput"
                                            >
                                                <span class="bw-knob"></span>
                                            </button>
                                        </div>
                                        <div class="bw-stat-row">
                                            <span class="bw-stat-label">{{
                                                t("电力消耗")
                                            }}</span>
                                            <span class="bw-stat-value">{{
                                                powerText
                                            }}</span>
                                        </div>
                                    </div>
                                </div>
                            </template>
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
import { isLab, itemsMap } from "@/data/items";
import { itemIconId } from "@/data/icons";
import { recipesMap } from "@/data/recipes";
import { commandQueueKey } from "@/define";
import BuildingIcon from "./BuildingIcon.vue";
import RecipeSelect from "./RecipeSelect.vue";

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
/** 整体缩放：0.5 = 在原始设计尺寸（660px 宽）上缩小一半；需与下方 CSS 的 scale 保持一致 */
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
    return {
        w: (el?.offsetWidth ?? 660) * SCALE,
        h: (el?.offsetHeight ?? 300) * SCALE,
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
/* 游戏内「配方建筑」窗口：灰色半透明磨砂玻璃 + 左上 / 右下切角，可拖动 */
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

.bw-frame {
    padding: 1px;
    background: rgba(113, 165, 210, 0.82);
    clip-path: polygon(
        32px 0,
        100% 0,
        100% calc(100% - 32px),
        calc(100% - 32px) 100%,
        0 100%,
        0 32px
    );
}

.bw-surface {
    position: relative;
    isolation: isolate;
    background: linear-gradient(
        155deg,
        rgba(30, 78, 125, 0.34) 0%,
        rgba(15, 52, 94, 0.3) 48%,
        rgba(7, 29, 58, 0.38) 100%
    );
    backdrop-filter: blur(15px) saturate(0.82) brightness(0.72);
    clip-path: polygon(
        32px 0,
        100% 0,
        100% calc(100% - 32px),
        calc(100% - 32px) 100%,
        0 100%,
        0 32px
    );

    /* 细微颗粒叠层，让玻璃呈现雾面而不是单纯的半透明色块 */
    &::before {
        position: absolute;
        z-index: 0;
        inset: 0;
        background:
            radial-gradient(
                ellipse at 18% 0%,
                rgba(185, 218, 255, 0.1),
                transparent 48%
            ),
            repeating-linear-gradient(
                117deg,
                rgba(210, 232, 255, 0.022) 0,
                rgba(210, 232, 255, 0.022) 1px,
                transparent 1px,
                transparent 4px
            );
        content: "";
        pointer-events: none;
    }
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

/* ---------- 研究站模式切换 ---------- */
.bw-modes {
    display: flex;
    gap: 6px;
    margin-bottom: 12px;
}

.bw-mode {
    flex: 1;
    padding: 5px 8px;
    border: 1px solid rgba(155, 199, 236, 0.3);
    border-radius: 4px;
    background: rgba(8, 32, 63, 0.3);
    color: #e5e6e6;
    font: inherit;
    font-size: 12px;
    letter-spacing: 0.3px;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;

    &:hover {
        background: rgba(95, 151, 204, 0.24);
    }

    &.active {
        border-color: rgba(183, 216, 245, 0.72);
        background: rgba(54, 111, 168, 0.34);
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

.bw-recipe-picker {
    display: block;
    cursor: pointer;
}

/* ---------- 未指定配方 ---------- */
.bw-empty {
    display: flex;
    align-items: flex-start;
    gap: 18px;
    min-height: 218px;
    padding-top: 12px;
    box-sizing: border-box;
}

.bw-gear {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 68px;
    height: 68px;
    border: 2px solid rgba(183, 216, 245, 0.84);
    border-radius: 50%;
    background: rgba(8, 35, 69, 0.38);
    box-shadow: inset 0 0 14px rgba(0, 0, 0, 0.35);
    transition: border-color 0.15s, background 0.15s;

    img {
        width: 44px;
        height: 44px;
        opacity: 0.92;
    }
}

.bw-empty:hover .bw-gear {
    border-color: #fff;
    background: rgba(64, 124, 180, 0.38);
}

.bw-empty-label {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 68px;
    color: #f1f1f0;
    font-size: 15px;
    letter-spacing: 0.5px;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
}

.bw-caret {
    width: 0;
    height: 0;
    border-top: 6px solid transparent;
    border-right: 8px solid #e6e8e8;
    border-bottom: 6px solid transparent;
    opacity: 0.85;
}

/* ---------- 配方主行 ---------- */
.bw-recipe-main {
    display: flex;
    align-items: center;
    gap: 22px;
    min-height: 118px;
    padding: 14px 26px;
    border: 1px solid rgba(150, 195, 234, 0.28);
    border-radius: 999px;
    background: rgba(7, 31, 63, 0.3);
    box-sizing: border-box;
    transition: border-color 0.15s, background 0.15s;
}

.bw-recipe-main:hover {
    border-color: rgba(184, 216, 244, 0.52);
    background: rgba(17, 58, 101, 0.4);
}

/* 原料 / 产物格较多时（例如宇宙矩阵 6 进 1 出）收紧尺寸，避免撑出胶囊 */
.bw-recipe-main.bw-dense {
    gap: 12px;
    min-height: 104px;
    padding: 12px 18px;
}

.bw-dense .bw-slots {
    gap: 10px;
}

.bw-dense .bw-slots-in {
    padding: 4px 12px;
}

.bw-dense .bw-slots .icon {
    width: 38px;
}

.bw-dense .bw-slot {
    padding-bottom: 14px;
}

.bw-dense .bw-slots-out .bw-slot {
    width: 60px;
    height: 60px;
    padding-bottom: 0;
}

.bw-dense .bw-slots-out .icon {
    width: 34px;
}

.bw-dense .bw-slots-out .bw-count {
    right: -8px;
    bottom: -12px;
}

.bw-dense .bw-rate {
    min-width: 72px;
}

.bw-dense .bw-rate-line {
    font-size: 14px;
}

.bw-slots {
    display: flex;
    flex: none;
    align-items: center;
    gap: 16px;
}

.bw-slots-in {
    padding: 6px 18px;
    border: 1px solid rgba(150, 195, 234, 0.2);
    border-radius: 999px;
}

.bw-slot {
    position: relative;
    padding-bottom: 16px;
}

.bw-slots .icon {
    width: 48px;

    img {
        filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5));
    }
}

.bw-count {
    position: absolute;
    bottom: 0;
    left: 50%;
    font-size: 12px;
    font-weight: 600;
    line-height: 14px;
    transform: translateX(-50%);
}

.bw-slots-in .bw-count {
    color: #9fe6ff;
    text-shadow: 0 0 8px rgba(110, 210, 255, 0.7);
}

.bw-slots-out .bw-count {
    right: -10px;
    bottom: -14px;
    left: auto;
    color: #ffb4b4;
    text-shadow: 0 0 8px rgba(255, 130, 130, 0.65);
    transform: none;
}

.bw-slots-out .bw-slot {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 78px;
    height: 78px;
    padding-bottom: 0;
    border: 1px solid rgba(150, 195, 234, 0.24);
    border-radius: 50%;
    background: radial-gradient(
        circle,
        rgba(20, 64, 108, 0.26),
        rgba(5, 25, 52, 0.48)
    );
}

.bw-slots-out .icon {
    width: 44px;
}

.bw-rate {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    min-width: 88px;
}

.bw-rate-line {
    color: #ffd794;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0.3px;
    line-height: 20px;
    white-space: nowrap;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7);
}

.bw-rate-arrows {
    display: flex;
    gap: 2px;
    color: rgba(197, 222, 244, 0.38);
    font-size: 11px;
    line-height: 1;
    transform: scaleX(1.15);
}

/* ---------- 增产效果 / 额外产出 / 电力消耗 ---------- */
.bw-stats {
    display: flex;
    align-items: flex-start;
    gap: 36px;
    margin-top: 16px;
    padding: 0 12px;
}

.bw-stat-col {
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
}

.bw-stat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 14px;
    line-height: 18px;
}

.bw-stat-label {
    color: #eceeed;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7);
}

.bw-stat-value {
    color: #ffd794;
    font-variant-numeric: tabular-nums;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7);
}

.bw-toggle {
    flex: none;
    width: 44px;
    height: 22px;
    padding: 2px;
    border: 1px solid rgba(236, 239, 240, 0.48);
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.18);
    box-sizing: border-box;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
}

.bw-knob {
    display: block;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #f2f3f3;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
    transition: transform 0.15s;
}

.bw-toggle.on {
    border-color: #e0e4e5;
    background: #9da5a9;
}

.bw-toggle.on .bw-knob {
    transform: translateX(22px);
}
</style>

<i18n>
{
    "zh": {
        "取消": "取消",
        "请指定制造配方": "请指定制造配方",
        "增产效果": "增产效果",
        "额外产出": "额外产出",
        "电力消耗": "电力消耗",
        "/ 分钟": "/ 分钟"
    },
    "en": {
        "取消": "Cancel",
        "请指定制造配方": "Please select a recipe",
        "增产效果": "Proliferation",
        "额外产出": "Extra Output",
        "电力消耗": "Power Usage",
        "/ 分钟": "/ min"
    },
    "fr": {
        "取消": "Annuler",
        "请指定制造配方": "Veuillez choisir une recette",
        "增产效果": "Prolifération",
        "额外产出": "Production bonus",
        "电力消耗": "Consommation",
        "/ 分钟": "/ min"
    }
}
</i18n>
