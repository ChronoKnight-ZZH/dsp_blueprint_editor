<template>
    <div class="blueprint-page" aria-label="蓝图信息栏">
        <div class="blueprint-scroll">
            <fieldset class="bp-fields">
                <div class="bp-identity">
                    <div class="bp-identity-fields">
                        <div class="bp-identity-row">
                            <div>
                                <label for="shortDesc">{{
                                    t("缩略图文字")
                                }}</label>
                                <IconTagInput
                                    input-id="shortDesc"
                                    :model-value="shortDesc"
                                    :disabled="!props.data"
                                    :maxlength="60"
                                    :invalid="!!errors.shortDesc"
                                    @update:model-value="
                                        (v) => onText('shortDesc', v)
                                    "
                                />
                                <div
                                    v-if="errors.shortDesc"
                                    class="bp-error"
                                    role="alert"
                                >
                                    {{ errors.shortDesc }}
                                </div>
                            </div>
                            <div class="bp-layout-control">
                                <label for="iconLayout">{{
                                    t("图标布局")
                                }}</label>
                                <select
                                    id="iconLayout"
                                    :disabled="!props.data"
                                    :value="layout"
                                    @change="onLayoutChange"
                                >
                                    <option
                                        v-for="[id, s] of allIconLayouts"
                                        :key="id"
                                        :value="id"
                                    >
                                        {{ s }}
                                    </option>
                                    <option
                                        v-if="!allIconLayouts.has(layout)"
                                        :value="layout"
                                    >
                                        {{ t("原布局 {n}", { n: layout }) }}
                                    </option>
                                </select>
                            </div>
                        </div>
                        <div class="bp-identity-row">
                            <div>
                                <label for="author">{{ t("作者") }}</label>
                                <IconTagInput
                                    input-id="author"
                                    :model-value="author"
                                    :disabled="!props.data"
                                    :maxlength="60"
                                    :invalid="!!errors.author"
                                    @update:model-value="
                                        (v) => onText('author', v)
                                    "
                                />
                                <div
                                    v-if="errors.author"
                                    class="bp-error"
                                    role="alert"
                                >
                                    {{ errors.author }}
                                </div>
                            </div>
                            <div>
                                <label for="bpVersion">{{
                                    t("版本")
                                }}</label>
                                <IconTagInput
                                    input-id="bpVersion"
                                    :model-value="version"
                                    :disabled="!props.data"
                                    :maxlength="20"
                                    :invalid="!!errors.blueprintVersion"
                                    @update:model-value="
                                        (v) => onText('blueprintVersion', v)
                                    "
                                />
                                <div
                                    v-if="errors.blueprintVersion"
                                    class="bp-error"
                                    role="alert"
                                >
                                    {{ errors.blueprintVersion }}
                                </div>
                            </div>
                        </div>
                    </div>
                    <!-- 缩略图卡片：底图是游戏里的蓝图网格，图标叠在中间，文字压在底部 -->
                    <div class="bp-thumbnail-column">
                        <div class="bp-thumbnail">
                            <img
                                class="bp-thumbnail-bg"
                                src="@/assets/icons/ui/ui-blueprint-file-220px.png"
                                alt=""
                                draggable="false"
                            />
                            <BlueprintIcon
                                bare
                                class="bp-thumbnail-icon"
                                :layout-id="layout"
                                :icons="icons"
                                editable
                                @edit="editHeaderIcon"
                                @clear="clearHeaderIcon"
                            />
                            <span
                                class="bp-thumbnail-caption"
                                :title="shortDesc"
                            >
                                <IconTagText :value="shortDesc" />
                            </span>
                        </div>
                        <button
                            type="button"
                            class="bp-add-property"
                            :title="
                                propertyLimitReached
                                    ? t('最多 {n} 项属性', { n: 20 })
                                    : t('新建属性')
                            "
                            :disabled="!props.data || propertyLimitReached"
                            @click="addProperty"
                        >
                            {{ t("新建属性") }}
                        </button>
                    </div>
                </div>

                <template v-if="props.data">
                    <div
                        v-for="(p, i) in properties"
                        :key="p.id"
                        class="bp-property"
                    >
                        <div class="bp-property-name">
                            <IconTagInput
                                :input-id="`prop-name-${p.id}`"
                                :model-value="p.name"
                                :maxlength="40"
                                :invalid="!!errors[`pn${i}`]"
                                @update:model-value="
                                    (v) => updateProperty(p, 'name', v)
                                "
                                :ref="setNameRef(p.id)"
                            />
                            <button
                                type="button"
                                class="bp-remove-property"
                                :title="t('删除属性')"
                                :aria-label="t('删除属性')"
                                @click="removeProperty(p.id)"
                            >
                                ×
                            </button>
                        </div>
                        <IconTagInput
                            :input-id="`prop-value-${p.id}`"
                            :model-value="p.value"
                            :maxlength="60"
                            :invalid="!!errors[`pv${i}`]"
                            @update:model-value="
                                (v) => updateProperty(p, 'value', v)
                            "
                        />
                        <div
                            v-if="errors[`pn${i}`] || errors[`pv${i}`]"
                            class="bp-error"
                            role="alert"
                        >
                            {{ errors[`pn${i}`] || errors[`pv${i}`] }}
                        </div>
                    </div>
                    <div v-if="errors.properties" class="bp-error" role="alert">
                        {{ errors.properties }}
                    </div>
                </template>

                <label for="desc">{{ t("蓝图介绍") }}</label>
                <IconTagInput
                    input-id="desc"
                    :model-value="desc"
                    :disabled="!props.data"
                    multiline
                    :maxlength="2000"
                    :invalid="!!errors.desc"
                    @update:model-value="(v) => onText('desc', v)"
                />
                <div v-if="errors.desc" class="bp-error" role="alert">
                    {{ errors.desc }}
                </div>
            </fieldset>

            <section v-if="props.data" class="bp-inventory" aria-label="包含设施">
                <BuildingOverview
                    variant="sidebar"
                    @remove-by-item="emit('remove-buildings-by-item', $event)"
                />
            </section>

            <section class="bp-code">
                <header>
                    <span>{{ t("代码分享") }}</span>
                    <strong>{{
                        t("{count} 字节", { count: props.codeBytes })
                    }}</strong>
                    <div class="bp-code-head-actions">
                        <button
                            type="button"
                            @click="emit('mode-button')"
                            :disabled="props.working"
                        >
                            {{ props.appMode === "edit" ? t("保存") : t("编辑") }}
                        </button>
                        <button
                            type="button"
                            @click="emit('paste')"
                            :disabled="props.working"
                        >
                            {{ t("粘贴") }}
                        </button>
                        <button
                            type="button"
                            @click="emit('copy')"
                            :disabled="props.working || !props.hasCode"
                        >
                            {{ t("复制") }}
                        </button>
                    </div>
                </header>
                <textarea
                    class="bp-code-input"
                    rows="3"
                    id="bp-str"
                    :value="props.codeText"
                    :placeholder="
                        props.dragOver ? t('拖拽文件到此处打开') : ''
                    "
                    :class="{ 'drag-over': props.dragOver }"
                    @input="
                        emit(
                            'update:codeText',
                            ($event.target as HTMLTextAreaElement).value
                        )
                    "
                    @copy="emit('code-copy', $event)"
                    @cut="emit('code-cut', $event)"
                    @paste="emit('code-paste', $event)"
                    @focus="emit('code-focus')"
                    @change="emit('code-change', $event)"
                    @dragover.prevent="emit('code-dragover', $event)"
                    @dragleave.prevent="emit('code-dragleave', $event)"
                    @drop.prevent="emit('code-drop', $event)"
                >
                </textarea>
                <div class="bp-code-actions">
                    <!-- 未载入时左键给导入入口；载入后改成「清空 + 导出文件」 -->
                    <button
                        v-if="!props.hasCode"
                        type="button"
                        class="bp-file-btn"
                        :disabled="props.working"
                    >
                        {{ t("导入文件") }}
                        <input
                            @change="emit('file-change', $event)"
                            :disabled="props.working"
                            type="file"
                            accept=".txt,text/plain"
                            id="blueprint-file"
                        />
                    </button>
                    <button
                        v-if="props.hasCode"
                        type="button"
                        @click="emit('clear')"
                        :disabled="props.working"
                    >
                        {{ t("清空") }}
                    </button>
                    <button
                        v-if="props.hasCode"
                        type="button"
                        @click="emit('export')"
                        :disabled="props.working || !props.data"
                    >
                        {{ t("导出文件") }}
                    </button>
                </div>
                <div v-if="props.parseError" class="bp-error" role="alert">
                    {{ props.parseError }}
                </div>
            </section>

            <dl class="bp-creation">
                <div>
                    <dt>{{ t("创建版本号") }}</dt>
                    <dd>{{ props.data?.header.gameVersion }}</dd>
                </div>
                <div>
                    <dt>{{ t("创建时间") }}</dt>
                    <dd>
                        {{
                            props.data?.header.time.toLocaleString([], {
                                timeZone: "UTC",
                            })
                        }}
                    </dd>
                </div>
            </dl>

            <!-- 旧布局在信息页底部追加选中建筑详情；新工作台没有这段内容 -->
            <slot name="extra"></slot>
        </div>

        <TagPicker
            v-if="slotPicker"
            mode="thumb"
            :anchor="slotPicker.anchor"
            @select="onSlotPick"
            @close="slotPicker = null"
        />
    </div>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BlueprintData } from "@/blueprint/parser";
