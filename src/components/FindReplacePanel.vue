<template>
    <aside
        v-if="open"
        class="find-replace"
        role="search"
        :aria-label="t('查找 / 替换')"
    >
        <div class="station-frame" aria-hidden="true"></div>
        <div class="fr-surface">
            <div class="fr-find-row">
                <button
                    type="button"
                    class="fr-icon-btn"
                    :title="t('按图标选择建筑或配方')"
                    :aria-label="t('按图标选择建筑或配方')"
                    @click="openIconPicker"
                >
                    <BuildingIcon
                        v-if="queryOption"
                        :icon-id="queryOption.iconId"
                        :alt="queryOption.label"
                    />
                    <svg
                        v-else
                        class="fr-icon-placeholder"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                    >
                        <circle
                            cx="10.5"
                            cy="10.5"
                            r="6"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.8"
                        />
                        <path
                            d="M15.2 15.2 20 20"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.8"
                            stroke-linecap="round"
                        />
                    </svg>
                </button>

                <div class="fr-input-wrap">
                    <input
                        ref="searchInput"
                        v-model="searchText"
                        class="fr-input"
                        type="text"
                        :placeholder="t('按名称搜索建筑或配方')"
                        autocomplete="off"
                        spellcheck="false"
                        @input="onSearchInput"
                        @focus="onSearchFocus"
                        @blur="onSearchBlur"
                        @keydown="onSearchKeydown"
                    />
                    <div
                        v-if="suggestionsOpen && suggestions.length"
                        class="fr-suggestions"
                        role="listbox"
                        :aria-label="t('查找候选')"
                    >
                        <button
                            v-for="(item, i) in suggestions"
                            :key="`${item.kind}-${item.id}`"
                            type="button"
                            class="fr-suggestion"
                            :class="{ active: i === suggestActive }"
                            role="option"
                            :aria-selected="i === suggestActive"
                            @mousedown.prevent
                            @click="pickTarget(item)"
                        >
                            <span class="fr-suggestion-icon">
                                <BuildingIcon
                                    :icon-id="item.iconId"
                                    :alt="item.label"
                                />
                            </span>
                            <span class="fr-suggestion-label"
                                ><template
                                    v-for="(part, partIndex) in highlightParts(
                                        item.label
                                    )"
                                    :key="partIndex"
                                    ><mark
                                        v-if="part.hit"
                                        class="fr-suggestion-hit"
                                        >{{ part.text }}</mark
                                    ><template v-else>{{
                                        part.text
                                    }}</template></template
                                ></span
                            >
                            <span class="fr-suggestion-kind">{{
                                item.kind === "building"
                                    ? t("建筑")
                                    : t("配方")
                            }}</span>
                        </button>
                    </div>
                </div>

                <span
                    class="fr-count"
                    :class="{
                        empty: query !== null && matches.length === 0,
                    }"
                >
                    {{
                        query === null
                            ? "--"
                            : matches.length === 0
                            ? t("无匹配")
                            : `${currentPos + 1} / ${matches.length}`
                    }}
                </span>

                <button
                    type="button"
                    class="fr-nav"
                    :disabled="matches.length === 0"
                    :title="t('上一条')"
                    :aria-label="t('上一条')"
                    @click="step(-1)"
                >
                    ‹
                </button>
                <button
                    type="button"
                    class="fr-nav"
                    :disabled="matches.length === 0"
                    :title="t('下一条')"
                    :aria-label="t('下一条')"
                    @click="step(1)"
                >
                    ›
                </button>
                <button
                    type="button"
                    class="fr-toggle"
                    :class="{ on: replaceOpen }"
                    :aria-pressed="replaceOpen"
                    @click="toggleReplace"
                >
                    {{ replaceOpen ? t("收起替换") : t("替换") }}
                </button>
                <button
                    type="button"
                    class="fr-close"
                    :title="t('关闭')"
                    :aria-label="t('关闭')"
                    @click="close"
                >
                    ×
                </button>
            </div>

            <section
                v-if="replaceOpen"
                class="fr-replace"
                :aria-label="t('替换')"
            >
                <div v-if="!blueprint" class="fr-hint">
                    {{ t("请先打开蓝图") }}
                </div>
                <div v-else-if="query === null" class="fr-hint">
                    {{ t("请先选择要查找的建筑或配方") }}
                </div>

                <template v-else-if="query.kind === 'building'">
                    <div class="fr-replace-row">
                        <span class="fr-label">{{ t("目标建筑：") }}</span>
                        <div
                            v-if="upgradeTargets.length"
                            class="fr-target-row"
                        >
                            <button
                                v-for="id in upgradeTargets"
                                :key="id"
                                type="button"
                                class="fr-target-cell"
                                :class="{ selected: targetItemId === id }"
                                :title="itemName(id)"
                                :aria-label="itemName(id)"
                                @click="targetItemId = id"
                            >
                                <BuildingIcon
                                    :icon-id="itemIconId(id)"
                                    :alt="itemName(id)"
                                />
                            </button>
                        </div>
                        <span v-else class="fr-hint">
                            {{ t("该建筑不支持升降级替换") }}
                        </span>
                    </div>
                    <div class="fr-exec-row">
                        <button
                            type="button"
                            class="fr-exec"
                            :disabled="!canExecute"
                            @click="execute"
                        >
                            {{ t("全部替换") }}
                        </button>
                        <span
                            v-if="targetItemId !== null"
                            class="fr-target-label"
                        >
                            {{ itemName(targetItemId) }}
                        </span>
                    </div>
                </template>

                <template v-else>
                    <div class="fr-replace-row">
                        <span class="fr-label">{{ t("替换为：") }}</span>
                        <RecipeSelect
                            :recipe-id="replaceRecipe"
                            @update:recipe-id="onReplaceRecipeChange"
                        />
                        <span
                            v-if="replaceRecipe !== null"
                            class="fr-target-label"
                        >
                            {{ recipeName(replaceRecipe) }}
                        </span>
                    </div>
                    <div class="fr-scopes">
                        <label class="fr-check">
                            <input v-model="scope.recipe" type="checkbox" />
                            <span>{{ t("配方") }}</span>
                        </label>
                        <label class="fr-check">
                            <input v-model="scope.filter" type="checkbox" />
                            <span>{{ t("分拣器筛选") }}</span>
                        </label>
                        <label class="fr-check">
                            <input v-model="scope.station" type="checkbox" />
                            <span>{{ t("物流塔栏位") }}</span>
                        </label>
                        <label class="fr-check">
                            <input v-model="scope.beltIcon" type="checkbox" />
                            <span>{{ t("传送带图标") }}</span>
                        </label>
                        <label class="fr-check">
                            <input
                                v-model="scope.blueprintIcon"
                                type="checkbox"
                            />
                            <span>{{ t("蓝图图标") }}</span>
                        </label>
                    </div>
                    <div v-if="scope.recipe" class="fr-mode">
                        <span class="fr-label">{{ t("生产模式：") }}</span>
                        <label class="fr-radio">
                            <input
                                v-model="acceleratorMode"
                                type="radio"
                                :value="null"
                            />
                            <span>{{ t("不改") }}</span>
                        </label>
                        <label class="fr-radio">
                            <input
                                v-model="acceleratorMode"
                                type="radio"
                                :value="AcceleratorMode.ExtraOutput"
                            />
                            <span>{{ t("额外产出") }}</span>
                        </label>
                        <label class="fr-radio">
                            <input
                                v-model="acceleratorMode"
                                type="radio"
                                :value="AcceleratorMode.Accelerate"
                            />
                            <span>{{ t("生产加速") }}</span>
                        </label>
                    </div>
                    <div class="fr-exec-row">
                        <button
                            type="button"
                            class="fr-exec"
                            :disabled="!canExecute"
                            @click="execute"
                        >
                            {{ t("全部替换") }}
                        </button>
                    </div>
                </template>
            </section>
        </div>
    </aside>

    <Modal v-model:open="iconPickerOpen" transparent>
        <div class="fr-picker">
            <header class="fr-picker-head">
                <h2>{{ t("选择建筑或配方") }}</h2>
                <button
                    type="button"
                    class="fr-close"
                    :title="t('关闭')"
                    :aria-label="t('关闭')"
                    @click="iconPickerOpen = false"
                >
                    ×
                </button>
            </header>
            <div class="fr-picker-tabs" role="tablist">
                <button
                    type="button"
                    class="fr-picker-tab"
                    :class="{ active: pickerKind === 'building' }"
                    role="tab"
                    :aria-selected="pickerKind === 'building'"
                    @click="pickerKind = 'building'"
                >
                    {{ t("建筑") }}
                </button>
                <button
                    type="button"
                    class="fr-picker-tab"
                    :class="{ active: pickerKind === 'recipe' }"
                    role="tab"
                    :aria-selected="pickerKind === 'recipe'"
                    @click="pickerKind = 'recipe'"
                >
                    {{ t("配方") }}
                </button>
            </div>
            <input
                v-model="pickerText"
                class="fr-picker-filter"
                type="text"
                :placeholder="t('按名称筛选')"
                autocomplete="off"
                spellcheck="false"
                @keydown="onPickerKeydown"
            />
            <div
                class="fr-picker-grid"
                role="listbox"
                :aria-label="t('选择建筑或配方')"
            >
                <button
                    v-for="item in pickerOptions"
                    :key="`${item.kind}-${item.id}`"
                    type="button"
                    class="fr-picker-cell"
                    :class="{
                        selected:
                            query?.kind === item.kind &&
                            query?.id === item.id,
                    }"
                    :title="item.label"
                    :aria-label="item.label"
                    role="option"
                    :aria-selected="
                        query?.kind === item.kind && query?.id === item.id
                    "
                    @click="pickTarget(item)"
                >
                    <BuildingIcon :icon-id="item.iconId" :alt="item.label" />
                </button>
                <div
                    v-if="pickerOptions.length === 0"
                    class="fr-picker-empty"
                >
                    {{ t("找不到匹配项") }}
                </div>
            </div>
        </div>
    </Modal>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import type { BlueprintData } from "@/blueprint/parser";
