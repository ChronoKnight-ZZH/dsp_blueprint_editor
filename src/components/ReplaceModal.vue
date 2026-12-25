<template>
    <Modal v-model:open="open" transparent>
        <div class="replace-dialog">
            <header class="replace-head">
                <h2>{{ t("批量替换") }}</h2>
                <button
                    type="button"
                    class="replace-close"
                    :title="t('关闭')"
                    :aria-label="t('关闭')"
                    @click="open = false"
                >
                    <img
                        src="@/assets/icons/ui/ui-x-icon.png"
                        alt=""
                        draggable="false"
                    />
                </button>
            </header>
        <div>
            {{ t("范围：") }}
            <span class="replace-scope">
                <input
                    type="checkbox"
                    id="replace-recipe"
                    v-model="r.scope.recipe"
                    @change="onScopeChange('recipe')"
                /><label for="replace-recipe">{{ t("配方") }}</label>
            </span>
            <span class="replace-scope">
                <input
                    type="checkbox"
                    id="replace-filter"
                    v-model="r.scope.filter"
                    @change="onScopeChange('filter')"
                /><label for="replace-filter">{{ t("分拣器筛选") }}</label>
            </span>
            <span class="replace-scope">
                <input
                    type="checkbox"
                    id="replace-station"
                    v-model="r.scope.station"
                    @change="onScopeChange('station')"
                /><label for="replace-station">{{ t("物流塔栏位") }}</label>
            </span>
            <span class="replace-scope">
                <input
                    type="checkbox"
                    id="replace-band-icon"
                    v-model="r.scope.beltIcon"
                    @change="onScopeChange('beltIcon')"
                /><label for="replace-band-icon">{{ t("传送带图标") }}</label>
            </span>
            <span class="replace-scope">
                <input
                    type="checkbox"
                    id="replace-bp-icon"
                    v-model="r.scope.blueprintIcon"
                    @change="onScopeChange('blueprintIcon')"
                /><label for="replace-bp-icon">{{ t("蓝图图标") }}</label>
            </span>
            <span class="replace-scope">
                <input
                    type="checkbox"
                    id="replace-building-level"
                    v-model="r.scope.buildingLevel"
                    @change="onScopeChange('buildingLevel')"
                /><label for="replace-building-level">{{
                    t("升降建筑等级")
                }}</label>
            </span>
        </div>
        <template v-if="r.scope.buildingLevel">
            <div>{{ t("源建筑：") }}</div>
            <div class="icon-row">
                <span
                    v-for="id in sourceOptions"
                    :key="id"
                    class="icon-cell"
                    :class="{ selected: r.sourceItemId === id }"
                    :title="itemName(id)"
                    @click="r.sourceItemId = id"
                >
                    <BuildingIcon
                        :icon-id="itemIconId(id)"
                        :alt="itemName(id)"
                    />
                </span>
            </div>
            <div>{{ t("目标建筑：") }}</div>
            <div class="icon-row">
                <span v-if="targetOptions.length === 0" class="empty-hint">{{
                    t("请选择源建筑")
                }}</span>
                <span
                    v-for="id in targetOptions"
                    :key="id"
                    class="icon-cell"
                    :class="{ selected: r.targetItemId === id }"
                    :title="itemName(id)"
                    @click="r.targetItemId = id"
                >
                    <BuildingIcon
                        :icon-id="itemIconId(id)"
                        :alt="itemName(id)"
                    />
                </span>
            </div>
        </template>
        <template v-else>
            <div>
                {{ t("搜索：") }}
                <RecipeSelect v-model:recipeId="r.searchRecipe" />
            </div>
            <div>
                {{ t("替换：") }}
                <RecipeSelect v-model:recipeId="r.replaceRecipe" />
            </div>
        </template>
        <!-- 生产模式（仅配方范围勾选时显示） -->
        <section v-if="r.scope.recipe" class="modal-section">
            <div class="section-label">{{ t("生产模式：") }}</div>
            <div class="radio-group">
                <label class="radio-option">
                    <input
                        type="radio"
                        :value="null"
                        v-model="r.acceleratorMode"
                    />
                    <span>{{ t("不改变") }}</span>
                </label>
                <label class="radio-option">
                    <input
                        type="radio"
                        :value="AcceleratorMode.ExtraOutput"
                        v-model="r.acceleratorMode"
                    />
                    <span>{{ t("额外产出") }}</span>
                </label>
                <label class="radio-option">
                    <input
                        type="radio"
                        :value="AcceleratorMode.Accelerate"
                        v-model="r.acceleratorMode"
                    />
                    <span>{{ t("生产加速") }}</span>
                </label>
            </div>
        </section>
        <div>
            <button
                class="replace-execute"
                @click="execute"
                :disabled="!canExecute"
            >
                {{ t("全部替换") }}
            </button>
        </div>
        </div>
    </Modal>