import { buildProperties, parseProperties } from "@/blueprint/iconTagText";
import { TagIconEntry } from "@/data/iconTags";
import BlueprintIcon from "./BlueprintIcon.vue";
import BuildingOverview from "./BuildingOverview.vue";
import IconTagInput from "./IconTagInput.vue";
import IconTagText from "./IconTagText.vue";
import TagPicker from "./TagPicker.vue";

/**
 * 「蓝图信息」页共享组件。
 *
 * `App.vue` 与 `src/legacy/AppLegacy.vue` 共用，面板样式来自游戏窗口样式文件
 * `data/resources/main_window/ui-window-containers.css`（`.blueprint-page` / `.bp-*`）。
 *
 * 元数据直接写回 `props.data.header`（浅引用）：每次修改 emit `change`，
 * 由壳负责 `triggerRef(data)`、标记代码过期并重算分享代码长度。
 */
const props = defineProps<{
    data: BlueprintData | null;
    codeText: string;
    codeBytes: string;
    hasCode: boolean;
    working: boolean;
    dragOver: boolean;
    parseError: string;
    appMode: string;
    saveUrl: string;
}>();

const emit = defineEmits<{
    (event: "change"): void;
    (event: "copy"): void;
    (event: "mode-button"): void;
    (event: "paste"): void;
    (event: "clear"): void;
    (event: "export"): void;
    (event: "prepare-save"): void;
    (event: "file-change", e: Event): void;
    (event: "update:codeText", value: string): void;
    (event: "code-focus"): void;
    (event: "code-change", e: Event): void;
    (event: "code-copy", e: ClipboardEvent): void;
    (event: "code-cut", e: ClipboardEvent): void;
    (event: "code-paste", e: ClipboardEvent): void;
    (event: "code-dragover", e: DragEvent): void;
    (event: "code-dragleave", e: DragEvent): void;
    (event: "code-drop", e: DragEvent): void;
    (event: "remove-buildings-by-item", itemId: number): void;
}>();

