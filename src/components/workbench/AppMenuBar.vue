<template>
    <header ref="rootEl" class="wb-titlebar">
        <!-- 品牌区：与设计稿一致，左侧图标 + Blueprint Studio -->
        <div class="wb-brand">
            <svg
                class="wb-brand-icon"
                viewBox="0 0 16 16"
                aria-hidden="true"
            >
                <path
                    d="M8 1.2 14.8 8 8 14.8 1.2 8Z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.2"
                />
                <path d="M8 4.4 11.6 8 8 11.6 4.4 8Z" fill="currentColor" opacity=".55" />
            </svg>
            <span class="wb-brand-name">{{ brand }}</span>
        </div>

        <nav class="wb-menubar" role="menubar" aria-label="main menu">
            <div
                v-for="(menu, index) in menus"
                :key="menu.id"
                class="wb-menu"
                role="none"
            >
                <button
                    type="button"
                    role="menuitem"
                    class="wb-menu-title"
                    :class="{ open: openIndex === index }"
                    :aria-expanded="openIndex === index"
                    aria-haspopup="true"
                    @click="toggle(index)"
                    @pointerenter="hover(index)"
                >
                    {{ menu.label }}
                </button>

                <div
                    v-if="openIndex === index"
                    class="wb-menu-popup"
                    role="menu"
                    :aria-label="menu.label"
                >
                    <template
                        v-for="(item, itemIndex) in menu.items"
                        :key="item.id ?? `sep-${itemIndex}`"
                    >
                        <div
                            v-if="item.separator"
                            class="wb-menu-separator"
                            role="separator"
                        ></div>
                        <div
                            v-else-if="item.header"
                            class="wb-menu-header"
                        >
                            {{ item.label }}
                        </div>
                        <button
                            v-else
                            type="button"
                            role="menuitem"
                            class="wb-menu-item"
                            :class="{ checked: item.checked }"
                            :disabled="item.disabled"
                            @click="run(item)"
                        >
                            <span class="wb-menu-check">{{
                                item.checked ? "✓" : ""
                            }}</span>
                            <span class="wb-menu-label">{{ item.label }}</span>
                            <span class="wb-menu-shortcut">{{
                                item.shortcut ?? ""
                            }}</span>
                        </button>
                    </template>
                </div>
            </div>
        </nav>

        <div class="wb-titlebar-spacer"></div>
        <slot name="actions"></slot>
    </header>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import type { MenuDefinition, MenuItemDefinition } from "./menuTypes";

defineProps<{
    brand: string;
    menus: MenuDefinition[];
}>();

const emit = defineEmits<{
    (e: "command", id: string): void;
}>();

const rootEl = ref<HTMLElement | null>(null);
/** 当前展开的菜单下标；null = 全部收起 */
const openIndex = ref<number | null>(null);

/**
 * 菜单展开后再把鼠标移到别的标题上要直接切换（VS Code 行为）；
 * 未展开时悬浮不抢焦点，避免鼠标扫过就弹菜单。
 */
function hover(index: number) {
    if (openIndex.value !== null && openIndex.value !== index)
        openIndex.value = index;
}

function toggle(index: number) {
    openIndex.value = openIndex.value === index ? null : index;
}

function close() {
    openIndex.value = null;
}

function run(item: MenuItemDefinition) {
    if (item.disabled || !item.id) return;
    close();
    emit("command", item.id);
}

/** 点击菜单之外（含另一个菜单的弹层）时收起 */
const onPointerDown = (event: PointerEvent) => {
    if (openIndex.value === null) return;
    const root = rootEl.value;
    if (root && event.target instanceof Node && root.contains(event.target))
        return;
    close();
};

/** Esc 关闭；与画布快捷键互不干扰，只在菜单展开时拦截 */
const onKeyDown = (event: KeyboardEvent) => {
    if (openIndex.value === null) return;
    if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
    }
};

const onWindowBlur = () => close();

onMounted(() => {
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onWindowBlur);
});

onUnmounted(() => {
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", onWindowBlur);
});
</script>

<style lang="scss" scoped>
.wb-titlebar {
    position: relative;
    /* 高于左右侧栏与底部面板，下拉菜单才不会被侧栏盖住 */
    z-index: 50;
    flex: none;
    display: flex;
    align-items: center;
    height: var(--wb-titlebar-height);
    padding: 0 8px;
    gap: 6px;
    background: var(--wb-titlebar-bg);
    border-bottom: 1px solid var(--wb-border);
    color: var(--wb-text-dim);
    font-size: 12px;
    user-select: none;
}

.wb-brand {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    padding-right: 6px;
}

.wb-brand-icon {
    width: 16px;
    height: 16px;
    color: var(--wb-accent);
}

.wb-brand-name {
    color: #d9e0ea;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.2px;
    white-space: nowrap;
}

.wb-menubar {
    display: flex;
    align-items: stretch;
    height: 100%;
    flex: none;
}

.wb-menu {
    position: relative;
    display: flex;
    align-items: center;
}

.wb-menu-title {
    height: 24px;
    padding: 0 8px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: inherit;
    font: inherit;
    line-height: 24px;
    cursor: pointer;
    white-space: nowrap;

    &:hover {
        color: var(--wb-text);
        background: var(--wb-hover);
    }

    &.open {
        color: var(--wb-text);
        background: var(--wb-active);
    }
}

.wb-menu-popup {
    position: absolute;
    top: calc(100% + 1px);
    left: 0;
    min-width: 224px;
    padding: 4px 0;
    border: 1px solid var(--wb-border);
    border-radius: 4px;
    background: #21262f;
    box-shadow: var(--wb-shadow);
    z-index: 60;
}

.wb-menu-item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 24px;
    padding: 0 8px 0 2px;
    border: 0;
    background: transparent;
    color: var(--wb-text-dim);
    font: inherit;
    text-align: start;
    cursor: pointer;

    &:hover:not([disabled]) {
        color: var(--wb-text);
        background: var(--wb-active);
    }

    &[disabled] {
        color: var(--wb-text-muted);
        opacity: 0.5;
        cursor: default;
    }
}

.wb-menu-check {
    flex: none;
    width: 16px;
    text-align: center;
    color: var(--wb-accent);
}

.wb-menu-label {
    flex: 1 1 auto;
    white-space: nowrap;
}

.wb-menu-shortcut {
    flex: none;
    padding-left: 16px;
    color: var(--wb-text-muted);
    font-size: 11px;
    white-space: nowrap;
}

.wb-menu-separator {
    height: 1px;
    margin: 4px 8px;
    background: var(--wb-border);
}

.wb-menu-header {
    padding: 4px 8px 2px 24px;
    color: var(--wb-text-muted);
    font-size: 11px;
    letter-spacing: 0.2px;
    white-space: nowrap;
}

.wb-titlebar-spacer {
    flex: 1 1 auto;
}
</style>