</template>

<script setup lang="ts">
import { computed, inject, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { ReplaceCommand, ReplaceParams } from "@/blueprint/replace";
import {
    UpgradeCommand,
    upgradeableItems,
    reachableTargets,
} from "@/blueprint/upgrade";
import { AcceleratorMode, BlueprintData } from "@/blueprint/parser";
import { SetAcceleratorCommand } from "@/blueprint/setAccelerator";
import Modal from "./ModalDSP.vue";
import RecipeSelect from "./RecipeSelect.vue";
import BuildingIcon from "./BuildingIcon.vue";
import { itemIconId } from "@/data/icons";
import { itemName } from "@/i18n";
import { commandQueueKey } from "@/define";

const { t } = useI18n();
const commandQueue = inject(commandQueueKey)!.value!;

const open = ref(false);

defineExpose({
    reset: () => {
        r.searchRecipe = null;
        r.replaceRecipe = null;
        r.sourceItemId = null;
        r.targetItemId = null;
        r.acceleratorMode = null;
        r.scope = {
            recipe: false,
            filter: false,
            station: false,
            beltIcon: false,
            blueprintIcon: false,
            buildingLevel: false,
        };
    },
    open: () => (open.value = true),
});

const r = reactive({
    searchRecipe: null as null | number,
    replaceRecipe: null as null | number,
    sourceItemId: null as null | number,
    targetItemId: null as null | number,
    /** 是否在替换配方后，顺带翻转被替换建筑的加速模式 */
    acceleratorMode: null as null | AcceleratorMode,
    scope: {
        recipe: false,
        filter: false,
        station: false,
        beltIcon: false,
        blueprintIcon: false,
        buildingLevel: false,
    },
});

// ③ 取消勾选“配方”时清空生产模式选择
watch(
    () => r.scope.recipe,
    (on) => {
        if (!on) r.acceleratorMode = null;
    }
);

const props = defineProps<{ blueprint: BlueprintData }>();

// 升降级：源建筑候选 = 全部可升降级建筑
const targetItemOrder: number[] = [
    2001, 2002, 2003, 2011, 2012, 2013, 2014, 2303, 2304, 2305, 2318, 2302,
    2315, 2319, 2309, 2317, 2901, 2902,
];
const sourceOptions = computed(() => {
    return upgradeableItems
        .filter((id) => targetItemOrder.includes(id))
        .sort(
            (a, b) => targetItemOrder.indexOf(a) - targetItemOrder.indexOf(b)
        );
});
// 目标建筑候选 = 从源建筑可达的全部节点（升级 + 降级，含跳级）
const targetOptions = computed(() => {
    if (r.sourceItemId === null) return [];
    return reachableTargets(r.sourceItemId);
});

// 切换源建筑时清空已选目标，避免出现非法组合
watch(
    () => r.sourceItemId,
    () => {
        r.targetItemId = null;
    }
);

/**
 * 范围多选组的互斥逻辑：
 * “升降建筑等级”与其余所有选项互斥——勾选它时清空其它，勾选任意其它时清空它。
 */
const otherScopes = [
    "recipe",
    "filter",
    "station",
    "beltIcon",
    "blueprintIcon",
] as const;
const onScopeChange = (key: (typeof otherScopes)[number] | "buildingLevel") => {
    if (key === "buildingLevel") {
        if (r.scope.buildingLevel)
            for (const k of otherScopes) r.scope[k] = false;
    } else {
        if (r.scope[key]) r.scope.buildingLevel = false;
    }
};

// 切回非升降级模式时清空升降级选择，避免脏数据
watch(
    () => r.scope.buildingLevel,
    (lv) => {
        if (!lv) {
            r.sourceItemId = null;
            r.targetItemId = null;
        }
    }
);

// 取消勾选“配方”时，同时关闭“切换生产模式”，避免残留状态
watch(
    () => r.scope.recipe,
    (on) => {
        if (!on) r.acceleratorMode = null;
    }
);

const canExecute = computed(() => {
    if (r.scope.buildingLevel)
        return r.sourceItemId !== null && r.targetItemId !== null;

    const hasReplaceScope =
        r.scope.recipe ||
        r.scope.filter ||
        r.scope.station ||
        r.scope.beltIcon ||
        r.scope.blueprintIcon;
    const hasValidRecipe = r.searchRecipe !== null && r.replaceRecipe !== null;

    // 有替换范围且配方有效 → 可以执行替换
    if (hasReplaceScope && hasValidRecipe) return true;

    // 勾选了配方范围但配方无效（为空），只要选了加速模式 → 仅执行加速模式
    if (r.scope.recipe && r.acceleratorMode !== null) return true;

    return false;
});

const execute = () => {
    if (!canExecute.value) return;

    if (r.scope.buildingLevel) {
        commandQueue.push(
            new UpgradeCommand(
                props.blueprint,
                r.sourceItemId!,
                r.targetItemId!
            )
        );
    } else {
        const hasReplaceScope =
            r.scope.recipe ||
            r.scope.filter ||
            r.scope.station ||
            r.scope.beltIcon ||
            r.scope.blueprintIcon;
        const hasValidRecipe =
            r.searchRecipe !== null && r.replaceRecipe !== null;

        let replaceCmd: ReplaceCommand | null = null;

        // 仅当有替换范围且配方完整时，才执行替换
        if (hasReplaceScope && hasValidRecipe) {
            replaceCmd = new ReplaceCommand(
                props.blueprint,
                r as ReplaceParams
            );
            commandQueue.push(replaceCmd);
        }

        // 处理加速模式
        if (r.acceleratorMode !== null) {
            if (r.scope.recipe && replaceCmd) {
                // 勾选了配方且执行了替换：只作用于被替换的建筑
                const indexes = replaceCmd.recipeBuildings.map((b) => b.index);
                if (indexes.length > 0) {
                    commandQueue.push(
                        new SetAcceleratorCommand(props.blueprint, {
                            mode: r.acceleratorMode,
                            buildingIndexes: indexes,
                        })
                    );
                }
                // 若 indexes 为空，则不推送加速命令（与原逻辑一致）
            } else {
                // 未执行替换，或未勾选配方：作用于全部建筑
                commandQueue.push(
                    new SetAcceleratorCommand(props.blueprint, {
                        mode: r.acceleratorMode,
                    })
                );
            }
        }
    }

    open.value = false;
};
</script>

<style lang="scss">
/* 批量替换弹窗：套在统一游戏磨砂弹窗（ModalDSP transparent 窄版）里的表单 */
.replace-dialog {
    color: #eef4fa;
    font: 13px/1.5 "DSP Light", "DSP Chinese Medium", sans-serif;

    .replace-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 16px;
    }

    h2 {
        margin: 0;
        color: #fff;
        font: 16px/1 "DSP Bold", "DSP Heading", "DSP Chinese", sans-serif;
        font-weight: normal;
    }

    .replace-close {
        flex: none;
        display: grid;
        place-items: center;
        width: 21px;
        height: 21px;
        padding: 0;
        border: 0;
        background: transparent;
        opacity: 0.6;
        cursor: pointer;

        img {
            display: block;
            width: 100%;
            height: 100%;
            object-fit: contain;
        }

        &:hover {
            opacity: 1;
        }
    }

    > div {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 12px;
        margin: 10px 0;
    }

    .replace-scope {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        margin-left: 0;
        white-space: nowrap;
        cursor: pointer;

        input {
            appearance: none;
            width: 18px;
            height: 18px;
            margin: 0;
            background: url("@/assets/icons/ui/ui-checkbox-off.png") center /
                contain no-repeat;
            opacity: 0.8;
            cursor: pointer;

            &:checked {
                background-image: url("@/assets/icons/ui/ui-checkbox-on.png");
                opacity: 1;
            }
        }

        label {
            cursor: pointer;
        }
    }

    .icon-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin: 4px 0 10px;
    }

    .icon-cell {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 48px;
        height: 48px;
        padding: 4px;
        border: 1px solid #14252855;
        background: #c0e9ff08;
        cursor: pointer;

        &:hover {
            background: #8cd7f233;
            outline: 1px solid #b1e5f6;
            outline-offset: -1px;
        }

        &.selected {
            outline: 1px solid #b1e5f6;
            outline-offset: -1px;
        }

        .icon {
            width: 100%;
            height: 100%;
            padding-bottom: 0;
        }

        .icon img {
            width: 100%;
            height: 100%;
            object-fit: contain;
        }
    }

    .modal-section {
        margin: 8px 0 12px;
    }

    .section-label {
        margin-bottom: 6px;
    }

    .radio-group {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 16px;
    }

    .radio-option {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        cursor: pointer;

        input {
            appearance: none;
            width: 16px;
            height: 16px;
            margin: 0;
            border: 1px solid #b9efff99;
            border-radius: 50%;
            background: transparent;
            cursor: pointer;

            &:checked {
                border-color: #8ee1ff;
                background: radial-gradient(
                    circle,
                    #8ee1ff 0 4px,
                    transparent 4.5px
                );
            }
        }
    }

    .replace-execute {
        margin-top: 4px;
        height: 30px;
        padding: 0 16px;
        border: 0;
        background: #3694cd;
        color: #fff;
        font: 13px/30px "DSP Saira", "DSP Chinese", sans-serif;
        cursor: pointer;
        user-select: none;

        &:hover:not(:disabled) {
            background: #52afe6;
        }

        &:disabled {
            opacity: 0.4;
            cursor: default;
        }
    }

    .icon-select {
        cursor: pointer;
        display: inline-block;
    }

    @media screen and (max-width: 360px) {
        .replace-scope {
            display: flex;
        }
    }
}
</style>