const { t } = useI18n();

const allIconLayouts = new Map<number, string>([
    [1, "无"],
    [10, "1-1"],
    [11, "1-2"],
    [20, "2-1"],
    [21, "2-2"],
    [22, "2-3"],
    [23, "2-4"],
    [24, "2-5"],
    [30, "3-1"],
    [31, "3-2"],
    [32, "3-3"],
    [33, "3-4"],
    [40, "4-1"],
    [41, "4-2"],
    [50, "5-1"],
    [51, "5-2"],
]);

const shortDesc = ref("");
const author = ref("");
const version = ref("");
const desc = ref("");
const layout = ref(0);
const icons = ref<number[]>([]);

interface PropertyDraft {
    id: number;
    name: string;
    value: string;
}

let nextPropertyId = 1;
const properties = ref<PropertyDraft[]>([]);

watch(
    () => props.data,
    (bp) => {
        shortDesc.value = bp?.header.shortDesc ?? "";
        author.value = bp?.header.author ?? "";
        version.value = bp?.header.blueprintVersion ?? "";
        desc.value = bp?.header.desc ?? "";
        layout.value = bp?.header.layout ?? 0;
        icons.value = [...(bp?.header.icons ?? [])];
        properties.value = parseProperties(bp?.header.properties ?? "").map(
            (p) => ({ id: nextPropertyId++, ...p })
        );
    },
    { immediate: true }
);

type TextField = "shortDesc" | "author" | "blueprintVersion" | "desc";

