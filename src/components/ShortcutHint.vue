<template>
    <div class="shortcut-hint" :class="{ collapsed }">
        <div
            class="hint-title"
            role="button"
            tabindex="0"
            :aria-expanded="!collapsed"
            @click="collapsed = !collapsed"
            @keydown.enter="collapsed = !collapsed"
        >
            <span class="hint-arrow">{{ collapsed ? "▸" : "▾" }}</span>
            {{ t("当前模式") }}：{{ t(modeTitle) }}
        </div>
        <!-- 折叠时整块列表向左收缩到 0，只保留上方「当前模式」标题 -->
        <div class="hint-fold" :aria-hidden="collapsed">
            <div class="hint-rows">
                <div
                    v-for="row of rows"
                    :key="row.key + row.action"
                    class="hint-row"
                >
                    <span class="hint-key">{{ row.key }}</span>
                    <span class="hint-action">{{ row.action }}</span>
                </div>
                <div
                    class="hint-row tutorial-row"
                    role="button"
                    :tabindex="collapsed ? -1 : 0"
                    :title="t('使用教程')"
                    @click="emit('open-tutorial')"
                    @keydown.enter="emit('open-tutorial')"
                >
                    <span class="hint-key">?</span>
                    <span class="hint-action">{{ t("使用教程") }}</span>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { usePlacement } from "@/editor/placementState";
import { isBelt } from "@/data/items";
import {
    type InputBinding,
    type InputDevice,
    type InputModifier,
} from "@/render/inputBindings";
import { inputBindings } from "@/render/inputSettings";

const { t } = useI18n();
const placement = usePlacement();

const emit = defineEmits<{
    (event: "open-tutorial"): void;
}>();

const collapsed = ref(false);

const modeTitle = computed(() => {
    if (placement.appMode === "preview") return "预览模式";
    return placement.mode === "deleting" ? "删除模式" : "编辑模式";
});

/** 按键列文案；「滚轮」= 按住滚轮拖动（滚轮滚动固定是缩放） */
const DEVICE_TEXT: Record<InputDevice, string> = {
    none: "未绑定",
    left: "左键",
    wheel: "按住滚轮",
    right: "右键",
};

/** 修饰键前缀；`none` 不加前缀 */
const MODIFIER_PREFIX: Record<InputModifier, string> = {
    none: "",
    ctrl: "Ctrl+",
    shift: "Shift+",
    alt: "Alt+",
};

/** 把一条相机绑定渲染成「Shift+按住滚轮」这样的按键列 */
const bindLabel = (binding: InputBinding) => {
    if (binding.device === "none") return t("未绑定");
    const device = t(DEVICE_TEXT[binding.device]);
    const prefix = MODIFIER_PREFIX[binding.modifier];
    return prefix === "" ? device : `${prefix}${device}`;
};

// 仅列已实现的快捷键。
// 文案在这里过一次 t()（而不是在模板里），因为相机那一列要按用户的
// 「键鼠操作」绑定拼出「Shift+按住滚轮」这类组合文本，模板再 t() 一次会变成查不到的键。
const rows = computed<{ key: string; action: string }[]>(() => {
    const camera = [
        { key: bindLabel(inputBindings.pan), action: t("平移地图") },
        { key: bindLabel(inputBindings.rotate), action: t("旋转视角") },
    ];

    if (placement.appMode === "preview")
        return [
            { key: t("左键"), action: t("选中建筑") },
            { key: t("右键"), action: t("删除建筑") },
            { key: t("滚轮"), action: t("缩放") },
            ...camera,
            { key: t("O"), action: t("显示/隐藏列表") },
            { key: t("WASD"), action: t("上下左右滚动") },
            { key: t("Q / E"), action: t("左右转向") },
            { key: t("N"), action: t("重置镜头") },
        ];
    if (placement.mode === "deleting")
        return [
            { key: t("左键"), action: t("删除建筑") },
            { key: t("右键 / Esc"), action: t("退出删除") },
            ...camera,
            { key: t("N"), action: t("重置镜头") },
        ];
    if (placement.mode === "reforming")
        return [
            { key: t("左键"), action: t("铺/涂地基") },
            { key: t("右键 / Esc"), action: t("退出地基模式") },
            ...camera,
            { key: t("N"), action: t("重置镜头") },
        ];
    const list: { key: string; action: string }[] = [
        { key: t("1-9"), action: t("切换分类") },
        { key: t("F1-F12"), action: t("选建筑") },
        { key: t("左键"), action: t("放置/堆叠建筑") },
        { key: t("R"), action: t("旋转 90°") },
        { key: t("Tab"), action: t("切换变形样式") },
    ];
    // 传送带专属：↑/↓ 调整整条带放置高度（整层步进）
    if (
        placement.selectedItemId !== null &&
        isBelt(placement.selectedItemId)
    ) {
        list.push({
            key: t("↑ / ↓"),
            action: t("传送带高度", { layer: placement.beltZ }),
        });
        list.push({
            key: t("← / →"),
            action: t("传送带倾斜度", { tilt: placement.beltTilt }),
        });
    }
    list.push(
        { key: t("X"), action: t("删除模式") },
        { key: t("Esc"), action: t("取消/收起") },
        { key: t("Shift"), action: t("自由放置") },
        ...camera,
        { key: t("Q / E"), action: t("左右转向") },
        { key: t("N"), action: t("重置镜头") }
    );
    return list;
});
</script>