import { AcceleratorMode } from "@/blueprint/parser";
import { findBuildingIndexes, type FindTarget } from "@/blueprint/find";
import { ReplaceCommand, type ReplaceParams } from "@/blueprint/replace";
import { UpgradeCommand, reachableTargets } from "@/blueprint/upgrade";
import { SetAcceleratorCommand } from "@/blueprint/setAccelerator";
import { buildingCategories } from "@/data/buildingCategories";
import { itemIconId, recipeIconId } from "@/data/icons";
import { itemsMap } from "@/data/items";
import { recipesMap } from "@/data/recipes";
import { recipes } from "@/data/recipesData";
import { commandQueueKey } from "@/define";
import { itemName, recipeName } from "@/i18n";
import BuildingIcon from "./BuildingIcon.vue";
import Modal from "./ModalDSP.vue";
import RecipeSelect from "./RecipeSelect.vue";

interface FindOption {
    kind: FindTarget["kind"];
    id: number;
    label: string;
    iconId: number;
}

const props = defineProps<{
    blueprint: BlueprintData | null;
}>();

const emit = defineEmits<{
    (event: "select", index: number | null): void;
}>();

const { t } = useI18n();
const commandQueueRef = inject(commandQueueKey)!;

const open = ref(false);
const replaceOpen = ref(false);
const searchText = ref("");
const searchInput = ref<HTMLInputElement | null>(null);
const query = ref<FindTarget | null>(null);
const suggestionsOpen = ref(false);
const suggestActive = ref(0);
const currentPos = ref(0);

