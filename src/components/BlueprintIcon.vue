<template>
    <svg
        class="bp-icon"
        :class="{ editable: props.editable, bare: props.bare }"
        viewBox="-50 -50 100 100"
        xmlns="http://www.w3.org/2000/svg"
    >
        <template v-if="iconUrls">
            <template v-for="(l, i) of layout" :key="i">
                <g
                    v-if="props.editable"
                    class="icon-slot"
                    role="button"
                    tabindex="0"
                    @click="onSlotClick(i, $event)"
                    @contextmenu.prevent="emit('clear', i)"
                    @keydown.delete.prevent="emit('clear', i)"
                    @keydown.backspace.prevent="emit('clear', i)"
                >
                    <image
                        v-if="iconUrls[i] !== null"
                        :x="l.x"
                        :y="l.y"
                        :width="l.w"
                        :height="l.w"
                        :href="iconUrls[i]!"
                    />
                    <rect
                        v-else
                        class="icon-slot-empty"
                        :x="l.x + 1"
                        :y="l.y + 1"
                        :width="l.w - 2"
                        :height="l.w - 2"
                        rx="3"
                    />
                    <text
                        v-if="iconUrls[i] === null"
                        class="icon-slot-plus"
                        :x="l.x + l.w / 2"
                        :y="l.y + l.w / 2 + 1"
                        text-anchor="middle"
                        dominant-baseline="central"
                    >
                        +
                    </text>
                    <rect
                        class="icon-slot-hit"
                        :x="l.x"
                        :y="l.y"
                        :width="l.w"
                        :height="l.w"
                    />
                    <!-- 有图标时在槽位右上角给出清除按钮：右键 / Delete 同样可清除 -->
                    <g
                        v-if="iconUrls[i] !== null"
                        class="icon-slot-clear"
                        @click.stop="emit('clear', i)"
                        @mousedown.stop
                    >
                        <circle
                            :cx="l.x + l.w - 6"
                            :cy="l.y + 6"
                            r="6"
                        />
                        <text
                            :x="l.x + l.w - 6"
                            :y="l.y + 6"
                            text-anchor="middle"
                            dominant-baseline="central"
                        >
                            ×
                        </text>
                    </g>
                </g>
                <image
                    v-else-if="iconUrls[i] !== null"
                    :x="l.x"
                    :y="l.y"
                    :width="l.w"
                    :height="l.w"
                    :href="iconUrls[i]!"
                />
            </template>
        </template>
    </svg>
</template>

<script lang="ts">
const allLayouts = new Map([
    [0, []],
    [1, []],
    [10, [{ x: 0, y: 0, w: 80 }]],
    [11, [{ x: 0, y: 0, w: 40 }]],
    [
        20,
        [
            { x: -20, y: 0, w: 40 },
            { x: 20, y: 0, w: 40 },
        ],
    ],
    [
        21,
        [
            { x: -4, y: 0, w: 80 },
            { x: 22, y: -22, w: 40 },
        ],
    ],
    [
        22,
        [
            { x: -4, y: 0, w: 80 },
            { x: 22, y: 22, w: 40 },
        ],
    ],
    [
        23,
        [
            { x: 4, y: 0, w: 80 },
            { x: -22, y: 22, w: 40 },
        ],
    ],
    [
        24,
        [
            { x: 4, y: 0, w: 80 },
            { x: -22, y: -22, w: 40 },
        ],
    ],
    [
        30,
        [
            { x: 0, y: 20, w: 40 },
            { x: -22, y: -21, w: 40 },
            { x: 22, y: -21, w: 40 },
        ],
    ],
    [
        31,
        [
            { x: 0, y: -20, w: 40 },
            { x: -22, y: 21, w: 40 },
            { x: 22, y: 21, w: 40 },
        ],
    ],
    [
        32,
        [
            { x: 0, y: 0, w: 80 },
            { x: -22, y: 22, w: 40 },
            { x: 22, y: -22, w: 40 },
        ],
    ],
    [
        33,
        [
            { x: 0, y: 0, w: 80 },
            { x: 22, y: 22, w: 40 },
            { x: -22, y: -22, w: 40 },
        ],
    ],
    [
        40,
        [
            { x: -20, y: 20, w: 40 },
            { x: 20, y: 20, w: 40 },
            { x: -20, y: -20, w: 40 },
            { x: 20, y: -20, w: 40 },
        ],
    ],
    [
        41,
        [
            { x: -25, y: 0, w: 40 },
            { x: 25, y: 0, w: 40 },
            { x: 0, y: 25, w: 40 },
            { x: 0, y: -25, w: 40 },
        ],
    ],
    [
        50,
        [
            { x: -20, y: 20, w: 40 },
            { x: 20, y: 20, w: 40 },
            { x: -20, y: -20, w: 40 },
            { x: 20, y: -20, w: 40 },
            { x: 0, y: 0, w: 40 },
        ],
    ],
    [
        51,
        [
            { x: -16, y: -25, w: 40 },
            { x: 16, y: -25, w: 40 },
            { x: -26, y: 4, w: 40 },
            { x: 26, y: 4, w: 40 },
            { x: 0, y: 25, w: 40 },
        ],
    ],
]);
for (const l of allLayouts.values()) {
    for (const i of l) {
        i.x -= i.w / 2;
        i.y = -i.y - i.w / 2;
    }
}
</script>

