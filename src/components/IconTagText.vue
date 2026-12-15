<template>
    <span class="tag-text">
        <template v-for="(seg, i) of segments" :key="i">
            <template v-if="seg.type === 'text'">{{ seg.text }}</template>
            <span
                v-else-if="seg.entry"
                class="tag-inline"
                :title="t(seg.entry.name)"
                role="img"
                :aria-label="t(seg.entry.name)"
            >
                <TagIcon
                    :icon-id="seg.entry.iconId"
                    :name="t(seg.entry.name)"
                />
                <span v-if="seg.includeName" class="tag-inline-name">{{
                    t(seg.entry.name)
                }}</span>
            </span>
            <template v-else>{{ seg.raw }}</template>
        </template>
    </span>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { parseIconTagText } from "@/blueprint/iconTagText";
import TagIcon from "./TagIcon.vue";

/**
 * 只读富文本：把 `\tag;` / `\tag-;` 渲染成内联图标。
 *
 * 缩略图文字、属性预览等只需要展示的地方用它；编辑态交给 IconTagInput。
 */
const props = defineProps<{
    value: string;
}>();

const { t } = useI18n();
const segments = computed(() => parseIconTagText(props.value));
</script>

<style scoped>
.tag-text {
    white-space: pre-wrap;
}

.tag-inline {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    vertical-align: middle;
}

.tag-inline-name {
    line-height: 1;
}
</style>