function commitText(key: TextField, value: string) {
    const bp = props.data;
    if (!bp || bp.header[key] === value) return;
    bp.header[key] = value;
    emit("change");
}

function onText(key: TextField, value: string) {
    if (key === "shortDesc") shortDesc.value = value;
    else if (key === "author") author.value = value;
    else if (key === "blueprintVersion") version.value = value;
    else desc.value = value;
    commitText(key, value);
}

function onLayoutChange(e: Event) {
    const value = Number((e.target as HTMLSelectElement).value);
    layout.value = value;
    const bp = props.data;
    if (!bp || bp.header.layout === value) return;
    bp.header.layout = value;
    emit("change");
}

const slotPicker = ref<{ index: number; anchor?: Element } | null>(null);

function editHeaderIcon(index: number, anchor?: Element) {
    if (!props.data) return;
    slotPicker.value = { index, anchor };
}

function setSlotIcon(index: number, iconId: number) {
    const bp = props.data;
    if (!bp) return;
    const next = [...icons.value];
    next[index] = iconId;
    icons.value = next;
    bp.header.icons = [...next];
    emit("change");
}

function clearHeaderIcon(index: number) {
    setSlotIcon(index, 0);
}

function onSlotPick(entry: TagIconEntry) {
    if (slotPicker.value) setSlotIcon(slotPicker.value.index, entry.iconId);
}

function rebuildProperties() {
    const raw = buildProperties(
        properties.value.map(({ name, value }) => ({ name, value }))
    );
    const bp = props.data;
    if (!bp || bp.header.properties === raw) return;
    bp.header.properties = raw;
    emit("change");
}

function updateProperty(
    p: PropertyDraft,
    field: "name" | "value",
    value: string
) {
    p[field] = value;
    rebuildProperties();
}

const propertyLimitReached = computed(() => properties.value.length >= 20);

type Focusable = { focus: () => void };
const nameInputs = new Map<number, Focusable>();

function setNameRef(id: number) {
    return (el: unknown) => {
        if (el) nameInputs.set(id, el as Focusable);
        else nameInputs.delete(id);
    };
}

function addProperty() {
    if (!props.data || propertyLimitReached.value) return;
    const draft: PropertyDraft = {
        id: nextPropertyId++,
        name: "",
        value: "",
    };
    properties.value.push(draft);
    rebuildProperties();
    nextTick(() => nameInputs.get(draft.id)?.focus());
}

function removeProperty(id: number) {
    properties.value = properties.value.filter((p) => p.id !== id);
    rebuildProperties();
}

const errors = computed<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    const check = (
        key: string,
        text: string,
        max: number,
        allowNewline = false
    ) => {
        if (text.length > max)
            out[key] = t("最多 {n} 个字符（图标代码和表情也计入长度）", {
                n: max,
            });
        else if (!allowNewline && /[\t\r\n\u2028\u2029]/u.test(text))
            out[key] = t("此处不能包含换行或制表符");
        else if (
            /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(
                text
            )
        )
            out[key] = t("文字包含不完整的 Unicode 字符");
    };
    check("shortDesc", shortDesc.value, 60);
    check("author", author.value, 60);
    check("blueprintVersion", version.value, 20);
    check("desc", desc.value, 2000, true);
    if (properties.value.length > 20)
        out.properties = t("最多 {n} 项属性", { n: 20 });
    properties.value.forEach((p, i) => {
        check(`pn${i}`, p.name, 40);
        check(`pv${i}`, p.value, 60);
    });
    return out;
});
</script>

<style lang="scss">
/* ---------- 蓝图信息栏：游戏内 UIBlueprintInspector 样式 ----------
 * 结构、字体、尺寸与颜色对齐 data/resources/main_window/ui-window-containers.css
 * （.blueprint-page / .blueprint-scroll / .bp-*）以及 UI窗口容器展示.html 的蓝图信息栏。
 */

.blueprint-page {
    box-sizing: border-box;
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    /* 嵌在工作台右侧栏里，背景透明以沿用侧栏统一底色 */
    background: transparent;
    color: white;
    font: 13px/22px "DSP Light", "DSP Chinese Medium", sans-serif;
}

.blueprint-page *,
.blueprint-page *::before,
.blueprint-page *::after {
    box-sizing: border-box;
}

.blueprint-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 10px 12px 12px;
    background: transparent;
    scrollbar-width: thin;
    scrollbar-color: #456577 #161c20;
}

