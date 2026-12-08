<template>
    <Modal :open="open" @update:open="emit('update:open', $event)">
        <div class="about-dialog">
            <h2 class="about-title">{{ t("关于") }} Blueprint Studio</h2>
            <p class="about-desc">{{ t("戴森球计划蓝图编辑器") }}</p>

            <dl class="about-fields">
                <dt>{{ t("版本") }}</dt>
                <dd><code>{{ version }}</code></dd>
            </dl>

            <div class="about-links">
                <a :href="githubUrl" target="_blank" rel="noopener noreferrer">
                    {{ t("GitHub") }}
                </a>
                <a :href="feedbackUrl" target="_blank" rel="noopener noreferrer">
                    {{ t("反馈") }}
                </a>
            </div>

            <div class="about-actions">
                <button type="button" @click="emit('update:open', false)">
                    {{ t("关闭") }}
                </button>
            </div>
        </div>
    </Modal>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import Modal from "@/components/ModalDSP.vue";

defineProps<{
    open: boolean;
    version: string;
    githubUrl: string;
    feedbackUrl: string;
}>();

const emit = defineEmits<{
    (e: "update:open", value: boolean): void;
}>();

const { t } = useI18n();
</script>

<style lang="scss" scoped>
.about-dialog {
    min-width: 280px;
    color: var(--wb-text);
}

.about-title {
    margin: 0 0 6px;
    font-size: 15px;
    font-weight: 600;
}

.about-desc {
    margin: 0 0 12px;
    color: var(--wb-text-muted);
    font-size: 12px;
}

.about-fields {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0 0 12px;
    font-size: 12px;

    dt {
        color: var(--wb-text-muted);
    }

    dd {
        margin: 0;
    }

    code {
        font-family: "Menlo", "Consolas", monospace;
        font-size: 11px;
        color: var(--wb-accent);
    }
}

.about-links {
    display: flex;
    gap: 16px;
    margin-bottom: 14px;
    font-size: 12px;

    a {
        color: var(--wb-accent);
        text-decoration: none;

        &:hover {
            text-decoration: underline;
        }
    }
}

.about-actions {
    display: flex;
    justify-content: flex-end;

    button {
        padding: 3px 14px;
        border: 0;
        background: var(--wb-accent-strong);
        color: #fff;
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }
}
</style>

<i18n>
{
    "zh": {
        "关于": "关于",
        "戴森球计划蓝图编辑器": "戴森球计划蓝图编辑器",
        "版本": "版本",
        "GitHub": "GitHub",
        "反馈": "反馈",
        "关闭": "关闭"
    },
    "en": {
        "关于": "About",
        "戴森球计划蓝图编辑器": "Dyson Sphere Program blueprint editor",
        "版本": "Version",
        "GitHub": "GitHub",
        "反馈": "Feedback",
        "关闭": "Close"
    }
}
</i18n>
