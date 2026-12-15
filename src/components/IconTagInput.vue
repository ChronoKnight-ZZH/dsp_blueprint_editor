<template>
    <div
        class="tag-input"
        :class="{
            multiline: props.multiline,
            disabled: props.disabled,
            invalid: props.invalid,
            'is-empty': empty,
            'picker-open': pickerOpen,
        }"
    >
        <div
            :id="props.inputId"
            ref="editorRef"
            class="tag-input-editor"
            :class="{ 'is-empty': empty }"
            :contenteditable="!props.disabled"
            :data-placeholder="props.placeholder"
            role="textbox"
            :aria-multiline="props.multiline"
            :aria-invalid="props.invalid || undefined"
            spellcheck="false"
            @input="onInput"
            @keydown="onKeydown"
            @paste.prevent="onPaste"
            @copy="onCopy"
            @cut="onCut"
            @focus="onFocus"
            @blur="onBlur"
            @compositionstart="composing = true"
            @compositionend="onCompositionEnd"
        ></div>
        <button
            ref="btnRef"
            type="button"
            class="tag-input-btn"
            tabindex="-1"
            :disabled="props.disabled"
            :title="t('插入图标')"
            @mousedown.prevent="rememberSelection"
            @click="openPicker"
        >
            <img
                src="@/assets/icons/ui/ui-insert-icon-40.png"
                alt=""
                draggable="false"
            />
        </button>
        <TagPicker
            v-if="pickerOpen"
            mode="text"
            :anchor="btnRef"
            :active-key="selectedKey"
            @select="insertEntry"
            @close="onPickerClose"
        />
    </div>
</template>

<script lang="ts" setup>
import { nextTick, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { iconUrl } from "@/data/icons";
import { TagIconEntry, findTagIcon } from "@/data/iconTags";
import { parseIconTagText } from "@/blueprint/iconTagText";
import TagPicker from "./TagPicker.vue";

/**
 * 支持 `\tag;` 内联图标的文本输入。
 *
 * 编辑区是 `contenteditable`，图标是 `contenteditable=false` 的原子节点：
 * - 输入/粘贴合法 token 时自动转成图标，序列化时再写回原始 token；
 * - 复制/剪切写回 token 文本，保证导出蓝图与输入内容一致；
 * - 单行 Enter 提交，多行 Enter 换行、Ctrl+Enter 提交，Escape 恢复；
 * - 右侧插入按钮打开 TagPicker，插入后保留光标。
 *
 * 不用 `execCommand`，插入/删除全部走 Range API。
 */
const props = defineProps<{
    modelValue: string;
    inputId?: string;
    disabled?: boolean;
    multiline?: boolean;
    placeholder?: string;
    maxlength?: number;
    invalid?: boolean;
}>();

const emit = defineEmits<{
    (event: "update:modelValue", value: string): void;
}>();

const { t } = useI18n();

const editorRef = ref<HTMLElement | null>(null);
const btnRef = ref<HTMLElement | null>(null);
const pickerOpen = ref(false);
const selectedKey = ref<string | undefined>();
const empty = ref(true);
const composing = ref(false);
let savedRange: Range | null = null;
let valueOnFocus = "";
let focused = false;

function createIconNode(entry: TagIconEntry, includeName: boolean) {
    const span = document.createElement("span");
    span.className = "tag-inline-icon";
    span.contentEditable = "false";
    span.dataset.iconTag = `\\${entry.key}${includeName ? "-" : ""};`;
    span.title = entry.name;
    span.setAttribute("role", "img");
    span.setAttribute("aria-label", entry.name);
    const img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    iconUrl(entry.iconId)
        .then((url) => (img.src = url))
        .catch(() => undefined);
    span.append(img);
    if (includeName) span.append(document.createTextNode(entry.name));
    return span;
}

function appendText(el: HTMLElement, raw: string) {
    let text = raw.replace(/\r\n?/g, "\n");
    if (!props.multiline) text = text.replace(/[\r\n]+/g, " ");
    const lines = text.split("\n");
    lines.forEach((line, i) => {
        if (i > 0) el.append(document.createElement("br"));
        if (line) el.append(document.createTextNode(line));
    });
}

function render(value: string) {
    const editor = editorRef.value;
    if (!editor) return;
    editor.textContent = "";
    for (const seg of parseIconTagText(value)) {
        if (seg.type === "text") appendText(editor, seg.text);
        else if (seg.entry)
            editor.append(createIconNode(seg.entry, seg.includeName));
        else editor.append(document.createTextNode(seg.raw));
    }
    empty.value = value.length === 0;
}

function serializeNode(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return (node as Text).data;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    if (el.dataset.iconTag) return el.dataset.iconTag;
    if (el.tagName === "BR") return props.multiline ? "\n" : "";
    let out = "";
    el.childNodes.forEach((child) => (out += serializeNode(child)));
    if (props.multiline && (el.tagName === "DIV" || el.tagName === "P"))
        return (el.previousSibling ? "\n" : "") + out;
    return out;
}

function serializeEditor(): string {
    const editor = editorRef.value;
    if (!editor) return "";
    let out = "";
    editor.childNodes.forEach((child) => (out += serializeNode(child)));
    return out.replace(/\u200b/g, "");
}

function emitValue() {
    const value = serializeEditor();
    empty.value = value.length === 0;
    emit("update:modelValue", value);
}

function placeCaretAfter(node: Node) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    savedRange = range.cloneRange();
}