const iconPickerOpen = ref(false);
const pickerKind = ref<FindTarget["kind"]>("building");
const pickerText = ref("");

const replaceRecipe = ref<number | null>(null);
const targetItemId = ref<number | null>(null);
const acceleratorMode = ref<AcceleratorMode | null>(null);
const scope = reactive({
    recipe: false,
    filter: false,
    station: false,
    beltIcon: false,
    blueprintIcon: false,
});

const buildingOptions = computed<FindOption[]>(() => {
    // 替换/撤销/重做会原地修改建筑数组（data 是 shallowRef），借队列表版本刷新候选
    void commandQueueRef.value?.stateVersion.value;
    const seen = new Set<number>();
    const list: FindOption[] = [];
    const push = (id: number) => {
        if (seen.has(id) || !itemsMap.has(id)) return;
        seen.add(id);
        list.push({
            kind: "building",
            id,
            label: itemName(id),
            iconId: itemIconId(id),
        });
    };
    for (const cat of buildingCategories) {
        for (const b of cat.buildings) {
            if (!b.foundation) push(b.itemId);
        }
    }
    // 蓝图中可能含建筑面板分类之外的历史建筑，也纳入查找候选
    for (const b of props.blueprint?.buildings ?? []) push(b.itemId);
    return list;
});