<i18n>
{
    "zh": {
        "批量替换": "批量替换",
        "搜索：": "搜索：",
        "替换：": "替换：",
        "范围：": "范围：",
        "配方": "配方",
        "分拣器筛选": "分拣器筛选",
        "物流塔栏位": "物流塔栏位",
        "传送带图标": "传送带图标",
        "蓝图图标": "蓝图图标",
        "升降建筑等级": "升降建筑等级",
        "同时切换生产加速 / 额外产出": "同时切换生产加速 / 额外产出",
        "源建筑：": "源建筑：",
        "目标建筑：": "目标建筑：",
        "请选择源建筑": "请选择源建筑",
        "全部替换": "全部替换",
        "生产加速": "生产加速",
        "额外产出": "额外产出",
        "生产加速 / 额外产出": "生产加速 / 额外产出",
        "不改变": "不改变",
        "生产模式：": "Production Mode:",
        "关闭": "关闭",

    },
    "en": {
        "批量替换": "Batch Replace",
        "搜索：": "Search:",
        "替换：": "Replace:",
        "范围：": "Scope:",
        "配方": "Recipe",
        "分拣器筛选": "Sorter",
        "物流塔栏位": "Station",
        "传送带图标": "Belt Icon",
        "蓝图图标": "Blueprint Icon",
        "升降建筑等级": "Building Level",
        "同时切换生产加速 / 额外产出": "Also toggle Proliferate / Accelerate",
        "源建筑：": "Source:",
        "目标建筑：": "Target:",
        "请选择源建筑": "Select a source building",
        "全部替换": "Replace All",
        "生产加速": "Proliferate",
        "额外产出": "Accelerate",
        "生产加速 / 额外产出": "Proliferate / Accelerate",
        "不改变": "No Change",
        "生产模式：": "Production Mode:",
        "关闭": "Close",
    },
    "fr": {
        "批量替换": "Remplacer en vrac",
        "搜索：": "Recherche:",
        "替换：": "Remplacer:",
        "范围：": "Portée:",
        "配方": "Recette",
        "分拣器筛选": "Trieuse",
        "物流塔栏位": "Station",
        "传送带图标": "Icône de ceinture",
        "蓝图图标": "Icône de plan",
        "升降建筑等级": "Niveau du bâtiment",
        "同时切换生产加速 / 额外产出": "Basculer aussi Prolifération / Accélération",
        "源建筑：": "Source:",
        "目标建筑：": "Cible:",
        "请选择源建筑": "Sélectionnez un bâtiment source",
        "全部替换": "Tout remplacer",
        "生产加速": "Prolifération",
        "额外产出": "Accélération",
        "生产加速 / 额外产出": "Prolifération / Accélération",
        "不改变": "Pas de changement",
        "生产模式：": "Mode de production:",
        "关闭": "Fermer",
    }
}
</i18n>
