<template>
    <div class="station-slider" :style="{ '--fill': fill }">
        <label>{{ label }}</label>
        <input
            type="range"
            min="0"
            :max="steps.length - 1"
            step="1"
            :value="localIndex"
            :disabled="disabled"
            :aria-label="label"
            :aria-valuetext="displayValue"
            @input="onInput"
            @change="onChange"
        />
        <span class="station-slider-value">{{ displayValue }}</span>
        <slot />
    </div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";

const props = defineProps<{
    label: string;
    /** 当前值（滑块单位，必须是 steps 之一或接近） */
    value: number;
    /** 刻度数组（滑块单位） */
    steps: number[];
    /** 显示格式化，缺省直接 String(v) */
    format?: (v: number) => string;
    disabled?: boolean;
}>();

const emit = defineEmits<{
    (e: "change", value: number): void;
}>();

/** 找到 value 在 steps 中的最近索引（容忍浮点误差） */
const valueToIndex = (v: number) => {
    let best = 0;
    let bestDist = Infinity;
    for (let j = 0; j < props.steps.length; j++) {
        const d = Math.abs(props.steps[j] - v);
        if (d < bestDist) {
            bestDist = d;
            best = j;
        }
    }
    return best;
};

const localIndex = ref(valueToIndex(props.value));

watch(
    () => props.value,
    (v) => {
        localIndex.value = valueToIndex(v);
    }
);

const fill = computed(() => {
    const max = Math.max(1, props.steps.length - 1);
    return Math.min(1, Math.max(0, localIndex.value / max));
});

const displayValue = computed(() => {
    const v = props.steps[localIndex.value];
    return props.format ? props.format(v) : String(v);
});

const onInput = (e: Event) => {
    // 拖动中只更新本地索引，松开后再写入蓝图数据
    localIndex.value = Number((e.target as HTMLInputElement).value);
};

const onChange = () => {
    emit("change", props.steps[localIndex.value]);
};
</script>

<style lang="scss">
/* 参考 ui-window-containers.css 的 .station-slider / .station-check 样式 */
.station-window .station-slider {
    position: relative;
    display: grid;
    grid-template-columns: 147px 164px 56px 133px;
    align-items: center;
    height: 20px;
    padding-left: 5px;
    user-select: none;
}

.station-window .station-slider > label,
.station-window .station-check {
    color: #d0d1d0;
    font-family: "DSP Regular", "DSP Chinese", sans-serif;
}

.station-window .station-slider > input {
    appearance: none;
    -webkit-appearance: none;
    width: 164px;
    height: 20px;
    border: 0;
    padding: 0;
    margin: 0;
    background: none;
    cursor: default;
    outline: none;
    --bar-color: #f4f4f4;
}

.station-window .station-slider > input::-webkit-slider-runnable-track {
    height: 10px;
    border: 0;
    background:
        linear-gradient(
                to right,
                var(--bar-color) calc(var(--fill) * 100%),
                transparent calc(var(--fill) * 100%)
            )
            center / 160px 6px no-repeat,
        #000000d4;
}

.station-window .station-slider > input::-webkit-slider-thumb {
    appearance: none;
    -webkit-appearance: none;
    width: 0;
    height: 6px;
}

.station-window
    .station-slider
    > input:enabled:is(:hover, :active, :focus-visible) {
    --bar-color: white;
}

.station-window .station-slider::after {
    content: "";
    position: absolute;
    left: 154px;
    top: 7px;
    width: calc(160px * var(--fill));
    height: 6px;
    background: white;
    filter: drop-shadow(0 0 3px #ffffffa0) drop-shadow(0 0 6px #ffffff65);
    opacity: 0;
    transition: opacity 100ms;
    pointer-events: none;
}

.station-window
    .station-slider:has(> input:enabled:is(:hover, :active, :focus-visible))::after {
    opacity: 1;
}

.station-window .station-slider > input:disabled {
    --bar-color: #ffffff33;
    cursor: default;
}

.station-window .station-slider-value {
    text-align: right;
    color: white;
    white-space: nowrap;
}

.station-window .station-check {
    display: flex;
    align-items: center;
    margin-left: 16px;
    white-space: nowrap;
    gap: 0;
}

.station-window .station-check input {
    appearance: none;
    -webkit-appearance: none;
    width: 20px;
    height: 20px;
    border: 0;
    padding: 0;
    margin: 0;
    background: url("@/assets/icons/ui/ui-checkbox-off.png") center / contain
        no-repeat;
    opacity: 0.8;
    cursor: pointer;
}

.station-window .station-check input:checked {
    background-image: url("@/assets/icons/ui/ui-checkbox-on.png");
    opacity: 1;
}

.station-window .station-check input:focus-visible {
    outline: 2px solid #8ee1ff;
    outline-offset: 1px;
}
</style>
