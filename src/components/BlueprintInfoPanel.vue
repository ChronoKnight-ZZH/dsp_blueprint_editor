<template>
    <div class="info-panel">
        <!-- 顶部：左侧字段区（图标布局 / 缩略图文字）+ 右侧缩略图卡片 + 下方作者 / 版本 / 新建属性 -->
        <section class="info-head">
            <div class="info-fields">
                <div class="info-field-row">
                    <div class="info-field">
                        <label for="iconLayout">{{ t("图标布局") }}</label>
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
                <div class="info-field-row">
                    <div class="info-field">
                        <label for="shortDesc">{{ t("缩略图文字") }}</label>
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
                            class="info-error"
                            role="alert"
                        >
                            {{ errors.shortDesc }}
                        </div>
                    </div>
                </div>
            </div>
            <!-- 缩略图卡片：底图是游戏里的蓝图网格，图标叠在中间，文字压在底部 -->
            <div class="info-thumb-col">
                <div class="info-thumb">
                    <BlueprintIcon
                        bare
                        class="info-thumb-icon"
                        :layout-id="layout"
                        :icons="icons"
                        editable
                        @edit="editHeaderIcon"
                        @clear="clearHeaderIcon"
                    />
                    <div class="info-thumb-caption" :title="shortDesc">
                        <IconTagText :value="shortDesc" />
                    </div>
                </div>
            </div>
            <div class="info-meta-row">
                <div class="info-field">
                    <label for="author">{{ t("作者") }}</label>
                    <IconTagInput
                        input-id="author"
                        :model-value="author"
                        :disabled="!props.data"
                        :maxlength="60"
                        :invalid="!!errors.author"
                        @update:model-value="(v) => onText('author', v)"
                    />
                    <div
                        v-if="errors.author"
                        class="info-error"
                        role="alert"
                    >
                        {{ errors.author }}
                    </div>
                </div>
                <div class="info-field">
                    <label for="bpVersion">{{ t("版本") }}</label>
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
                        class="info-error"
                        role="alert"
                    >
                        {{ errors.blueprintVersion }}
                    </div>
                </div>
                <button
                    type="button"
                    class="prop-add"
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
        </section>

        <section v-if="props.data" class="info-props">
            <div class="properties-list">
                <div
                    v-for="(p, i) in properties"
                    :key="p.id"
                    class="property-item"
                >
                    <div class="property-name-row">
                        <div class="prop-tag">
                            <IconTagInput
                                class="prop-name"
                                :input-id="`prop-name-${p.id}`"
                                :model-value="p.name"
                                :placeholder="t('新属性')"
                                :maxlength="40"
                                :invalid="!!errors[`pn${i}`]"
                                @update:model-value="
                                    (v) => updateProperty(p, 'name', v)
                                "
                                :ref="setNameRef(p.id)"
                            />
                        </div>
                        <button
                            type="button"
                            class="prop-del"
                            :title="t('删除属性')"
                            @click="removeProperty(p.id)"
                        >
                            ×
                        </button>
                    </div>
                    <IconTagInput
                        class="prop-value"
                        :input-id="`prop-value-${p.id}`"
                        :model-value="p.value"
                        :placeholder="t('属性内容')"
                        :maxlength="60"
                        :invalid="!!errors[`pv${i}`]"
                        @update:model-value="
                            (v) => updateProperty(p, 'value', v)
                        "
                    />
                    <div
                        v-if="errors[`pn${i}`] || errors[`pv${i}`]"
                        class="info-error"
                        role="alert"
                    >
                        {{ errors[`pn${i}`] || errors[`pv${i}`] }}
                    </div>
                </div>
            </div>
            <div v-if="errors.properties" class="info-error" role="alert">
                {{ errors.properties }}
            </div>
        </section>

        <section class="info-section">
            <div class="info-section-head">
                <span class="info-section-title">{{ t("蓝图介绍") }}</span>
            </div>
            <IconTagInput
                class="info-desc"
                input-id="desc"
                :model-value="desc"
                :disabled="!props.data"
                multiline
                :maxlength="2000"
                :invalid="!!errors.desc"
                @update:model-value="(v) => onText('desc', v)"
            />
            <div v-if="errors.desc" class="info-error" role="alert">
                {{ errors.desc }}
            </div>
        </section>

        <section v-if="props.data" class="info-section">
            <BuildingOverview
                variant="sidebar"
                @remove-by-item="emit('remove-buildings-by-item', $event)"
            />
        </section>

        <section class="info-section info-code">
            <div class="info-section-head">
                <span class="info-section-title">{{ t("代码分享") }}</span>
                <span class="info-section-meta">{{
                    t("{count} 字节", { count: props.codeBytes })
                }}</span>
                <button
                    type="button"
                    class="info-copy"
                    @click="emit('copy')"
                    :disabled="props.working || !props.hasCode"
                >
                    {{ t("复制") }}
                </button>
            </div>
            <textarea
                class="bp-code"
                rows="3"
                id="bp-str"
                :value="props.codeText"
                :placeholder="props.dragOver ? t('拖拽文件到此处打开') : ''"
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
            <div class="info-code-actions">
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
                    class="info-file-btn"
                    @click="emit('clear')"
                    :disabled="props.working"
                >
                    {{ props.hasCode ? t("清空") : t("选择文件") }}
                    <input
                        v-if="!props.hasCode"
                        @change="emit('file-change', $event)"
                        :disabled="props.working"
                        type="file"
                        accept=".txt,text/plain"
                        id="blueprint-file"
                    />
                </button>
                <a
                    v-if="props.hasCode && props.data"
                    class="button"
                    @click="emit('prepare-save')"
                    :href="props.saveUrl"
                    :download="(props.data?.header.shortDesc ?? '') + '.txt'"
                >
                    {{ t("保存文件") }}
                </a>
            </div>
            <div class="error">{{ props.parseError }}</div>
        </section>

        <section class="info-section info-meta">
            <div class="info-meta-item">
                <span class="info-meta-label">{{ t("创建版本号") }}</span>
                <span class="info-meta-value">{{
                    props.data?.header.gameVersion
                }}</span>
            </div>
            <div class="info-meta-item">
                <span class="info-meta-label">{{ t("创建时间") }}</span>
                <span class="info-meta-value">{{
                    props.data?.header.time.toLocaleString([], {
                        timeZone: "UTC",
                    })
                }}</span>
            </div>
        </section>

        <!-- 旧布局在信息页底部追加选中建筑详情；新工作台没有这段内容 -->
        <slot name="extra"></slot>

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
 * `App.vue` 与 `src/legacy/AppLegacy.vue` 共同使用，只由各自壳里的 CSS
 * 决定外观（工作台深色主题 / 旧版半透明侧栏），这里不写死颜色。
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
/* 校验提示：两套壳共用；颜色走主题变量，旧壳会继承默认值 */
.info-panel .info-error {
    margin-top: 2px;
    font-size: 0.72rem;
    line-height: 1.25;
    color: var(--wb-danger, #ff8a8a);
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
        "清空": "清空",
        "选择文件": "选择文件",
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
        "清空": "Clear",
        "选择文件": "Select File",
        "保存文件": "Save File"
    }
}
</i18n>