const recipeOptions = computed<FindOption[]>(() =>
    recipes.map((r) => ({
        kind: "recipe" as const,
        id: r.id,
        label: recipeName(r.id),
        iconId: recipeIconId(r.id),
    }))
);

const queryOption = computed<FindOption | null>(() => {
    const target = query.value;
    if (target === null) return null;
    const source =
        target.kind === "building" ? buildingOptions.value : recipeOptions.value;
    return source.find((o) => o.id === target.id) ?? null;
});

function optionMatches(option: FindOption, keyword: string): boolean {
    if (option.label.toLowerCase().includes(keyword)) return true;
    const raw =
        option.kind === "building"
            ? itemsMap.get(option.id)?.name
            : recipesMap.get(option.id)?.name;
    return raw ? raw.toLowerCase().includes(keyword) : false;
}

type HighlightPart = { text: string; hit: boolean };

// 按当前关键词拆分候选名称，供模板用 <mark> 高亮命中片段
function highlightParts(label: string): HighlightPart[] {
    const keyword = searchText.value.trim();
    if (!keyword) return [{ text: label, hit: false }];
    const lowerLabel = label.toLowerCase();
    const lowerKeyword = keyword.toLowerCase();
    const parts: HighlightPart[] = [];
    let cursor = 0;
    while (cursor < label.length) {
        const index = lowerLabel.indexOf(lowerKeyword, cursor);
        if (index < 0) {
            parts.push({ text: label.slice(cursor), hit: false });
            break;
        }
        if (index > cursor) {
            parts.push({ text: label.slice(cursor, index), hit: false });
        }
        parts.push({
            text: label.slice(index, index + keyword.length),
            hit: true,
        });
        cursor = index + keyword.length;
    }
    return parts.length ? parts : [{ text: label, hit: false }];
}

const suggestions = computed<FindOption[]>(() => {
    const keyword = searchText.value.trim().toLowerCase();
    if (!keyword) return [];
    const list = [...buildingOptions.value, ...recipeOptions.value].filter(
        (option) => optionMatches(option, keyword)
    );
    return list.slice(0, 40);
});

const pickerOptions = computed<FindOption[]>(() => {
    const base =
        pickerKind.value === "building"
            ? buildingOptions.value
            : recipeOptions.value;
    const keyword = pickerText.value.trim().toLowerCase();
    if (!keyword) return base;
    return base.filter((option) => optionMatches(option, keyword));
});

const matches = computed<number[]>(() => {
    const bp = props.blueprint;
    const target = query.value;
    // 替换 / 撤销 / 重做原地修改建筑字段（data 是 shallowRef），借队列版本号重算匹配
    void commandQueueRef.value?.stateVersion.value;
    if (!bp || !target) return [];
    return findBuildingIndexes(bp.buildings, target);
});

const upgradeTargets = computed<number[]>(() => {
    const target = query.value;
    if (!target || target.kind !== "building") return [];
    return reachableTargets(target.id);
});

const hasReplaceScope = computed(
    () =>
        scope.recipe ||
        scope.filter ||
        scope.station ||
        scope.beltIcon ||
        scope.blueprintIcon
);

const canExecute = computed(() => {
    const target = query.value;
    if (!target || !props.blueprint) return false;
    if (target.kind === "building") {
        return (
            targetItemId.value !== null &&
            upgradeTargets.value.includes(targetItemId.value)
        );
    }
    if (hasReplaceScope.value && replaceRecipe.value !== null) return true;
    return scope.recipe && acceleratorMode.value !== null;
});

watch(
    () => scope.recipe,
    (on) => {
        if (!on) acceleratorMode.value = null;
    }
);

watch(
    () => (query.value ? `${query.value.kind}:${query.value.id}` : ""),
    (key) => {
        currentPos.value = 0;
        replaceRecipe.value = null;
        targetItemId.value = null;
        if (key !== "" && matches.value.length > 0) locate(0);
    }
);

watch(matches, (list) => {
    if (list.length === 0) {
        currentPos.value = 0;
        return;
    }
    if (currentPos.value >= list.length) currentPos.value = 0;
});

watch(
    () => props.blueprint,
    (bp, old) => {
        if (bp === old) return;
        resetState();
    }
);