function currentRange(): Range | null {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!editorRef.value?.contains(range.commonAncestorContainer)) return null;
    return range;
}

/** 打字/粘贴出 `\tag;` 时立刻换成图标节点 */
function convertTrailingTag() {
    const range = currentRange();
    if (!range || !range.collapsed) return;
    const text = range.startContainer;
    if (text.nodeType !== Node.TEXT_NODE) return;
    const before = (text as Text).data.slice(0, range.startOffset);
    const match = /\\([^\\;\s]+);$/u.exec(before);
    if (!match) return;
    const hit = findTagIcon(match[1]);
    if (!hit) return;
    const start = range.startOffset - match[0].length;
    const del = document.createRange();
    del.setStart(text, start);
    del.setEnd(text, range.startOffset);
    del.deleteContents();
    const icon = createIconNode(hit.entry, hit.includeName);
    del.insertNode(icon);
    placeCaretAfter(icon);
}

function onInput() {
    if (composing.value) return;
    convertTrailingTag();
    emitValue();
}

function onCompositionEnd() {
    composing.value = false;
    onInput();
}

function onFocus() {
    focused = true;
    valueOnFocus = props.modelValue;
}

function onBlur() {
    focused = false;
    // 组件卸载/热更新时 DOM 可能已经清空，别把空值写回蓝图
    if (!editorRef.value?.isConnected) return;
    const value = serializeEditor();
    empty.value = value.length === 0;
    if (value !== props.modelValue) emit("update:modelValue", value);
}

function rememberSelection() {
    const range = currentRange();
    savedRange = range ? range.cloneRange() : null;
    selectedKey.value = trailingKey();
}

function openPicker() {
    if (props.disabled) return;
    if (pickerOpen.value) {
        pickerOpen.value = false;
        return;
    }
    rememberSelection();
    selectedKey.value = trailingKey();
    pickerOpen.value = true;
}

function onPickerClose(reason?: "outside") {
    pickerOpen.value = false;
    if (reason !== "outside") nextTick(() => editorRef.value?.focus());
}

function trailingKey(): string | undefined {
    const range = currentRange() ?? savedRange;
    if (!range) return undefined;
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return undefined;
    const before = (node as Text).data.slice(0, range.startOffset);
    const m = /\\([^\\;\s]+);$/u.exec(before);
    if (!m) return undefined;
    const hit = findTagIcon(m[1]);
    return hit?.entry.key;
}

