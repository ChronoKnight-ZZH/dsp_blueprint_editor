<template>
    <Teleport to="body">
        <div
            ref="panelRef"
            class="station-port-filter"
            :style="{ left: position.left + 'px', top: position.top + 'px' }"
            role="dialog"
            aria-modal="false"
            :aria-label="t('过滤器')"
            tabindex="-1"
            @keydown.stop="onKeydown"
            @contextmenu.prevent
        >
            <div class="port-filter-title">{{ t("过滤器") }}</div>
            <div
                class="port-filter-grid"
                role="listbox"
                :aria-label="t('过滤器')"
            >
                <button
                    v-for="c in choices"
                    :key="c"
                    type="button"
                    class="port-filter-option"
                    :class="{
                        active: c === currentIdx,
                        'is-none': c === 0,
                        'is-warper': isWarperOption(c),
                    }"
                    role="option"
                    :aria-selected="c === currentIdx"
                    :aria-label="optionTitle(c)"
                    :title="optionTitle(c)"
                    @click="select(c, true)"
                >
                    <span
                        v-if="slotItemId(c) > 0 || isWarperOption(c)"
                        class="port-filter-item-icon"
                    >
                        <BuildingIcon
                            v-if="isWarperOption(c)"
                            :icon-id="itemIconId(1210)"
                            :alt="t('空间翘曲器')"
                        />
                        <BuildingIcon
                            v-else
                            :icon-id="slotItemId(c)"
                            :alt="optionTitle(c)"
                        />
                    </span>
                    <template v-else>{{ optionLabel(c) }}</template>
                </button>
            </div>
            <div class="port-filter-hint">
                {{ t("按 Tab / ← → 快速设置") }}
            </div>
        </div>
    </Teleport>
</template>

<script lang="ts" setup>
import {
    computed,
    inject,
    nextTick,
    onMounted,
    onUnmounted,
    reactive,
    ref,
    watch,
} from "vue";
import { useI18n } from "vue-i18n";

import { BlueprintBuilding, StationParameters } from "@/blueprint/parser";
import {
    SetStationPortCommand,
    stationPortItemChoices,
} from "@/blueprint/setStationPort";
import { itemIconId } from "@/data/icons";
import { isInterstellarStation } from "@/data/items";
import { itemName } from "@/i18n";
import { commandQueueKey } from "@/define";

import BuildingIcon from "./BuildingIcon.vue";

const { t } = useI18n();

const props = defineProps<{
    building: BlueprintBuilding;
    slotIndex: number;
    /** 端口在视口中的锚点坐标（由 BlueprintEditor 随相机每帧投影更新） */
    anchor: { x: number; y: number };
}>();

const emit = defineEmits<{
    (e: "close"): void;
}>();

const commandQueue = inject(commandQueueKey)!.value!;
const stateVersion = commandQueue.stateVersion;

const panelRef = ref<HTMLElement | null>(null);
const position = reactive({
    left: props.anchor.x + 18,
    top: props.anchor.y - 40,
});

const params = computed(() => {
    stateVersion.value;
    return props.building.parameters as StationParameters;
});
const inter = computed(() => isInterstellarStation(props.building.itemId));
const storageLength = computed(() => params.value?.storage?.length ?? 0);
const choices = computed(() =>
    stationPortItemChoices(params.value?.storage ?? [], inter.value)
);
const currentIdx = computed(() => {
    stateVersion.value;
    return params.value?.slots?.[props.slotIndex]?.storageIdx ?? 0;
});

const isWarperOption = (choice: number) =>
    choice > 0 && choice > storageLength.value && inter.value;

/** 该选项对应的物品栏已选货物时返回 itemId（0 = 空栏位或不是物品栏选项） */
const slotItemId = (choice: number) => {
    if (choice <= 0) return 0;
    const storage = params.value?.storage ?? [];
    if (choice > storage.length) return 0;
    return storage[choice - 1].itemId;
};

const optionLabel = (choice: number) =>
    choice <= 0 ? t("无") : `#${choice}`;

/** 选项提示：编号 + 对应物品栏当前物品名 / 空栏位；大塔第 6 项为空间翘曲器 */
const optionTitle = (choice: number) => {
    if (choice <= 0) return t("无");
    const storage = params.value?.storage ?? [];
    if (choice <= storage.length) {
        const id = storage[choice - 1].itemId;
        return `#${choice} · ${id > 0 ? itemName(id) : t("空栏位")}`;
    }
    return `#${choice} · ${t("空间翘曲器")}`;
};

const reposition = () => {
    const el = panelRef.value;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = rect.width || 176;
    const h = rect.height || 150;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = props.anchor.x + 18;
    if (left + w > vw - 8) left = props.anchor.x - w - 18;
    left = Math.max(8, Math.min(left, vw - w - 8));
    let top = props.anchor.y - h * 0.45;
    top = Math.max(8, Math.min(top, vh - h - 8));
    position.left = left;
    position.top = top;
};