function resetState() {
    query.value = null;
    searchText.value = "";
    suggestionsOpen.value = false;
    suggestActive.value = 0;
    currentPos.value = 0;
    replaceRecipe.value = null;
    targetItemId.value = null;
    acceleratorMode.value = null;
    scope.recipe = false;
    scope.filter = false;
    scope.station = false;
    scope.beltIcon = false;
    scope.blueprintIcon = false;
    pickerText.value = "";
    iconPickerOpen.value = false;
    close();
}

function locate(pos: number) {
    const list = matches.value;
    if (list.length === 0) return;
    const next = ((pos % list.length) + list.length) % list.length;
    currentPos.value = next;
    emit("select", list[next]);
}

function step(delta: number) {
    if (matches.value.length === 0) return;
    locate(currentPos.value + delta);
}

function onSearchInput() {
    query.value = null;
    suggestionsOpen.value = true;
    suggestActive.value = 0;
}

function onSearchFocus() {
    if (searchText.value.trim() !== "") suggestionsOpen.value = true;
}

function onSearchBlur() {
    suggestionsOpen.value = false;
}

function onSearchKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;

    // 输入框内的普通按键不要落到 App.vue 的全局快捷键（N 重置镜头 / 数字切分类等）
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        event.stopPropagation();
    } else if (
        (event.code === "KeyZ" || event.code === "KeyY") &&
        !event.altKey
    ) {
        // 保留输入框自身的文本撤销/重做，不让全局快捷键撤销蓝图
        event.stopPropagation();
        return;
    }

    if (suggestionsOpen.value && suggestions.value.length > 0) {
        const count = suggestions.value.length;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            suggestActive.value = (suggestActive.value + 1) % count;
            return;
        }
        if (event.key === "ArrowUp") {
            event.preventDefault();
            suggestActive.value = (suggestActive.value - 1 + count) % count;
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            const item =
                suggestions.value[suggestActive.value] ??
                suggestions.value[0];
            if (item) pickTarget(item);
            return;
        }
    }

    if (event.key === "Enter") {
        event.preventDefault();
        if (query.value !== null) step(event.shiftKey ? -1 : 1);
        return;
    }
    if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
    }
}

function onPickerKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        event.stopPropagation();
    }
    if (event.key === "Escape") {
        event.preventDefault();
        iconPickerOpen.value = false;
    }
}

function pickTarget(item: FindOption) {
    const target: FindTarget = { kind: item.kind, id: item.id };
    searchText.value = item.label;
    suggestionsOpen.value = false;
    pickerText.value = "";
    iconPickerOpen.value = false;
    const same =
        query.value?.kind === target.kind && query.value?.id === target.id;
    query.value = target;
    if (same) {
        currentPos.value = 0;
        locate(0);
    }
}

function openIconPicker() {
    pickerKind.value = query.value?.kind ?? "building";
    pickerText.value = "";
    iconPickerOpen.value = true;
}

function toggleReplace() {
    replaceOpen.value = !replaceOpen.value;
}

function onReplaceRecipeChange(id: number | null) {
    replaceRecipe.value = id;
}

function execute() {
    if (!canExecute.value) return;
    const queue = commandQueueRef.value;
    const bp = props.blueprint;
    const target = query.value;
    if (!queue || !bp || !target) return;

    if (target.kind === "building") {
        queue.push(new UpgradeCommand(bp, target.id, targetItemId.value!));
    } else {
        const hasValidRecipe = replaceRecipe.value !== null;
        let replaceCmd: ReplaceCommand | null = null;
        if (hasReplaceScope.value && hasValidRecipe) {
            const params: ReplaceParams = {
                searchRecipe: target.id,
                replaceRecipe: replaceRecipe.value!,
                scope: {
                    recipe: scope.recipe,
                    filter: scope.filter,
                    station: scope.station,
                    beltIcon: scope.beltIcon,
                    blueprintIcon: scope.blueprintIcon,
                },
            };
            replaceCmd = new ReplaceCommand(bp, params);
            queue.push(replaceCmd);
        }
        if (acceleratorMode.value !== null) {
            if (scope.recipe && replaceCmd) {
                const indexes = replaceCmd.recipeBuildings.map((b) => b.index);
                if (indexes.length > 0) {
                    queue.push(
                        new SetAcceleratorCommand(bp, {
                            mode: acceleratorMode.value,
                            buildingIndexes: indexes,
                        })
                    );
                }
            } else {
                queue.push(
                    new SetAcceleratorCommand(bp, {
                        mode: acceleratorMode.value,
                    })
                );
            }
        }
    }
    close();
}

