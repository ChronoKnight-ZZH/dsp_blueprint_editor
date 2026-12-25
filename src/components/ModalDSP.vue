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
            <div class="station-frame" aria-hidden="true"></div>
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
    /** 窄版居中布局（批量替换等长表单使用），窗口视觉与默认弹窗一致 */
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
@import "./_game-window";

/* 统一弹窗：所有 ModalDSP 使用游戏内深色磨砂玻璃窗口（玻璃底 + 切角边框贴图） */
.modal {
    position: fixed;
    inset: 0;
    margin: auto;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: #f4f4f4;
    font: 14px/1.4 "DSP Saira", "DSP Chinese", sans-serif;
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 24px);
    overflow: visible;
    outline: none;
    isolation: isolate;
}

.modal,
.modal *,
.modal *::before,
.modal *::after {
    box-sizing: border-box;
}

.modal:focus {
    outline: none;
}

.modal :focus-visible {
    outline: 2px solid #8ee1ff;
    outline-offset: 1px;
}

.modal::backdrop {
    opacity: 0.7;
    background: black;
}

.modal::before {
    @include dsp-window-backdrop("small");
}

.modal > .station-frame {
    @include dsp-window-frame("small", -1px);
}

.modal-window {
    position: relative;
    color: #fff;
    width: max-content;
    max-width: calc(100vw - 24px);
}

.modal-surface {
    position: relative;
    padding: 22px 26px 24px;
    max-height: calc(100vh - 48px);
    overflow: auto;
}

/* 窄版居中弹窗：维持 560px 宽度与无遮罩背景 */
.modal.modal-transparent {
    width: min(560px, calc(100vw - 24px));
    max-width: none;
    max-height: calc(100vh - 24px);
}

.modal.modal-transparent::backdrop {
    opacity: 1;
    background: transparent;
}

.modal.modal-transparent .modal-window {
    width: auto;
    max-width: none;
}
</style>
