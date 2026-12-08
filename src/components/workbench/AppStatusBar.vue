<template>
    <footer class="wb-statusbar">
        <div class="wb-status-group">
            <!-- 三个面板开关：与「窗口」菜单、快捷键共用同一份布局状态 -->
            <button
                type="button"
                class="wb-status-toggle"
                :class="{ on: leftVisible }"
                :title="leftVisible ? t('隐藏左侧边栏') : t('显示左侧边栏')"
                :aria-pressed="leftVisible"
                @click="emit('toggle-left')"
            >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
                    <path d="M6 2.5v11" />
                </svg>
            </button>
            <button
                type="button"
                class="wb-status-toggle"
                :class="{ on: bottomVisible }"
                :title="bottomVisible ? t('隐藏底部面板') : t('显示底部面板')"
                :aria-pressed="bottomVisible"
                @click="emit('toggle-bottom')"
            >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
                    <path d="M1.5 9.5h13" />
                </svg>
            </button>
            <button
                type="button"
                class="wb-status-toggle"
                :class="{ on: rightVisible }"
                :title="rightVisible ? t('隐藏右侧边栏') : t('显示右侧边栏')"
                :aria-pressed="rightVisible"
                @click="emit('toggle-right')"
            >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
                    <path d="M10 2.5v11" />
                </svg>
            </button>

            <span class="wb-status-sep"></span>

            <span
                class="wb-status-item wb-status-primary"
                :title="fileName || blueprintName"
                >{{ blueprintName }}</span
            >
            <span class="wb-status-item">{{ t("建筑数") }} {{ buildingCount }}</span>
            <span v-if="fileName" class="wb-status-item wb-status-file">{{
                fileName
            }}</span>
        </div>

        <div class="wb-status-group wb-status-group-right">
            <SWStatus />
            <span class="wb-status-item">{{ version }}</span>
            <a
                class="wb-status-link"
                :href="githubUrl"
                target="_blank"
                rel="noopener noreferrer"
                >{{ t("GitHub") }}</a
            >
            <a
                class="wb-status-link"
                :href="feedbackUrl"
                target="_blank"
                rel="noopener noreferrer"
                >{{ t("反馈") }}</a
            >
        </div>
    </footer>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import SWStatus from "@/swStatus.vue";

defineProps<{
    leftVisible: boolean;
    rightVisible: boolean;
    bottomVisible: boolean;
    /** 当前蓝图名（缩略图文字 / 文件名 / 未打开时的占位） */
    blueprintName: string;
    buildingCount: number;
    /** 资源管理器当前文件；空串表示没有打开的文件 */
    fileName: string;
    version: string;
    githubUrl: string;
    feedbackUrl: string;
}>();

const emit = defineEmits<{
    (e: "toggle-left"): void;
    (e: "toggle-right"): void;
    (e: "toggle-bottom"): void;
}>();

const { t } = useI18n();
</script>

<style lang="scss" scoped>
.wb-statusbar {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    height: var(--wb-statusbar-height);
    padding: 0 8px;
    background: var(--wb-bar-bg);
    border-top: 1px solid var(--wb-border);
    color: var(--wb-text-dim);
    font-size: 11px;
    white-space: nowrap;
    user-select: none;
    overflow: hidden;
}

.wb-status-group {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
}

.wb-status-group-right {
    flex: none;
    gap: 10px;
}

.wb-status-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--wb-text-muted);
    cursor: pointer;

    svg {
        width: 14px;
        height: 14px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.2;
    }

    &:hover {
        color: var(--wb-text);
        background: var(--wb-hover);
    }

    &.on {
        color: var(--wb-accent);

        svg {
            fill: currentColor;
            fill-opacity: 0.22;
        }
    }
}

.wb-status-sep {
    width: 1px;
    height: 12px;
    margin: 0 6px;
    background: var(--wb-border);
}

.wb-status-item {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;

    /* 左侧一组用紧凑间距，开关按钮用 gap 控，文字项靠 margin 分开 */
    & + .wb-status-item {
        margin-inline-start: 10px;
    }
}

.wb-status-primary {
    max-width: 320px;
    color: var(--wb-text);
}

.wb-status-file {
    max-width: 240px;
    color: var(--wb-text-muted);
}

.wb-status-link {
    color: var(--wb-text-dim);
    text-decoration: none;

    &:hover {
        color: var(--wb-accent);
        text-decoration: underline;
    }
}
</style>

<i18n>
{
    "zh": {
        "显示左侧边栏": "显示左侧边栏",
        "隐藏左侧边栏": "隐藏左侧边栏",
        "显示右侧边栏": "显示右侧边栏",
        "隐藏右侧边栏": "隐藏右侧边栏",
        "显示底部面板": "显示底部面板",
        "隐藏底部面板": "隐藏底部面板",
        "建筑数": "建筑数",
        "GitHub": "GitHub",
        "反馈": "反馈"
    },
    "en": {
        "显示左侧边栏": "Show left sidebar",
        "隐藏左侧边栏": "Hide left sidebar",
        "显示右侧边栏": "Show right sidebar",
        "隐藏右侧边栏": "Hide right sidebar",
        "显示底部面板": "Show bottom panel",
        "隐藏底部面板": "Hide bottom panel",
        "建筑数": "Buildings",
        "GitHub": "GitHub",
        "反馈": "Feedback"
    }
}
</i18n>