function close() {
    open.value = false;
    suggestionsOpen.value = false;
    iconPickerOpen.value = false;
}

function openPanel(options: { replace?: boolean } = {}) {
    if (!open.value) replaceOpen.value = options.replace ?? false;
    else if (options.replace) replaceOpen.value = true;
    open.value = true;
    nextTick(() => {
        searchInput.value?.focus();
        searchInput.value?.select();
    });
}

defineExpose({
    open: openPanel,
    close,
    isOpen: () => open.value,
});
</script>

<style lang="scss" scoped>
@import "./_game-window";

.find-replace {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 30;
    width: min(520px, calc(100% - 24px));
    color: #eef4fa;
    font: 13px/1.45 "DSP Light", "DSP Chinese Medium", sans-serif;
    filter: drop-shadow(0 6px 18px rgba(0, 0, 0, 0.35));
    isolation: isolate;

    &::before {
        @include dsp-window-backdrop("small");
    }

    > .station-frame {
        @include dsp-window-frame("small", -1px);
    }
}

.fr-surface {
    position: relative;
    z-index: 1;
    padding: 12px 14px;

    > * {
        position: relative;
        z-index: 1;
    }
}

.fr-find-row {
    position: relative;
    /* 高于同级的替换区域，保证输入框下拉候选浮在面板内容之上 */
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 6px;
}

.fr-icon-btn {
    flex: none;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 2px;
    border: 1px solid rgba(155, 199, 236, 0.35);
    background: rgba(8, 32, 63, 0.35);
    color: #cfe9ff;
    cursor: pointer;

    &:hover {
        background: rgba(54, 111, 168, 0.35);
        border-color: rgba(183, 216, 245, 0.72);
    }

    :deep(.icon) {
        width: 100%;
        height: 100%;
    }
}

.fr-icon-placeholder {
    display: block;
    width: 22px;
    height: 22px;
}

.fr-input-wrap {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
}

.fr-input {
    width: 100%;
    height: 34px;
    padding: 0 10px;
    border: 1px solid rgba(155, 199, 236, 0.35);
    border-radius: 3px;
    background: rgba(4, 18, 36, 0.55);
    color: #fff;
    font: inherit;
    outline: none;
    box-sizing: border-box;

    &::placeholder {
        color: rgba(197, 222, 244, 0.55);
    }

    &:focus {
        border-color: rgba(183, 216, 245, 0.86);
        background: rgba(4, 18, 36, 0.75);
    }
}

.fr-suggestions {
    position: absolute;
    top: calc(100% + 3px);
    left: 0;
    right: 0;
    z-index: 60;
    max-height: 260px;
    overflow-y: auto;
    border: 1px solid rgba(155, 199, 236, 0.45);
    border-radius: 3px;
    background: rgba(6, 22, 42, 0.98);
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.45);
}

.fr-suggestions,
.fr-picker-grid {
    scrollbar-width: thin;
    scrollbar-color: rgba(150, 195, 234, 0.4) rgba(255, 255, 255, 0.08);

    &::-webkit-scrollbar {
        width: 6px;
    }

    &::-webkit-scrollbar-track {
        background: rgba(255, 255, 255, 0.06);
    }

    &::-webkit-scrollbar-thumb {
        border-radius: 999px;
        background: rgba(150, 195, 234, 0.4);
    }

    &::-webkit-scrollbar-thumb:hover {
        background: rgba(183, 216, 245, 0.62);
    }
}

.fr-suggestion {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 5px 8px;
    border: 0;
    background: transparent;
    color: #eef4fa;
    font: inherit;
    text-align: left;
    cursor: pointer;

    &:hover,
    &.active {
        background: rgba(54, 111, 168, 0.42);
    }
}

.fr-suggestion-icon {
    flex: none;
    width: 26px;
    height: 26px;

    :deep(.icon) {
        width: 100%;
        height: 100%;
    }
}

