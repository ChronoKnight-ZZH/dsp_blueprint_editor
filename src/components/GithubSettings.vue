<template>
    <section class="github-settings">
        <button
            type="button"
            class="advanced-toggle"
            :class="{ open }"
            @click="open = !open"
        >
            <span>{{ t("GitHub API") }}</span>
            <span class="switch-track decorative" :class="{ on: open }"></span>
        </button>

        <div v-show="open" class="github-settings-body">
            <label for="github-token">{{ t("个人访问令牌") }}</label>
            <div class="token-row">
                <input
                    id="github-token"
                    v-model="draft"
                    :type="visible ? 'text' : 'password'"
                    :placeholder="t('未设置 Token')"
                    autocomplete="new-password"
                    spellcheck="false"
                />
                <button type="button" @click="visible = !visible">
                    {{ visible ? t("隐藏") : t("显示") }}
                </button>
                <button type="button" @click="save">{{ t("保存") }}</button>
                <button type="button" @click="clearToken">{{ t("清除") }}</button>
            </div>

            <p class="settings-hint">
                {{ hasToken ? t("当前已设置 Token") : t("当前未设置 Token，未认证额度较低") }}
            </p>

            <p v-if="messageText" class="settings-hint" :class="{ error: messageFailed }">
                {{ messageText }}
            </p>

            <!-- 安全提示：Token 是明文存本机的，必须让用户知道边界（方案 S10） -->
            <p class="settings-hint">{{ t("Token 仅保存在本浏览器，不会上传") }}</p>
            <p class="settings-hint">
                {{ t("建议使用仅含 Contents 读取权限的细粒度令牌") }}
            </p>
            <p class="settings-hint">
                {{ t("清除 Token 不会删除已缓存的蓝图与文件夹") }}
            </p>
        </div>
    </section>
</template>

<script setup lang="ts">
/**
 * 设置页 GitHub Token 区。
 *
 * Token 的读写全部交给 `githubSettings`（localStorage + 响应式单例），
 * 这里只负责输入、显示/隐藏、保存/清除与提示文案；不在组件里碰 localStorage，
 * 也不主动发请求验证 Token（省额度，方案 §5.6）。
 */
import { computed, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
    clearGithubToken,
    githubSettings,
    saveGithubToken,
} from "@/resources/githubSettings";
import { noticeTextKey } from "@/resources/messages";
import type { NoticeCode } from "@/resources/messages";

const { t } = useI18n();

const MESSAGE_DURATION_MS = 4000;

const open = ref(false);
const visible = ref(false);
const draft = ref(githubSettings.token);
const message = ref<NoticeCode | "">("");
let messageTimer: number | undefined;

const messageFailed = computed(
    () => message.value === "TOKEN_SAVE_FAILED" || message.value === "TOKEN_EMPTY"
);
const hasToken = computed(() => githubSettings.token.length > 0);
const messageText = computed(() =>
    message.value ? t(noticeTextKey(message.value)) : ""
);

watch(message, (value) => {
    if (!value) return;
    globalThis.clearTimeout(messageTimer);
    messageTimer = globalThis.setTimeout(
        () => (message.value = ""),
        MESSAGE_DURATION_MS
    );
});
onUnmounted(() => globalThis.clearTimeout(messageTimer));

function save() {
    const result = saveGithubToken(draft.value);
    if (result.ok) {
        // 以存储里的值为准：界面上的 draft 可能还带首尾空格
        draft.value = githubSettings.token;
        message.value = "TOKEN_SAVED";
        return;
    }
    message.value = result.error === "EMPTY_TOKEN" ? "TOKEN_EMPTY" : "TOKEN_SAVE_FAILED";
}

function clearToken() {
    clearGithubToken();
    draft.value = "";
    message.value = "TOKEN_CLEARED";
}
</script>

<style lang="scss" scoped>
/* 两级类名压过 App.vue 里 `ul.operations > li button` 的全宽规则 */
.github-settings {
    margin: 6px 0;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.05);
    overflow: hidden;
}

.github-settings .advanced-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 7px 10px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.9rem;
    cursor: pointer;

    &:hover {
        background: rgba(255, 255, 255, 0.08);
    }
}

.github-settings .switch-track {
    position: relative;
    flex: none;
    width: 38px;
    height: 20px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.24);
    transition: background 0.15s;

    &::after {
        content: "";
        position: absolute;
        left: 2px;
        top: 2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #fff;
        transition: transform 0.15s;
    }

    &.on {
        background: #64a0dc;

        &::after {
            transform: translateX(18px);
        }
    }
}

.github-settings-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 4px 10px 10px;
    font-size: 0.9rem;
}

.token-row {
    display: flex;
    align-items: center;
    gap: 6px;

    input {
        flex: 1;
        min-width: 0;
        padding: 4px 6px;
        border: 1px solid rgba(255, 255, 255, 0.24);
        border-radius: 3px;
        background: rgba(0, 0, 0, 0.4);
        color: inherit;
        font: inherit;
    }

    button {
        flex: none;
        width: auto;
        padding: 4px 8px;
        border: 1px solid rgba(255, 255, 255, 0.24);
        border-radius: 3px;
        background: rgba(255, 255, 255, 0.08);
        color: inherit;
        font: inherit;
        cursor: pointer;

        &:hover {
            background: rgba(255, 255, 255, 0.16);
        }
    }
}

.settings-hint {
    margin: 0;
    color: rgba(255, 255, 255, 0.55);
    font-size: 0.8rem;

    &.error {
        color: #ff8a8a;
    }
}
</style>

<i18n>
{
    "zh": {
        "GitHub API": "GitHub API",
        "个人访问令牌": "个人访问令牌",
        "未设置 Token": "未设置 Token",
        "显示": "显示",
        "隐藏": "隐藏",
        "保存": "保存",
        "清除": "清除",
        "Token 已保存": "Token 已保存",
        "Token 已清除": "Token 已清除",
        "Token 保存失败": "Token 保存失败",
        "请输入 Token": "请输入 Token",
        "Token 仅保存在本浏览器，不会上传": "Token 仅保存在本浏览器，不会上传",
        "建议使用仅含 Contents 读取权限的细粒度令牌": "建议使用仅含 Contents 读取权限的细粒度令牌",
        "清除 Token 不会删除已缓存的蓝图与文件夹": "清除 Token 不会删除已缓存的蓝图与文件夹",
        "当前已设置 Token": "当前已设置 Token",
        "当前未设置 Token，未认证额度较低": "当前未设置 Token，未认证额度较低"
    },
    "en": {
        "GitHub API": "GitHub API",
        "个人访问令牌": "Personal Access Token",
        "未设置 Token": "No token set",
        "显示": "Show",
        "隐藏": "Hide",
        "保存": "Save",
        "清除": "Clear",
        "Token 已保存": "Token saved",
        "Token 已清除": "Token cleared",
        "Token 保存失败": "Failed to save the token",
        "请输入 Token": "Enter a token",
        "Token 仅保存在本浏览器，不会上传": "The token is stored only in this browser and is never uploaded",
        "建议使用仅含 Contents 读取权限的细粒度令牌": "Use a fine-grained token with Contents read-only permission",
        "清除 Token 不会删除已缓存的蓝图与文件夹": "Clearing the token does not delete cached blueprints or folders",
        "当前已设置 Token": "A token is currently set",
        "当前未设置 Token，未认证额度较低": "No token is set; unauthenticated rate limits are lower"
    }
}
</i18n>