/* 外壳 .sidebar 有通用按钮/输入框样式，这里提高一级优先级以保持游戏样式 */
.blueprint-page.blueprint-page button,
.blueprint-page.blueprint-page input,
.blueprint-page.blueprint-page textarea,
.blueprint-page.blueprint-page select {
    margin: 0;
    color: inherit;
    font: inherit;
    border-radius: 0;
}

.blueprint-page.blueprint-page button {
    border: 0;
    background: #3694cd;
    color: white;
    padding: 0 9px;
    font: 13px/22px "DSP Saira", "DSP Chinese", sans-serif;
    cursor: pointer;
    user-select: none;
}

.blueprint-page.blueprint-page button:hover:not(:disabled) {
    background-color: #52afe6;
}

.blueprint-page.blueprint-page button:disabled {
    opacity: 0.4;
    background-color: #3694cd;
    cursor: default;
}

.blueprint-page :focus-visible {
    outline: 2px solid #8ee1ff;
    outline-offset: 1px;
}

.bp-fields {
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
}

.bp-fields label {
    display: block;
    margin: 0;
    min-height: 22px;
}

.bp-identity {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    margin-bottom: 4px;
}

.bp-identity-fields {
    flex: 1;
    min-width: 0;
}

.bp-identity-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 80px;
    gap: 8px;
}

.bp-identity-row + .bp-identity-row {
    margin-top: 4px;
}

.bp-identity-row > div {
    min-width: 0;
}

.bp-identity-row > div:last-child > label {
    text-align: right;
}

.bp-text-editor {
    position: relative;
    background: #293f4b;
}

/* 所有文本框选中/激活时都显示蓝色外框线。 */
.bp-text-editor:focus-within,
.bp-text-editor.is-active,
.bp-text-editor.is-picking {
    outline: 1px solid #8ee1ff;
    outline-offset: 0;
}

.bp-text-editor > .bp-icon-input:focus-visible {
    outline: none;
}

.bp-icon-input {
    min-width: 0;
    height: 24px;
    padding: 1px 26px 1px 6px;
    color: #ffffff96;
    font-size: 14px;
    line-height: 22px;
    white-space: pre;
    overflow-x: auto;
    scrollbar-width: none;
    cursor: text;
    user-select: text;
}

.bp-icon-input.is-empty::before {
    content: attr(data-placeholder);
    color: #ffffff70;
    pointer-events: none;
}

/* SAIRAL line metrics: (1135 + 439) / 1000 × 14 × native 0.72 spacing. */
.multiline .bp-icon-input {
    height: auto;
    min-height: 40px;
    padding: 4px 6px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 16px;
}

.bp-icon-input[aria-readonly="true"] {
    opacity: 0.5;
}

.bp-text-editor [aria-invalid="true"] {
    outline: 1px solid #ff857c;
}

.blueprint-page.blueprint-page .bp-insert-icon {
    position: absolute;
    top: 2px;
    right: 4px;
    height: 20px;
    width: 20px;
    padding: 0;
    background: transparent;
    opacity: 0;
    cursor: pointer;
    transition: background-color 120ms;
}

.blueprint-page.blueprint-page .bp-property-name .bp-insert-icon {
    top: 1px;
    right: 2px;
}

.blueprint-page.blueprint-page .multiline .bp-insert-icon {
    top: -20px;
    right: 0;
}

/* 无数据时按钮禁用且没有图标，通用 button:disabled 的背景色会露出成一个蓝块。 */
.blueprint-page.blueprint-page .bp-insert-icon:disabled {
    background-color: transparent;
    opacity: 0;
}

.bp-insert-icon img {
    width: 100%;
    height: 100%;
    opacity: 0.6;
}

.bp-text-editor:hover .bp-insert-icon,
.bp-text-editor:focus-within .bp-insert-icon,
.bp-text-editor.is-active .bp-insert-icon,
.bp-text-editor.is-picking .bp-insert-icon {
    opacity: 1;
}

.blueprint-page.blueprint-page .bp-insert-icon:hover:not(:disabled),
.blueprint-page.blueprint-page .bp-insert-icon:focus-visible,
.blueprint-page.blueprint-page .bp-insert-icon[aria-expanded="true"] {
    background-color: #52afe6;
    opacity: 1;
}