.fr-suggestion-label {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.fr-suggestion-hit {
    padding: 0;
    background: rgba(142, 225, 255, 0.28);
    color: #fff;
    border-radius: 2px;
}

.fr-suggestion-kind {
    flex: none;
    padding: 1px 5px;
    border: 1px solid rgba(155, 199, 236, 0.28);
    color: rgba(197, 222, 244, 0.72);
    font-size: 11px;
}

.fr-count {
    flex: none;
    min-width: 48px;
    color: #b9d9f0;
    font-size: 12px;
    text-align: center;
    white-space: nowrap;

    &.empty {
        color: #ffd794;
    }
}

.fr-nav,
.fr-close,
.fr-toggle {
    flex: none;
    height: 30px;
    border: 1px solid rgba(155, 199, 236, 0.3);
    border-radius: 3px;
    background: rgba(8, 32, 63, 0.35);
    color: #dcefff;
    font: inherit;
    cursor: pointer;

    &:hover:not(:disabled) {
        background: rgba(54, 111, 168, 0.4);
        border-color: rgba(183, 216, 245, 0.72);
    }

    &:disabled {
        opacity: 0.35;
        cursor: default;
    }
}

.fr-nav {
    width: 28px;
    padding: 0;
    font-size: 18px;
    line-height: 1;
}

.fr-toggle {
    padding: 0 9px;
    white-space: nowrap;

    &.on {
        border-color: rgba(183, 216, 245, 0.72);
        background: rgba(54, 111, 168, 0.45);
        color: #fff;
    }
}

.fr-close {
    width: 30px;
    padding: 0;
    font-size: 18px;
    line-height: 1;
}

.fr-replace {
    margin-top: 8px;
    padding-top: 9px;
    border-top: 1px solid rgba(155, 199, 236, 0.22);
}

.fr-replace-row,
.fr-scopes,
.fr-mode,
.fr-exec-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin: 6px 0;
}

.fr-label {
    color: #cfe9ff;
}

.fr-hint {
    color: rgba(197, 222, 244, 0.65);
    font-size: 12px;
}

.fr-target-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
}

.fr-target-cell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 3px;
    border: 1px solid rgba(155, 199, 236, 0.25);
    background: rgba(192, 233, 255, 0.03);
    cursor: pointer;

    &:hover {
        background: rgba(140, 215, 242, 0.2);
        border-color: rgba(177, 229, 246, 0.75);
    }

    &.selected {
        border-color: #b1e5f6;
        background: rgba(140, 215, 242, 0.22);
    }

    :deep(.icon) {
        width: 100%;
        height: 100%;
    }
}

.fr-target-label {
    color: #fff;
}

.fr-check,
.fr-radio {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    cursor: pointer;

    input {
        margin: 0;
        cursor: pointer;
    }
}

.fr-check input {
    appearance: none;
    width: 17px;
    height: 17px;
    background: url("@/assets/icons/ui/ui-checkbox-off.png") center / contain
        no-repeat;
    opacity: 0.8;

    &:checked {
        background-image: url("@/assets/icons/ui/ui-checkbox-on.png");
        opacity: 1;
    }
}

.fr-radio input {
    appearance: none;
    width: 16px;
    height: 16px;
    border: 1px solid rgba(185, 239, 255, 0.6);
    border-radius: 50%;
    background: transparent;

    &:checked {
        border-color: #8ee1ff;
        background: radial-gradient(
            circle,
            #8ee1ff 0 4px,
            transparent 4.5px
        );
    }
}

.fr-exec {
    height: 30px;
    padding: 0 16px;
    border: 0;
    background: #3694cd;
    color: #fff;
    font: inherit;
    cursor: pointer;

    &:hover:not(:disabled) {
        background: #52afe6;
    }

    &:disabled {
        opacity: 0.4;
        cursor: default;
    }
}

.fr-picker {
    color: #eef4fa;
    font: 13px/1.5 "DSP Light", "DSP Chinese Medium", sans-serif;
}

.fr-picker-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;

    h2 {
        margin: 0;
        color: #fff;
        font: 16px/1 "DSP Bold", "DSP Heading", "DSP Chinese", sans-serif;
        font-weight: normal;
    }
}

.fr-picker-tabs {
    display: flex;
    gap: 8px;
    margin-bottom: 8px;
}

.fr-picker-tab {
    padding: 4px 12px;
    border: 1px solid rgba(155, 199, 236, 0.3);
    border-radius: 3px;
    background: rgba(8, 32, 63, 0.3);
    color: #e5e6e6;
    font: inherit;
    opacity: 0.65;
    cursor: pointer;

    &:hover {
        background: rgba(95, 151, 204, 0.24);
    }

    &.active {
        opacity: 1;
        border-color: rgba(183, 216, 245, 0.72);
        background: rgba(54, 111, 168, 0.34);
        color: #fff;
    }
}