watch(
    () => [props.anchor.x, props.anchor.y],
    () => nextTick(reposition),
    { flush: "post" }
);

/** 应用端口物品栏选择；点击选项后关闭，键盘快速设置时保持打开 */
const select = (choice: number, closeAfter: boolean) => {
    const slot = params.value?.slots?.[props.slotIndex];
    if (slot && slot.storageIdx !== choice) {
        commandQueue.push(
            new SetStationPortCommand(
                props.building,
                props.slotIndex,
                undefined,
                choice
            )
        );
    }
    if (closeAfter) emit("close");
};

const cycle = (delta: number) => {
    const list = choices.value;
    if (list.length === 0) return;
    let index = list.indexOf(currentIdx.value);
    if (index < 0) index = 0;
    const next = list[(index + delta + list.length) % list.length];
    select(next, false);
};

const onKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
        event.preventDefault();
        emit("close");
        return;
    }
    if (event.key === "Tab") {
        event.preventDefault();
        cycle(event.shiftKey ? -1 : 1);
        return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        cycle(1);
        return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        cycle(-1);
    }
};

/**
 * 点击编辑器画布以外区域时关闭；画布内点击由 BlueprintEditor 统一判断
 * （同端口切换关闭 / 其他端口切换目标 / 空白处关闭后再走选中逻辑）。
 */
const onDocPointerDown = (event: PointerEvent) => {
    const el = panelRef.value;
    if (!el) return;
    const target = event.target as Element | null;
    if (target && el.contains(target)) return;
    if (target && typeof target.closest === "function" && target.closest(".editor-root"))
        return;
    emit("close");
};

onMounted(() => {
    reposition();
    nextTick(reposition);
    window.addEventListener("resize", reposition);
    document.addEventListener("pointerdown", onDocPointerDown, true);
    panelRef.value?.focus({ preventScroll: true });
});

onUnmounted(() => {
    window.removeEventListener("resize", reposition);
    document.removeEventListener("pointerdown", onDocPointerDown, true);
});
</script>

<style lang="scss" scoped>
.station-port-filter {
    box-sizing: border-box;
    position: fixed;
    z-index: 3000;
    width: 176px;
    padding: 9px 11px 8px;
    color: #fff;
    border: 1px solid rgba(255, 255, 255, 0.72);
    border-radius: 4px;
    background: linear-gradient(
        160deg,
        rgba(104, 102, 58, 0.68) 0%,
        rgba(76, 74, 42, 0.66) 52%,
        rgba(58, 58, 34, 0.7) 100%
    );
    backdrop-filter: blur(10px) saturate(1.16);
    -webkit-backdrop-filter: blur(10px) saturate(1.16);
    box-shadow:
        0 8px 26px rgba(0, 0, 0, 0.38),
        inset 0 0 0 1px rgba(255, 255, 255, 0.12);
    font-family: "DSP Regular", "DSP Chinese", "Microsoft YaHei", sans-serif;
    user-select: none;
    outline: none;
}

.port-filter-title {
    text-align: center;
    font-size: 14px;
    line-height: 20px;
    letter-spacing: 0.04em;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
}

.port-filter-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px 2px;
    margin: 5px 0 7px;
}

.port-filter-option {
    display: grid;
    place-items: center;
    height: 30px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 2px;
    background: transparent;
    color: #fff;
    font: 15px/1 "DSP Regular", "DSP Chinese", sans-serif;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
    cursor: pointer;

    &:hover {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.45);
    }

    &.active {
        background: rgba(255, 255, 255, 0.2);
        border-color: rgba(255, 255, 255, 0.7);
    }

    &.is-none {
        color: rgba(255, 255, 255, 0.62);

        &.active {
            color: #fff;
        }
    }
}

.port-filter-item-icon {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;

    :deep(.icon) {
        display: block;
        width: 24px;
        height: 24px;
        padding: 0;
    }

    :deep(.icon img) {
        width: 24px;
        height: 24px;
        object-fit: contain;
    }
}

.port-filter-hint {
    font-size: 10px;
    line-height: 14px;
    text-align: center;
    color: rgba(255, 255, 255, 0.9);
    white-space: nowrap;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
}
</style>

<i18n>
{
    "zh": {
        "按 Tab / ← → 快速设置": "按 Tab / ← → 快速设置"
    },
    "en": {
        "按 Tab / ← → 快速设置": "Press Tab / ← → to quick set"
    },
    "fr": {
        "按 Tab / ← → 快速设置": "Tab / ← → pour définir rapidement"
    }
}
</i18n>