<style lang="scss" scoped>
.shortcut-hint {
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    z-index: 10;
    background: #00000080;
    color: white;
    font-size: 0.8rem;
    padding: 6px 12px;
    border-radius: 0 6px 6px 0;
    user-select: none;
}

.hint-title {
    cursor: pointer;
    font-weight: bold;
    white-space: nowrap;

    .hint-arrow {
        display: inline-block;
        width: 1em;
        color: #64a0dc;
    }

    &:hover,
    &:focus-visible {
        color: #a8d0f0;
    }
}

/*
 * 列表折叠：行列都动画到 0fr（子项 min-width/min-height: 0 才能收干净），
 * 面板宽度由标题撑开，于是视觉上朝左收成只剩「当前模式」一条。
 */
.hint-fold {
    display: grid;
    grid-template-columns: 1fr;
    grid-template-rows: 1fr;
    margin-top: 4px;
    opacity: 1;
    overflow: hidden;
    transition:
        grid-template-columns 0.22s ease,
        grid-template-rows 0.22s ease,
        margin-top 0.22s ease,
        opacity 0.18s ease;
}

.shortcut-hint.collapsed .hint-fold {
    grid-template-columns: 0fr;
    grid-template-rows: 0fr;
    margin-top: 0;
    opacity: 0;
}

.hint-rows {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.hint-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    white-space: nowrap;

    .hint-key {
        flex: none;
        min-width: 56px;
        text-align: end;
        color: #8ec9ff;
        font-family: "Menlo", "Consolas", monospace;
        font-size: 0.72rem;
    }

    .hint-action {
        color: #ddd;
    }
}

.tutorial-row {
    margin-top: 4px;
    padding-top: 3px;
    border-top: 1px solid #ffffff33;
    cursor: pointer;
    outline: none;

    &:hover,
    &:focus-visible {
        .hint-action {
            color: #a8d0f0;
        }
    }
}
</style>

<i18n>
{
    "zh": {
        "当前模式": "当前模式",
        "预览模式": "预览模式",
        "编辑模式": "编辑模式",
        "删除模式": "删除模式",
        "选中建筑": "选中建筑",
        "删除建筑": "删除建筑",
        "铺/涂地基": "铺/涂地基",
        "退出地基模式": "退出地基模式",
        "缩放": "缩放",
        "旋转": "旋转",
        "显示/隐藏列表": "显示/隐藏列表",
        "上下左右滚动": "上下左右滚动",
        "重置镜头": "重置镜头",
        "切换分类": "切换分类",
        "选建筑": "选建筑",
        "放置建筑": "放置建筑",
        "放置/堆叠建筑": "放置/堆叠建筑",
        "旋转 90°": "旋转 90°",
        "旋转/切形态": "旋转/切形态",
        "切换变形样式": "切换变形样式",
        "Tab": "Tab",
        "删除模式": "删除模式",
        "取消/收起": "取消/收起",
        "退出删除": "退出删除",
        "自由放置": "自由放置",
        "左键": "左键",
        "右键": "右键",
        "滚轮": "滚轮",
        "拖拽": "拖拽",
        "平移地图": "平移地图",
        "旋转视角": "旋转视角",
        "按住滚轮": "按住滚轮",
        "未绑定": "未绑定",
        "传送带高度": "传送带高度（{layer} 层）",
        "O": "O",
        "WASD": "WASD",
        "Q / E": "Q / E",
        "左右转向": "左右转向",
        "N": "N",
        "右键 / Esc": "右键 / Esc",
        "传送带倾斜度": "传送带倾斜度（{tilt}°）",
        "使用教程": "使用教程"
    },
    "en": {
        "当前模式": "Mode",
        "预览模式": "Preview",
        "编辑模式": "Edit",
        "删除模式": "Delete",
        "选中建筑": "Select building",
        "删除建筑": "Delete building",
        "铺/涂地基": "Paint/place foundation tile",
        "退出地基模式": "Exit foundation mode",
        "缩放": "Zoom",
        "旋转": "Rotate",
        "显示/隐藏列表": "Show/hide list",
        "上下左右滚动": "Pan view",
        "重置镜头": "Reset view",
        "切换分类": "Switch category",
        "选建筑": "Pick building",
        "放置建筑": "Place building",
        "放置/堆叠建筑": "Place / stack building",
        "旋转 90°": "Rotate 90°",
        "旋转/切形态": "Rotate / switch form",
        "切换变形样式": "Switch form",
        "Tab": "Tab",
        "取消/收起": "Cancel/collapse",
        "退出删除": "Exit delete",
        "自由放置": "Free placement",
        "左键": "Left click",
        "右键": "Right click",
        "滚轮": "Scroll wheel",
        "拖拽": "Drag",
        "平移地图": "Pan map",
        "旋转视角": "Orbit view",
        "按住滚轮": "Hold wheel",
        "未绑定": "Unbound",
        "传送带高度": "Belt height ({layer} layers)",
        "O": "O",
        "WASD": "WASD",
        "Q / E": "Q / E",
        "左右转向": "Turn left / right",
        "N": "N",
        "右键 / Esc": "Right click / Esc",
        "传送带倾斜度": "Belt tilt ({tilt}°)",
        "使用教程": "Tutorial"
    }
}
</i18n>
