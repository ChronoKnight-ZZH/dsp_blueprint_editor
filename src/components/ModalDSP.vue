<template>
    <Teleport to="body">
        <dialog
            class="modal"
            :class="{ 'modal-transparent': props.transparent }"
            ref="dialog"
            tabindex="-1"
            @close="onclose"
            @click="onclick"
        >
            <div
                v-if="props.transparent"
                class="station-frame"
                aria-hidden="true"
            ></div>
            <div class="modal-window">
                <div class="modal-surface">
                    <slot></slot>
                </div>
            </div>
        </dialog>
    </Teleport>
</template>

<script setup lang="ts">
import { ref, watchEffect } from "vue";

const props = defineProps<{
    open?: boolean;
    /** 使用统一的游戏透明窗口样式（玻璃底 + 边框贴图），替换弹窗等使用 */
    transparent?: boolean;
}>();

const dialog = ref<HTMLDialogElement | null>(null);

watchEffect(() => {
    const d = dialog.value;
    if (!d) return;
    if (props.open) {
        if (!d.open) {
            d.showModal();
            if (props.transparent) d.focus();
        }
    } else {
        d.close();
    }
});

const emit = defineEmits<{
    (event: "update:open", value: boolean): void;
}>();

const onclose = () => {
    if (props.open) emit("update:open", false);
};

const onclick = (e: MouseEvent) => {
    // Enable clicking outside the dialog to close it
    if (e.target === dialog.value) emit("update:open", false);
};
</script>

<style lang="scss">
@import "./_glass";

.modal {
    padding: 0;
    border: 0;
    background: transparent;
}

/* 外框 + 磨砂面与配方窗口共用 _glass.scss */
.modal-window {
    @include glass-frame(24px);
    color: #fff;
    max-width: 300vw;
    width: max-content;
}

.modal-surface {
    @include glass-surface(24px);
    padding: 10px;
    max-height: 90vh;
    overflow: auto;
    box-sizing: border-box;

    /* 槽内容要盖在磨砂颗粒层（::before）之上 */
    > * {
        position: relative;
        z-index: 1;
    }
}

.modal::backdrop {
    opacity: 0.7;
    background: black;
}

/* ---------- 统一透明窗口样式：玻璃底 + 切角边框贴图 ---------- */
.modal.modal-transparent {
    position: fixed;
    inset: 0;
    margin: auto;
    width: min(560px, calc(100vw - 24px));
    max-width: none;
    max-height: calc(100vh - 24px);
    height: fit-content;
    overflow: hidden;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: #f4f4f4;
    font: 14px/1.4 "DSP Saira", "DSP Chinese", sans-serif;
    outline: none;
    isolation: isolate;
}

.modal.modal-transparent *,
.modal.modal-transparent *::before,
.modal.modal-transparent *::after {
    box-sizing: border-box;
}

.modal.modal-transparent:focus {
    outline: none;
}

.modal.modal-transparent :focus-visible {
    outline: 2px solid #8ee1ff;
    outline-offset: 1px;
}

.modal.modal-transparent::backdrop {
    opacity: 1;
    background: transparent;
}

/* Chromium 的 backdrop-filter 不支持 url(#station-glass)：用 blur + 冷色压暗近似原滤镜 */
.modal.modal-transparent::before {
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
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-content-3.png")
        9 30 12 12 fill / 9px 30px 12px 12px;
    mask-box-image: url("@/assets/icons/ui/ui-window-content-3.png") 9 30 12 12
        fill / 9px 30px 12px 12px;
}

.modal.modal-transparent > .station-frame {
    position: absolute;
    inset: -1px;
    pointer-events: none;
    background: #c4f4ff;
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-border-2.png")
        31 42 25 22 fill / 31px 42px 25px 22px;
    mask-box-image: url("@/assets/icons/ui/ui-window-border-2.png") 31 42 25 22
        fill / 31px 42px 25px 22px;
}

.modal.modal-transparent .modal-window {
    position: relative;
    padding: 0;
    background: transparent;
    clip-path: none;
    color: inherit;
    width: auto;
    max-width: none;
}

.modal.modal-transparent .modal-surface {
    position: relative;
    isolation: auto;
    padding: 22px 26px 24px;
    max-height: calc(100vh - 48px);
    overflow: auto;
    background: transparent;
    backdrop-filter: none;
    clip-path: none;
}

.modal.modal-transparent .modal-surface::before {
    display: none;
}
</style>