.fr-picker-filter {
    width: 100%;
    height: 32px;
    margin-bottom: 8px;
    padding: 0 9px;
    border: 1px solid rgba(155, 199, 236, 0.35);
    border-radius: 3px;
    background: rgba(4, 18, 36, 0.55);
    color: #fff;
    font: inherit;
    outline: none;
    box-sizing: border-box;

    &::placeholder {
        color: rgba(197, 222, 244, 0.55);
    }

    &:focus {
        border-color: rgba(183, 216, 245, 0.86);
    }
}

.fr-picker-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    max-height: 48vh;
    overflow-y: auto;
    padding: 4px;
    border: 1px solid rgba(255, 255, 255, 0.12);
}

.fr-picker-cell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    padding: 2px;
    border: 1px solid transparent;
    background: transparent;
    cursor: pointer;

    &:hover {
        background: rgba(255, 255, 255, 0.12);
    }

    &.selected {
        border-color: #b1e5f6;
        background: rgba(54, 111, 168, 0.35);
    }

    :deep(.icon) {
        width: 100%;
        height: 100%;
    }
}

.fr-picker-empty {
    width: 100%;
    padding: 18px 8px;
    color: rgba(197, 222, 244, 0.65);
    text-align: center;
}

@media screen and (max-width: 520px) {
    .fr-find-row {
        flex-wrap: wrap;
    }

    .fr-input-wrap {
        flex-basis: calc(100% - 42px);
    }
}
</style>

<i18n>
{
    "zh": {
        "查找 / 替换": "查找 / 替换",
        "按图标选择建筑或配方": "按图标选择建筑或配方",
        "按名称搜索建筑或配方": "按名称搜索建筑或配方",
        "查找候选": "查找候选",
        "建筑": "建筑",
        "配方": "配方",
        "无匹配": "无匹配",
        "上一条": "上一条",
        "下一条": "下一条",
        "收起替换": "收起替换",
        "替换": "替换",
        "关闭": "关闭",
        "请先打开蓝图": "请先打开蓝图",
        "请先选择要查找的建筑或配方": "请先选择要查找的建筑或配方",
        "目标建筑：": "目标建筑：",
        "该建筑不支持升降级替换": "该建筑不支持升降级替换",
        "替换为：": "替换为：",
        "分拣器筛选": "分拣器筛选",
        "物流塔栏位": "物流塔栏位",
        "传送带图标": "传送带图标",
        "蓝图图标": "蓝图图标",
        "生产模式：": "生产模式：",
        "不改": "不改",
        "额外产出": "额外产出",
        "生产加速": "生产加速",
        "全部替换": "全部替换",
        "选择建筑或配方": "选择建筑或配方",
        "按名称筛选": "按名称筛选",
        "找不到匹配项": "找不到匹配项"
    },
    "en": {
        "查找 / 替换": "Find / Replace",
        "按图标选择建筑或配方": "Pick a building or recipe by icon",
        "按名称搜索建筑或配方": "Search buildings or recipes by name",
        "查找候选": "Search suggestions",
        "建筑": "Buildings",
        "配方": "Recipes",
        "无匹配": "No matches",
        "上一条": "Previous match",
        "下一条": "Next match",
        "收起替换": "Hide replace",
        "替换": "Replace",
        "关闭": "Close",
        "请先打开蓝图": "Please open a blueprint first",
        "请先选择要查找的建筑或配方": "Select a building or recipe to find first",
        "目标建筑：": "Target building:",
        "该建筑不支持升降级替换": "This building cannot be upgraded or downgraded",
        "替换为：": "Replace with:",
        "分拣器筛选": "Sorter filter",
        "物流塔栏位": "Station slots",
        "传送带图标": "Belt icon",
        "蓝图图标": "Blueprint icon",
        "生产模式：": "Production mode:",
        "不改": "Keep",
        "额外产出": "Extra Products",
        "生产加速": "Speedup",
        "全部替换": "Replace All",
        "选择建筑或配方": "Select a Building or Recipe",
        "按名称筛选": "Filter by name",
        "找不到匹配项": "No matching items"
    }
}
</i18n>