.bp-insert-icon:hover img,
.bp-insert-icon:focus-visible img,
.bp-insert-icon[aria-expanded="true"] img {
    opacity: 1;
    filter: brightness(1.15);
}

.bp-inline-icon {
    display: inline;
    white-space: nowrap;
}

.bp-inline-icon[contenteditable="false"] {
    user-select: all;
}

.bp-inline-icon .game-item-icon {
    display: inline-block;
    width: 1.4em;
    height: 1.4em;
    vertical-align: -0.3em;
    object-fit: contain;
}

.bp-error {
    display: block;
    color: #ff9a91;
    font-size: 12px;
    line-height: 1.5;
    margin: 3px 0;
}

.bp-thumbnail-column {
    flex: 0 0 100px;
    padding-top: 2px;
}

.bp-thumbnail {
    position: relative;
    width: 100px;
    height: 110px;
}

.bp-thumbnail > img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
}

.bp-thumbnail-icon {
    position: absolute;
    left: 9px;
    top: 6px;
    width: 80px;
    height: 80px;
    display: block;
}

.blueprint-page.blueprint-page .bp-add-property {
    display: block;
    width: 96px;
    height: 24px;
    margin: 10px 2px 0;
    padding: 0 9px;
    font-size: 14px;
}

.bp-thumbnail-caption {
    position: absolute;
    bottom: 4px;
    left: 5px;
    right: 5px;
    max-height: 35px;
    overflow: hidden;
    white-space: break-spaces;
    overflow-wrap: anywhere;
    text-align: center;
    font: 12px/14px "DSP Regular", "DSP Chinese", sans-serif;
    text-shadow: 0 1px 3px black;
    pointer-events: none;
}

.blueprint-page.blueprint-page .bp-layout-control select {
    width: 100%;
    background: #293f4b;
    color: white;
    border: 0;
    height: 24px;
    padding: 0 6px;
    font: 14px/22px "DSP Regular", "DSP Chinese", sans-serif;
}

.bp-property {
    margin-bottom: 2px;
}

.bp-property-name {
    position: relative;
    width: calc(100% - 112px);
    padding-right: 22px;
    margin-bottom: 2px;
}

.bp-property-name .bp-text-editor {
    background: transparent;
}

.bp-property-name .bp-icon-input {
    height: 22px;
    color: white;
    padding-top: 0;
    padding-bottom: 0;
    padding-left: 0;
    font-size: 13px;
}

.blueprint-page.blueprint-page .bp-remove-property {
    position: absolute;
    right: 0;
    top: 1px;
    height: 20px;
    width: 20px;
    padding: 0;
    color: #b9c5cb;
    background: transparent;
    opacity: 0;
    line-height: 20px;
}

.bp-property:hover .bp-remove-property,
.bp-property:focus-within .bp-remove-property,
.bp-property:has(.bp-text-editor.is-picking) .bp-remove-property {
    opacity: 1;
}

.blueprint-page.blueprint-page .bp-remove-property:hover:not(:disabled) {
    color: #ff9a91;
    background: #682e30;
}

.blueprint-page.blueprint-page .bp-inventory,
.blueprint-page.blueprint-page .bp-code {
    padding-top: 12px;
    margin: 12px 0 0;
    border-top: 1px solid #ffffff16;
}

.bp-inventory header,
.bp-code header {
    display: flex;
    gap: 16px;
    align-items: center;
    min-height: 22px;
}

.bp-inventory strong,
.bp-code strong {
    font: 13px/22px "DSP Regular", "DSP Chinese", sans-serif;
    font-weight: normal;
}

.bp-inventory ul {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    padding: 0;
    margin: 0;
    list-style: none;
}

.bp-inventory li {
    position: relative;
    height: 46px;
    padding: 1px 2px 6px;
}

.bp-inventory li > span:last-child {
    position: absolute;
    right: 0;
    bottom: 0;
    color: #64d9fa;
    text-shadow: 0 1px 3px #002833;
    font: 12px/16px "DSP Regular", sans-serif;
}

.bp-inventory li .icon {
    display: block;
    position: relative;
    width: 100%;
    height: 100%;
    padding-bottom: 0;
}

.bp-inventory li .icon img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}

.bp-code-head-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-left: auto;
}

.blueprint-page.blueprint-page .bp-code header button {
    height: 20px;
    padding: 0 5px;
    line-height: 20px;
}

.blueprint-page.blueprint-page .bp-code-head-actions button {
    margin-left: 0;
}

