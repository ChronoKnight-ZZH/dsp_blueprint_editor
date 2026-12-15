<template>
    <img
        v-if="src"
        class="tag-icon"
        :src="src"
        :alt="props.name ?? ''"
        :title="props.name"
        draggable="false"
    />
    <span v-else class="tag-icon tag-icon-empty" :title="props.name"></span>
</template>

<script lang="ts" setup>
import { ref, watchEffect } from "vue";
import { iconUrl } from "@/data/icons";

/**
 * 按数值图标 ID 渲染一张内联小图标。
 *
 * 与 `BuildingIcon` 的区别：这里只负责 `1.4em` 左右的行内图标，不带
 * 固定宽度和数量角标，供文本 token 与选择器网格复用。
 */
const props = defineProps<{
    iconId: number;
    name?: string;
}>();

const src = ref("");

watchEffect(async () => {
    src.value = "";
    try {
        src.value = await iconUrl(props.iconId);
    } catch {
        // 未知/缺失图标保留空占位，不让整段文本渲染失败
    }
});
</script>

<style scoped>
.tag-icon {
    display: inline-block;
    width: 1.4em;
    height: 1.4em;
    object-fit: contain;
    vertical-align: middle;
    user-select: none;
}

.tag-icon-empty {
    border: 1px dashed currentColor;
    border-radius: 2px;
    opacity: 0.45;
}
</style>