function insertEntry(entry: TagIconEntry) {
    const editor = editorRef.value;
    if (!editor) return;
    editor.focus();
    const sel = window.getSelection();
    if (!sel) return;
    let range = savedRange;
    if (
        !range ||
        !editor.contains(range.commonAncestorContainer)
    ) {
        range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
    range.deleteContents();
    const icon = createIconNode(entry, false);
    range.insertNode(icon);
    placeCaretAfter(icon);
    emitValue();
    // 选择器插入后重新聚焦会触发 onFocus；这里把“本次编辑起点”更新为插入后的值，
    // 避免随后按 Escape 把刚插入的图标整段回退掉
    valueOnFocus = serializeEditor();
}

function insertFragment(fragment: DocumentFragment) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const nodes = Array.from(fragment.childNodes);
    range.deleteContents();
    range.insertNode(fragment);
    const last = nodes[nodes.length - 1];
    if (last) placeCaretAfter(last);
    emitValue();
}

function onPaste(e: ClipboardEvent) {
    if (props.disabled) return;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const fragment = document.createDocumentFragment();
    for (const seg of parseIconTagText(text)) {
        if (seg.type === "text") {
            const holder = document.createElement("span");
            appendText(holder, seg.text);
            while (holder.firstChild)
                fragment.append(holder.firstChild);
        } else if (seg.entry)
            fragment.append(createIconNode(seg.entry, seg.includeName));
        else fragment.append(document.createTextNode(seg.raw));
    }
    insertFragment(fragment);
}

function serializeRangeContents(range: Range): string {
    let out = "";
    range.cloneContents().childNodes.forEach(
        (child) => (out += serializeNode(child))
    );
    return out;
}

function onCopy(e: ClipboardEvent) {
    const range = currentRange();
    if (!range || range.collapsed) return;
    e.clipboardData?.setData("text/plain", serializeRangeContents(range));
    e.preventDefault();
}

function onCut(e: ClipboardEvent) {
    const range = currentRange();
    if (!range || range.collapsed) return;
    e.clipboardData?.setData("text/plain", serializeRangeContents(range));
    e.preventDefault();
    range.deleteContents();
    emitValue();
}

function isIconNode(node: Node | null): node is HTMLElement {
    return (
        node?.nodeType === Node.ELEMENT_NODE &&
        !!(node as HTMLElement).dataset.iconTag
    );
}

function caretTo(parent: Node, index: number) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.setStart(parent, Math.max(0, Math.min(index, parent.childNodes.length)));
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
}

function removeAdjacentIcon(backward: boolean): boolean {
    const range = currentRange();
    if (!range || !range.collapsed) return false;
    const { startContainer, startOffset } = range;
    if (startContainer.nodeType === Node.TEXT_NODE && startOffset === 0) {
        const prev = startContainer.previousSibling;
        if (backward && isIconNode(prev)) {
            const parent = startContainer.parentNode!;
            const index = Array.prototype.indexOf.call(parent.childNodes, prev);
            parent.removeChild(prev);
            caretTo(parent, index);
            emitValue();
            return true;
        }
    }
    if (startContainer.nodeType === Node.ELEMENT_NODE) {
        const parent = startContainer;
        const node = parent.childNodes[startOffset + (backward ? -1 : 0)];
        if (isIconNode(node)) {
            parent.removeChild(node);
            caretTo(parent, startOffset + (backward ? -1 : 0));
            emitValue();
            return true;
        }
    }
    if (startContainer.nodeType === Node.TEXT_NODE) {
        const text = startContainer as Text;
        if (!backward && startOffset === text.data.length) {
            const next = text.nextSibling;
            if (isIconNode(next)) {
                const parent = text.parentNode!;
                const index = Array.prototype.indexOf.call(parent.childNodes, next);
                parent.removeChild(next);
                caretTo(parent, index);
                emitValue();
                return true;
            }
        }
    }
    return false;
}

function insertLineBreak() {
    const range = currentRange();
    if (!range) return;
    range.deleteContents();
    const br = document.createElement("br");
    range.insertNode(br);
    placeCaretAfter(br);
    emitValue();
}

function onKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
        if (pickerOpen.value) {
            e.preventDefault();
            onPickerClose();
            return;
        }
        if (focused) {
            e.preventDefault();
            e.stopPropagation();
            render(valueOnFocus);
            emit("update:modelValue", valueOnFocus);
            editorRef.value?.blur();
        }
        return;
    }
    if (e.key === "Enter") {
        if (!props.multiline || e.ctrlKey || e.metaKey) {
            e.preventDefault();
            editorRef.value?.blur();
        } else if (!e.isComposing) {
            e.preventDefault();
            insertLineBreak();
        }
        return;
    }
    if (e.key === "Backspace" && removeAdjacentIcon(true)) {
        e.preventDefault();
        return;
    }
    if (e.key === "Delete" && removeAdjacentIcon(false)) {
        e.preventDefault();
    }
}

defineExpose({
    focus: () => editorRef.value?.focus(),
});

onMounted(() => render(props.modelValue));

watch(
    () => props.modelValue,
    (value) => {
        if (focused) return;
        if (value === serializeEditor()) return;
        render(value);
    }
);
</script>

<style lang="scss" scoped>
.tag-input {
    position: relative;
    display: block;
    box-sizing: border-box;
    min-width: 0;
    color: inherit;

    &:focus-within {
        outline: 1px solid var(--wb-accent, #8dbaff);
        outline-offset: -1px;
    }

    &.invalid {
        outline: 1px solid var(--wb-danger, #ff8a8a);
        outline-offset: -1px;
    }

    &.disabled {
        opacity: 0.55;
        pointer-events: none;
    }
}

/* 普通文本字段沿用旧 input/textarea 的通用外观；属性名/值有各自的游戏风样式 */
.tag-input:not(.prop-name):not(.prop-value) {
    width: 100%;
    padding: 3px 4px;
    font-size: 0.9rem;
    background: #ffffff40;
    border: 0;

    &:focus-within {
        background: #4f6671;
    }
}

.tag-input.prop-name,
.tag-input.prop-value {
    width: 100%;
    font-size: 0.9rem;
}

.tag-input-editor {
    display: block;
    box-sizing: border-box;
    min-width: 0;
    min-height: 1.5em;
    padding-right: 22px;
    white-space: pre;
    overflow-x: auto;
    overflow-y: hidden;
    outline: none;
    cursor: text;
    font: inherit;
    line-height: 1.35;
    scrollbar-width: thin;

    .multiline & {
        min-height: 3.2em;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        overflow-x: hidden;
        overflow-y: auto;
    }

    &.is-empty::before {
        content: attr(data-placeholder);
        color: rgba(255, 255, 255, 0.38);
        pointer-events: none;
    }

    :deep(.tag-inline-icon) {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        vertical-align: middle;
        user-select: none;

        img {
            width: 1.4em;
            height: 1.4em;
            object-fit: contain;
            vertical-align: middle;
        }
    }
}

.tag-input-btn {
    position: absolute;
    right: 2px;
    top: 50%;
    transform: translateY(-50%);
    width: 20px;
    height: 20px;
    padding: 2px;
    box-sizing: border-box;
    border: 1px solid transparent;
    border-radius: 2px;
    background: transparent;
    opacity: 0;
    visibility: hidden;
    cursor: pointer;
    transition: opacity 0.12s, background 0.12s, border-color 0.12s;

    img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
    }

    .tag-input:hover &,
    .tag-input:focus-within &,
    .tag-input.picker-open & {
        opacity: 1;
        visibility: visible;
    }

    .tag-input:focus-within & {
        background: #3f8cc4;
        border-color: #8fd0ff;
    }

    &:hover {
        background: #58ace6;
        border-color: #b9e5ff;
    }

    @media (hover: none) {
        opacity: 1;
        visibility: visible;
        background: rgba(100, 160, 220, 0.35);
    }
}
</style>

<i18n>
{
    "zh": {
        "插入图标": "插入图标"
    },
    "en": {
        "插入图标": "Insert Icon"
    }
}
</i18n>