.blueprint-page.blueprint-page .bp-code-input {
    display: block;
    width: 100%;
    height: 45px;
    margin: 6px 0 0;
    padding: 0;
    color: #ffffff47;
    border: 0;
    background: transparent;
    font: 12px/15px "DSP Regular", monospace;
    letter-spacing: -0.15px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-all;
    overflow-y: auto;
    resize: none;
    user-select: text;
    scrollbar-width: none;
}

.blueprint-page.blueprint-page .bp-code-input::-webkit-scrollbar {
    display: none;
}

.blueprint-page.blueprint-page .bp-code-input:focus {
    background: transparent;
    color: #ffffff47;
}

.blueprint-page.blueprint-page .bp-code-input.drag-over {
    background: #24384d;
    color: #ffffffb0;
}

.blueprint-page.blueprint-page .bp-code-input::placeholder {
    color: #ffffff73;
}

.bp-code-actions {
    display: flex;
    gap: 4px;
    margin-top: 6px;
}

.blueprint-page.blueprint-page .bp-code-actions > button {
    flex: 1 1 0;
    min-width: 0;
    height: 24px;
    padding: 0 9px;
    line-height: 24px;
}

.bp-file-btn {
    position: relative;
    overflow: hidden;
}

.bp-file-btn input[type="file"] {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
}

.bp-creation {
    margin: 8px 0 0;
    display: flex;
    justify-content: space-between;
    gap: 7px;
    flex-wrap: wrap;
}

.bp-creation > div {
    display: flex;
    gap: 5px;
}

.bp-creation dd {
    margin: 0;
    font-family: "DSP Regular", "DSP Chinese", sans-serif;
}

/* 让信息栏在右侧栏内铺满：滚动交给 .blueprint-scroll，外壳不再叠加内边距 */
.sidebar .sidebar-scroll.is-blueprint-page {
    padding: 0;
    overflow: hidden;
    display: flex;
}

.sidebar .sidebar-scroll.is-blueprint-page > .blueprint-page,
.sidebar.is-blueprint-page > .blueprint-page {
    flex: 1 1 auto;
    min-height: 0;
    height: auto;
}

.sidebar.is-blueprint-page {
    padding: 0;
    overflow: hidden;
}

.sidebar.is-blueprint-page > .tab-bar {
    margin: 0;
}
</style>

<i18n>
{
    "zh": {
        "原布局 {n}": "原布局 {n}",
        "最多 {n} 个字符（图标代码和表情也计入长度）": "最多 {n} 个字符（图标代码和表情也计入长度）",
        "此处不能包含换行或制表符": "此处不能包含换行或制表符",
        "文字包含不完整的 Unicode 字符": "文字包含不完整的 Unicode 字符",
        "最多 {n} 项属性": "最多 {n} 项属性",
        "{count} 字节": "{count} 字节",
        "版本": "版本",
        "新建属性": "新建属性",
        "新属性": "新属性",
        "删除属性": "删除属性",
        "属性内容": "属性内容",
        "代码分享": "代码分享",
        "复制": "复制",
        "拖拽文件到此处打开": "拖拽文件到此处打开",
        "保存": "保存",
        "编辑": "编辑",
        "粘贴": "粘贴",
        "导入文件": "导入文件",
        "清空": "清空",
        "导出文件": "导出文件",
        "保存文件": "保存文件"
    },
    "en": {
        "原布局 {n}": "Original layout {n}",
        "最多 {n} 个字符（图标代码和表情也计入长度）": "At most {n} characters (icon codes and emoji count too)",
        "此处不能包含换行或制表符": "Line breaks and tabs are not allowed here",
        "文字包含不完整的 Unicode 字符": "Text contains an incomplete Unicode character",
        "最多 {n} 项属性": "At most {n} properties",
        "{count} 字节": "{count} bytes",
        "版本": "Version",
        "新建属性": "New Property",
        "新属性": "New Property",
        "删除属性": "Delete Property",
        "属性内容": "Property Value",
        "代码分享": "Share Code",
        "复制": "Copy",
        "拖拽文件到此处打开": "Drop file here to open",
        "保存": "Save",
        "编辑": "Edit",
        "粘贴": "Paste",
        "导入文件": "Import File",
        "清空": "Clear",
        "导出文件": "Export File",
        "保存文件": "Save File"
    }
}
</i18n>