<script lang="ts" setup>
import { iconUrl } from "@/data/icons";
import { computed, ref, watchEffect } from "vue";

const props = defineProps<{
    layoutId: number;
    icons?: number[];
    editable?: boolean;
    /**
     * 去掉图标自带的渐变底色，底图交给外层容器提供。
     * 信息页的缩略图卡片要把游戏里的蓝图网格底图垫在图标下面，用的就是这个。
     */
    bare?: boolean;
}>();

const emit = defineEmits<{
    (event: "edit", index: number, anchor?: Element): void;
    (event: "clear", index: number): void;
}>();

/** 把点击的槽位元素一并传出，供图标选择器贴边定位 */
function onSlotClick(index: number, e: MouseEvent) {
    emit("edit", index, (e.currentTarget as Element | null) ?? undefined);
}

const layout = computed(() => allLayouts.get(props.layoutId) ?? []);
const iconUrls = ref<(string | null)[] | null>(null);
watchEffect(async () => {
    if (!props.icons) {
        iconUrls.value = null;
        return;
    }
    iconUrls.value = await Promise.all(
        props.icons.map((i) => (i > 0 ? iconUrl(i) : null))
    );
});
</script>

<style>
.bp-icon {
    background: linear-gradient(to right bottom, #5f9dfa, #547acf);

    /* 底色交给外层容器时自身必须透明，否则会盖住容器背景 */
    &.bare {
        background: transparent;
    }

    &.editable .icon-slot {
        cursor: pointer;

        &:focus-visible {
            outline: none;

            .icon-slot-hit {
                fill: rgba(255, 255, 255, 0.25);
                stroke: white;
                stroke-width: 1;
            }
        }
    }

    .icon-slot-clear {
        opacity: 0;
        transition: opacity 0.15s;

        circle {
            fill: rgba(12, 18, 26, 0.88);
            stroke: rgba(255, 255, 255, 0.65);
            stroke-width: 0.5;
            cursor: pointer;
        }

        text {
            fill: white;
            font-size: 10px;
            font-weight: 700;
            pointer-events: none;
        }
    }

    &.editable .icon-slot:hover .icon-slot-clear,
    &.editable .icon-slot:focus-within .icon-slot-clear,
    &.editable .icon-slot:focus-visible .icon-slot-clear {
        opacity: 1;
    }

    .icon-slot-empty {
        fill: rgba(255, 255, 255, 0.18);
        stroke: rgba(255, 255, 255, 0.75);
        stroke-width: 1;
        stroke-dasharray: 3 2;
    }

    .icon-slot-plus {
        fill: white;
        font-size: 22px;
        font-weight: bold;
        pointer-events: none;
    }

    .icon-slot-hit {
        fill: transparent;
        pointer-events: all;
    }

    &.editable .icon-slot:hover .icon-slot-hit {
        fill: rgba(255, 255, 255, 0.25);
    }
}
</style>
