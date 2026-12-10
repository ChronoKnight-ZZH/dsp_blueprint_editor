<template>
    <div class="container">
        <!-- 置顶设置栏：品牌 + 文件 / 编辑 / 视图 / 工具 / 窗口 / 帮助 -->
        <AppMenuBar
            brand="Blueprint Studio"
            :menus="workbenchMenus"
            @command="onMenuCommand"
        />

        <div class="wb-body">
            <!-- 左侧栏固定为资源管理器；用 v-show 保留目录树、草稿与滚动位置 -->
            <aside
                v-show="layout.left.visible"
                class="wb-side wb-side-left"
                :style="{ width: layout.left.width + 'px' }"
            >
                <ResourceExplorer
                    ref="resourceExplorer"
                    :active="layout.left.visible"
                    :get-blueprint-text="getBlueprintText"
                    :has-blueprint="hasBlueprint"
                    :blueprint-revision="blueprintRevision"
                    @open-blueprint="onResourceBlueprintOpen"
                />
                <div
                    class="wb-resizer wb-resizer-v"
                    :title="t('拖动调整宽度')"
                    @pointerdown="startResize('left', $event)"
                    @dblclick="resetSize('left')"
                ></div>
            </aside>

            <!-- 中间：3D 编辑视口；建筑面板已移到下方工作面板，帮助按钮相对本区域定位 -->
            <div class="wb-editor">
                <BlueprintEditor
                    ref="renderer"
                    v-model:selectedBuildingIndex="selectedBuildingIndex"
                    @update:selectedBuildingIndex="buildingFocused"
                    @click-empty="palette?.collapse()"
                />
                <!-- 有配方的建筑：游戏内风格的配方弹窗，替代底部面板里的属性详情 -->
                <BuildingRecipeWindow
                    v-if="recipeWindowBuilding !== null"
                    :building="recipeWindowBuilding"
                    @close="selectedBuildingIndex = null"
                />
                <ShortcutHint @open-tutorial="tutorialModal?.open()" />
            </div>

            <aside
                v-show="layout.right.visible"
                class="sidebar wb-side wb-side-right"
                :style="{ width: layout.right.width + 'px' }"
            >
                <!-- 吸顶：三个 tab 跟随侧栏滚动固定在顶部，不随内容滚走 -->
                <div class="tab-bar">
                    <div
                        class="info-tab tab"
                        :class="{ active: activeTab === 'info' }"
                        @click="activeTab = 'info'"
                    ></div>
                    <div
                        class="operations-tab tab"
                        :class="{ active: activeTab === 'operations' }"
                        @click="activeTab = 'operations'"
                    ></div>
                    <div
                        class="stats-tab tab"
                        :class="{ active: activeTab === 'stats' }"
                        @click="activeTab = 'stats'"
                    ></div>
                </div>
                <div class="sidebar-scroll">
            <div v-if="activeTab === 'info'" class="info-panel">
                <!-- 顶部：左侧字段区（图标布局 / 缩略图文字）+ 右侧缩略图卡片 + 下方作者 / 版本 / 新建属性 -->
                <section class="info-head">
                    <div class="info-fields">
                        <div class="info-field-row">
                            <div class="info-field">
                                <label for="iconLayout">{{
                                    t("图标布局")
                                }}</label>
                                <select
                                    id="iconLayout"
                                    :disabled="!data"
                                    v-model="iconLayout"
                                >
                                    <option
                                        v-for="[id, s] of allIconLayouts"
                                        :key="id"
                                        :value="id"
                                    >
                                        {{ s }}
                                    </option>
                                </select>
                            </div>
                        </div>
                        <div class="info-field-row">
                            <div class="info-field">
                                <label for="shortDesc">{{
                                    t("缩略图文字")
                                }}</label>
                                <input
                                    type="text"
                                    id="shortDesc"
                                    :disabled="!data"
                                    :value="data?.header.shortDesc"
                                    @input="e => data!.header.shortDesc = (e.target as HTMLInputElement).value"
                                />
                            </div>
                        </div>
                    </div>
                    <!-- 缩略图卡片：底图是游戏里的蓝图网格，图标叠在中间，文字压在底部 -->
                    <div class="info-thumb-col">
                        <div class="info-thumb">
                            <BlueprintIcon
                                bare
                                class="info-thumb-icon"
                                :layout-id="iconLayout"
                                :icons="data?.header.icons"
                                editable
                                @edit="editHeaderIcon"
                            />
                            <div
                                class="info-thumb-caption"
                                :title="data?.header.shortDesc"
                            >
                                {{ data?.header.shortDesc }}
                            </div>
                        </div>
                    </div>
                    <div class="info-meta-row">
                        <div class="info-field">
                            <label for="author">{{ t("作者") }}</label>
                            <input
                                type="text"
                                id="author"
                                :disabled="!data"
                                :value="data?.header.author"
                                @input="e => data!.header.author = (e.target as HTMLInputElement).value"
                            />
                        </div>
                        <div class="info-field">
                            <label for="bpVersion">{{ t("版本") }}</label>
                            <input
                                type="text"
                                id="bpVersion"
                                :disabled="!data"
                                :value="data?.header.blueprintVersion"
                                @input="e => data!.header.blueprintVersion = (e.target as HTMLInputElement).value"
                            />
                        </div>
                        <button
                            type="button"
                            class="prop-add"
                            :title="t('新建属性')"
                            :disabled="!data"
                            @click="addProperty"
                        >
                            {{ t("新建属性") }}
                        </button>
                    </div>
                    <IconPickerModal
                        ref="iconPickerModal"
                        @select="setHeaderIcon"
                    />
                </section>
                <section v-if="data" class="info-props">
                    <div class="properties-list">
                        <div
                            v-for="(p, i) in propertyPairs"
                            :key="i"
                            class="property-item"
                        >
                            <div class="property-name-row">
                                <div class="prop-tag">
                                    <input
                                        type="text"
                                        class="prop-name"
                                        :value="p.name"
                                        :placeholder="t('新属性')"
                                        @input="e => updateProperty(i, 'name', (e.target as HTMLInputElement).value)"
                                    />
                                </div>
                                <button
                                    type="button"
                                    class="prop-del"
                                    :title="t('删除属性')"
                                    @click="removeProperty(i)"
                                >
                                    ×
                                </button>
                            </div>
                            <input
                                type="text"
                                class="prop-value"
                                :value="p.value"
                                :placeholder="t('属性内容')"
                                @input="e => updateProperty(i, 'value', (e.target as HTMLInputElement).value)"
                            />
                        </div>
                    </div>
                </section>
                <section class="info-section">
                    <div class="info-section-head">
                        <span class="info-section-title">{{
                            t("蓝图介绍")
                        }}</span>
                    </div>
                    <textarea
                        class="info-desc"
                        rows="2"
                        id="desc"
                        :disabled="!data"
                        :value="data?.header.desc"
                        @input="e => data!.header.desc = (e.target as HTMLInputElement).value"
                    ></textarea>
                </section>
                <section v-if="data" class="info-section">
                    <BuildingOverview
                        variant="sidebar"
                        @remove-by-item="removeBuildingsByItem"
                    />
                </section>
                <section class="info-section info-code">
                    <div class="info-section-head">
                        <span class="info-section-title">{{
                            t("代码分享")
                        }}</span>
                        <span class="info-section-meta">{{
                            t("{count} 字节", {
                                count: codeByteCountText,
                            })
                        }}</span>
                        <button
                            type="button"
                            class="info-action-btn"
                            @click="onModeButton"
                            :disabled="working"
                        >
                            {{
                                placement.appMode === "edit"
                                    ? t("保存")
                                    : t("编辑")
                            }}
                        </button>
                        <button
                            type="button"
                            class="info-action-btn"
                            @click="paste"
                            :disabled="working"
                        >
                            {{ t("粘贴") }}
                        </button>
                        <button
                            type="button"
                            class="info-copy"
                            @click="copy"
                            :disabled="working || !bpStr"
                        >
                            {{ t("复制") }}
                        </button>
                    </div>
                    <textarea
                        class="bp-code"
                        rows="3"
                        id="bp-str"
                        v-model="bpStrInput"
                        :placeholder="isDragOver ? t('拖拽文件到此处打开') : ''"
                        :class="{ 'drag-over': isDragOver }"
                        @copy="onCopy"
                        @cut="onCut"
                        @paste="onPaste"
                        @focus="encodeBp"
                        @change="onTextChange"
                        @dragover.prevent="onDragOver"
                        @dragleave.prevent="onDragLeave"
                        @drop.prevent="onDrop"
                    >
                    </textarea>
                    <div class="info-code-actions">
                        <button
                            type="button"
                            class="info-file-btn"
                            @click="parseBp('')"
                            :disabled="working"
                        >
                            {{ bpStr ? t("清空") : t("选择文件") }}
                            <input
                                v-if="!bpStr"
                                @change="onBpFile"
                                :disabled="working"
                                type="file"
                                accept=".txt,text/plain"
                                id="blueprint-file"
                            />
                        </button>
                        <a
                            v-if="bpStr && data"
                            class="button"
                            @click="prepareSave"
                            :href="bpUrl"
                            :download="data.header.shortDesc + '.txt'"
                        >
                            {{ t("保存文件") }}
                        </a>
                    </div>
                    <div class="error">{{ parseErrorMessage }}</div>
                </section>
                <section class="info-section info-meta">
                    <div class="info-meta-item">
                        <span class="info-meta-label">{{
                            t("创建版本号")
                        }}</span>
                        <span class="info-meta-value">{{
                            data?.header.gameVersion
                        }}</span>
                    </div>
                    <div class="info-meta-item">
                        <span class="info-meta-label">{{
                            t("创建时间")
                        }}</span>
                        <span class="info-meta-value">{{
                            data?.header.time.toLocaleString([], {
                                timeZone: "UTC",
                            })
                        }}</span>
                    </div>
                </section>
            </div>
            <div
                class="operations-panel"
                v-else-if="activeTab === 'operations'"
            >
                <ul class="operations">
                    <template v-if="data && commandQueue">
                        <li>
                            <button @click="replaceModal!.open()">
                                <img src="@/assets/icons/find_replace.svg" />
                                {{ t("批量替换") }}
                            </button>
                            <ReplaceModal
                                :blueprint="data"
                                ref="replaceModal"
                            />
                        </li>
                        <li>
                            <button
                                @click="commandQueue!.undo()"
                                :disabled="!commandQueue.canUndo()"
                            >
                                <img src="@/assets/icons/undo.svg" />
                                {{ t("撤销") }}
                            </button>
                        </li>
                        <li>
                            <button
                                @click="commandQueue!.redo()"
                                :disabled="!commandQueue.canRedo()"
                            >
                                <img src="@/assets/icons/redo.svg" />
                                {{ t("重做") }}
                            </button>
                        </li>
                    </template>
                    <div v-else class="empty-hint">{{ t("请先打开蓝图") }}</div>
                    <li class="input-settings-li">
                        <section class="input-settings">
                            <button
                                type="button"
                                class="advanced-toggle"
                                :class="{ open: inputSettingsOpen }"
                                @click="inputSettingsOpen = !inputSettingsOpen"
                            >
                                <span>{{ t("键鼠操作") }}</span>
                                <span
                                    class="switch-track decorative"
                                    :class="{ on: inputSettingsOpen }"
                                ></span>
                            </button>
                            <div
                                v-show="inputSettingsOpen"
                                class="input-settings-body"
                            >
                                <!-- 区域一：相机 / 地图。滚轮滚动固定是缩放，
                                     这里的「滚轮」一律指按住滚轮拖动（中键） -->
                                <div class="input-group">
                                    <div class="input-group-title">
                                        {{ t("相机 / 地图") }}
                                    </div>
                                    <div
                                        v-for="row in cameraRows"
                                        :key="row.action"
                                        class="input-row"
                                    >
                                        <span class="input-label">
                                            {{ t(row.label) }}
                                        </span>
                                        <select
                                            class="input-device"
                                            v-model="row.binding.device"
                                        >
                                            <option
                                                v-for="device in INPUT_DEVICES"
                                                :key="device"
                                                :value="device"
                                            >
                                                {{ t(deviceText[device]) }}
                                            </option>
                                        </select>
                                        <select
                                            class="input-modifier"
                                            v-model="row.binding.modifier"
                                        >
                                            <option
                                                v-for="modifier in INPUT_MODIFIERS"
                                                :key="modifier"
                                                :value="modifier"
                                            >
                                                {{ t(modifierText[modifier]) }}
                                            </option>
                                        </select>
                                    </div>
                                    <div
                                        v-if="inputConflict"
                                        class="settings-hint conflict"
                                    >
                                        {{
                                            t(
                                                "操作冲突：同一按键已绑定多个操作，请为其中一项添加修饰键"
                                            )
                                        }}
                                    </div>
                                    <!-- 视角灵敏度：乘在「每像素转角」上，只影响视角操作 -->
                                    <div class="sensitivity-row">
                                        <div class="sensitivity-head">
                                            <span class="input-label">
                                                {{ t("视角灵敏度") }}
                                            </span>
                                            <span class="sensitivity-value">{{
                                                rotateSpeedText
                                            }}</span>
                                        </div>
                                        <input
                                            type="range"
                                            :min="rotateSpeedMin"
                                            :max="rotateSpeedMax"
                                            :step="rotateSpeedStep"
                                            v-model.number="
                                                inputSettings.rotateSpeed
                                            "
                                        />
                                        <div class="slider-ticks">
                                            <span>{{ rotateSpeedMin }}×</span>
                                            <span>{{ rotateSpeedMax }}×</span>
                                        </div>
                                    </div>
                                    <div class="settings-hint">
                                        {{
                                            t(
                                                "滚轮滚动固定为缩放；「滚轮」指按住滚轮拖动"
                                            )
                                        }}
                                    </div>
                                </div>
                                <!-- 区域二：快捷操作（占位，后续把 R/X/N 等快捷键也纳入） -->
                                <div class="input-group">
                                    <div class="input-group-title">
                                        {{ t("快捷操作") }}
                                    </div>
                                    <div class="empty-hint">
                                        {{ t("暂无可设置操作") }}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    class="input-reset"
                                    @click="resetInputSettings"
                                >
                                    {{ t("恢复默认") }}
                                </button>
                            </div>
                        </section>
                    </li>
                    <li class="render-settings-li">
                        <section class="render-settings">
                            <button
                                type="button"
                                class="advanced-toggle"
                                :class="{ open: advancedOpen }"
                                @click="advancedOpen = !advancedOpen"
                            >
                                <span>{{ t("高级") }}</span>
                                <span
                                    class="switch-track decorative"
                                    :class="{ on: advancedOpen }"
                                ></span>
                            </button>
                            <div v-show="advancedOpen" class="advanced-body">
                                <div class="option-row">
                                    <span>{{ t("展示真实模型") }}</span>
                                    <label class="switch">
                                        <input
                                            type="checkbox"
                                            v-model="
                                                renderSettings.showRealModels
                                            "
                                            :disabled="packBusy"
                                        />
                                        <span class="switch-track"></span>
                                    </label>
                                </div>
                                <div class="option-row">
                                    <span>{{ t("开启贴图") }}</span>
                                    <label class="switch">
                                        <input
                                            type="checkbox"
                                            v-model="
                                                renderSettings.texturesEnabled
                                            "
                                            :disabled="packBusy"
                                        />
                                        <span class="switch-track"></span>
                                    </label>
                                </div>
                                <div
                                    class="channel-list"
                                    :class="{
                                        disabled:
                                            !renderSettings.texturesEnabled,
                                    }"
                                >
                                    <div
                                        v-for="channel in textureChannels"
                                        :key="channel.key"
                                        class="channel-row"
                                        :title="
                                            channel.unavailable
                                                ? t(
                                                      '当前素材包未提供该通道贴图'
                                                  )
                                                : undefined
                                        "
                                    >
                                        <span class="channel-name">
                                            {{ t(channel.label)
                                            }}<code>{{ channel.suffix }}</code>
                                        </span>
                                        <label class="switch">
                                            <input
                                                type="checkbox"
                                                v-model="
                                                    renderSettings.textures[
                                                        channel.key
                                                    ]
                                                "
                                                :disabled="
                                                    !renderSettings.texturesEnabled ||
                                                    packBusy
                                                "
                                            />
                                            <span class="switch-track"></span>
                                        </label>
                                    </div>
                                </div>
                                <div class="field-row">
                                    <label for="max-model-instances">{{
                                        t("渲染最大模型")
                                    }}</label>
                                    <input
                                        id="max-model-instances"
                                        type="text"
                                        :value="maxModelText"
                                        @change="commitMaxModel"
                                    />
                                </div>
                                <div class="slider-row">
                                    <input
                                        type="range"
                                        min="1"
                                        :max="limitSliderMax + 1"
                                        step="1"
                                        :value="limitSliderValue"
                                        @input="onLimitSliderInput"
                                    />
                                    <div class="slider-ticks">
                                        <span>1</span>
                                        <span>{{ t("无限") }}</span>
                                    </div>
                                </div>
                                <div
                                    class="settings-hint"
                                    :class="{ dirty: settingsDirty }"
                                >
                                    {{
                                        settingsDirty
                                            ? t(
                                                  "设置已修改，重新导入蓝图后生效"
                                              )
                                            : t("修改后需重新导入蓝图才能生效")
                                    }}
                                </div>
                                <div class="pack-block">
                                    <div class="option-row">
                                        <span>{{ t("离线模型包") }}</span>
                                        <span class="pack-status">{{
                                            packStatusText
                                        }}</span>
                                    </div>
                                    <div class="pack-actions">
                                        <button
                                            type="button"
                                            class="pack-action"
                                            :class="{
                                                'is-downloading': packBusy,
                                                'is-checking': packChecking,
                                            }"
                                            :disabled="packDisabled"
                                            @click="
                                                packBusy
                                                    ? cancelPackDownload()
                                                    : startPackDownload()
                                            "
                                        >
                                            <span
                                                v-if="
                                                    packBusy || packChecking
                                                "
                                                class="pack-action-fill"
                                                :style="
                                                    packChecking
                                                        ? undefined
                                                        : {
                                                              width:
                                                                  packPercent +
                                                                  '%',
                                                          }
                                                "
                                            ></span>
                                            <span class="pack-action-label">
                                                {{
                                                    packBusy
                                                        ? t("取消下载")
                                                        : packActionText
                                                }}
                                            </span>
                                        </button>
                                    </div>
                                    <div class="settings-hint">
                                        {{ packHint }}
                                    </div>
                                </div>
                            </div>
                        </section>
                    </li>
                    <!-- GitHub Token：放在设置面板末尾，不依赖是否已载入蓝图 -->
                    <li class="github-settings-li">
                        <GithubSettings />
                    </li>
                    <li style="margin-top: auto">
                        <div class="select-li">
                            <label for="select-language">
                                <img src="@/assets/icons/translate.svg" />
                                Languages
                            </label>
                            <select id="select-language" v-model="lang">
                                <option value="auto">
                                    {{ t("自动选择语言") }}
                                </option>
                                <option value="en">English</option>
                                <option value="zh">中文</option>
                            </select>
                        </div>
                    </li>
                </ul>
            </div>
            <div v-else-if="activeTab === 'stats'">
                <ProductionStats v-if="data" />
                <div v-else class="empty-hint">{{ t("请先打开蓝图") }}</div>
            </div>
            </div>
            <div
                class="wb-resizer wb-resizer-v wb-resizer-left"
                :title="t('拖动调整宽度')"
                @pointerdown="startResize('right', $event)"
                @dblclick="resetSize('right')"
            ></div>
            </aside>
        </div>

        <!-- 底部工作面板：整宽；左侧建筑面板（编辑模式），右侧建筑信息 / 设施概览 -->
        <section
            v-show="layout.bottom.visible"
            class="wb-panel"
            :style="{ height: layout.bottom.height + 'px' }"
        >
            <header class="wb-panel-head">
                <span class="wb-panel-title">{{ t("底部工作面板") }}</span>
                <span class="wb-panel-sub">{{
                    data
                        ? placement.appMode === "edit"
                            ? t("建筑面板")
                            : t("建筑信息")
                        : t("暂无内容")
                }}</span>
                <button
                    type="button"
                    class="wb-panel-close"
                    :title="t('隐藏底部面板')"
                    @click="layout.bottom.visible = false"
                >
                    ×
                </button>
            </header>
            <div class="wb-panel-body">
                <div class="wb-panel-main">
                    <BuildingPalette
                        v-if="data && placement.appMode === 'edit'"
                        ref="palette"
                        @import-photo="photoInput?.click()"
                        @open-rgba="rgbaOpen = true"
                    />
                    <div v-else class="wb-panel-empty">{{ t("暂无内容") }}</div>
                </div>
                <aside v-if="data" class="wb-panel-inspector">
                    <BuildingInfoPanel
                        v-if="
                            selectedBuilding !== null &&
                            !isSelectedRecipeBuilding
                        "
                        :building="selectedBuilding"
                    />
                    <BuildingOverview
                        v-else
                        @remove-by-item="removeBuildingsByItem"
                    />
                </aside>
            </div>
            <div
                class="wb-resizer wb-resizer-h"
                :title="t('拖动调整高度')"
                @pointerdown="startResize('bottom', $event)"
                @dblclick="resetSize('bottom')"
            ></div>
        </section>

        <AppStatusBar
            :left-visible="layout.left.visible"
            :right-visible="layout.right.visible"
            :bottom-visible="layout.bottom.visible"
            :blueprint-name="blueprintName"
            :building-count="buildingCount"
            :file-name="currentFileName"
            :version="version"
            :github-url="GITHUB_URL"
            :feedback-url="FEEDBACK_URL"
            @toggle-left="togglePanel('left')"
            @toggle-right="togglePanel('right')"
            @toggle-bottom="togglePanel('bottom')"
        />

        <!-- 文件 > 打开：与首页「选择文件」共用 onBpFile（含 .txt 校验与缓存） -->
        <input
            ref="openBlueprintInput"
            type="file"
            accept=".txt,text/plain"
            style="display: none"
            @change="onBpFile"
        />
        <input
            ref="photoInput"
            type="file"
            accept="image/*"
            style="display: none"
            @change="onPhotoFile"
        />
        <ReformColorDialog v-if="rgbaOpen" @close="rgbaOpen = false" />
        <TutorialModal ref="tutorialModal" />
        <AboutDialog
            v-model:open="aboutOpen"
            :version="version"
            :github-url="GITHUB_URL"
            :feedback-url="FEEDBACK_URL"
        />
    </div>
</template>

<script setup lang="ts">
import {
    computed,
    defineAsyncComponent,
    onMounted,
    onUnmounted,
    provide,
    reactive,
    ref,
    shallowReactive,
    shallowRef,
    watch,
    watchEffect,
} from "vue";
import { useI18n } from "vue-i18n";
import { BlueprintData, fromStr, toStr } from "@/blueprint/parser";
import { createEmptyBlueprint } from "@/blueprint/create";
import { expandToGlobalCanvas } from "@/blueprint/globe";
import {
    version,
    rendererKey,
    buildingInfoKey,
    commandQueueKey,
} from "@/define";
import { BuildingInfo } from "./blueprint/buildingInfo";
import { RemoveBuildingsByItemCommand } from "./blueprint/removeBuilding";
import {
    usePlacement,
    resetToIdle,
    selectBuilding,
    selectFoundation,
    enterDeleteMode,
    rotateBuilding,
    cycleBuildingVariant,
    enterEditMode,
    exitEditMode,
    adjustBeltZ,
    adjustBeltTilt,
} from "./editor/placementState";
import { buildingCategories } from "./data/buildingCategories";
import { isBelt, isRecipeBuilding } from "./data/items";

import BuildingInfoPanel from "./components/BuildingInfoPanel.vue";
import BlueprintIcon from "./components/BlueprintIcon.vue";
import IconPickerModal from "./components/IconPickerModal.vue";
import ReplaceModal from "./components/ReplaceModal.vue";
import ProductionStats from "./components/ProductionStats.vue";
import ResourceExplorer from "./components/ResourceExplorer.vue";
import GithubSettings from "./components/GithubSettings.vue";
import { createIndexedDbCache } from "@/resources/blueprintCache";
import type { CachedBlueprintFile, OpenBlueprintPayload } from "@/resources/types";
import { CommandQueue } from "@/render/command";
import BuildingOverview from "./components/BuildingOverview.vue";
import BuildingPalette from "./components/BuildingPalette.vue";
import BuildingRecipeWindow from "./components/BuildingRecipeWindow.vue";
import ShortcutHint from "./components/ShortcutHint.vue";
import TutorialModal from "./components/TutorialModal.vue";
import ReformColorDialog from "./components/ReformColorDialog.vue";
import AppMenuBar from "./components/workbench/AppMenuBar.vue";
import AppStatusBar from "./components/workbench/AppStatusBar.vue";
import AboutDialog from "./components/workbench/AboutDialog.vue";
import type { MenuDefinition } from "./components/workbench/menuTypes";
import {
    layout,
    WORKBENCH_LIMITS,
    clampLayoutSize,
    persistLayout,
    resetLayout,
    togglePanel,
    type WorkbenchPanel,
} from "./editor/workbenchLayout";
import { applyLayoutMode } from "./editor/layoutMode";
import { photoToBlueprint } from "@/blueprint/reformImage";
import { useLang } from "./i18n";
import {
    renderSettings,
    persistRenderSettings,
    captureRenderSettings,
    getAppliedRenderSettings,
} from "@/render/renderSettings";
import { reapplyLoadedModelMaterials } from "@/models/glbLoader";
import type { TextureChannel } from "@/render/renderSettings";
import {
    INPUT_DEVICES,
    INPUT_MODIFIERS,
    ROTATE_SPEED_MAX,
    ROTATE_SPEED_MIN,
    ROTATE_SPEED_STEP,
    type CameraAction,
    type InputBinding,
    type InputDevice,
    type InputModifier,
} from "@/render/inputBindings";
import {
    inputBindings,
    inputSettings,
    hasBindingConflict,
    persistInputSettings,
    resetInputSettings,
} from "@/render/inputSettings";
// 仅用于类型标注，编译时擦除，不影响 defineAsyncComponent 的异步分包
import type BlueprintEditorImpl from "./components/BlueprintEditor.vue";
const BlueprintEditor = defineAsyncComponent(
    () =>
        import(
            /* webpackChunkName: "renderer" */ "./components/BlueprintEditor.vue"
        )
);

const { t } = useI18n();
const lang = useLang();

const renderer = ref<null | InstanceType<typeof BlueprintEditorImpl>>(null);
const replaceModal = ref<null | InstanceType<typeof ReplaceModal>>(null);
const iconPickerModal = ref<null | InstanceType<typeof IconPickerModal>>(null);
const tutorialModal =
    ref<null | InstanceType<typeof TutorialModal>>(null);
provide(rendererKey, renderer);

const bpStr = ref("");
const data = shallowRef(null as BlueprintData | null);

/**
 * 资源管理器对工作台暴露的文件命令。
 *
 * 侧栏用 v-show 隐藏时组件仍挂载，菜单与 Ctrl+S 因此照常可用；可用性直接
 * 复用组件内部的 `saveButtons` 矩阵，避免菜单与面板各写一份判断。
 */
interface ResourceExplorerApi {
    save(): void;
    saveAs(): void;
    download(): void;
    closeFolder(): void;
    clearCurrentFile(): void;
    canSave: boolean;
    canSaveAs: boolean;
    canDownload: boolean;
    hasFolder: boolean;
    currentFileName: string;
}
const resourceExplorer = ref<ResourceExplorerApi | null>(null);
/** 文件 > 打开用的隐藏 input：不依赖右侧栏当前 tab */
const openBlueprintInput = ref<HTMLInputElement | null>(null);
const aboutOpen = ref(false);

const GITHUB_URL = "https://github.com/ChronoKnight-ZZH/dsp_blueprint_editor";
const FEEDBACK_URL = "https://wj.qq.com/s2/27881383/xef3/";

// 布局改动立即落盘：三块区域的显隐与尺寸刷新后保持
watch(layout, () => persistLayout(), { deep: true });

const currentFileName = computed(
    () => resourceExplorer.value?.currentFileName ?? ""
);
const blueprintName = computed(
    () =>
        data.value?.header.shortDesc?.trim() ||
        currentFileName.value ||
        t("未打开蓝图")
);
const buildingCount = computed(() => {
    // 建筑增删只改 data.buildings 数组；借蓝图版本号触发重算
    void blueprintRevision.value;
    return data.value?.buildings.length ?? 0;
});

// ---------- 侧栏尺寸拖拽 ----------

let resizePanel: WorkbenchPanel | null = null;
let resizeOrigin = 0;
let resizeStartSize = 0;

function startResize(panel: WorkbenchPanel, event: PointerEvent) {
    event.preventDefault();
    resizePanel = panel;
    resizeOrigin = panel === "bottom" ? event.clientY : event.clientX;
    resizeStartSize =
        panel === "bottom" ? layout.bottom.height : layout[panel].width;
    window.addEventListener("pointermove", onResizeMove);
    window.addEventListener("pointerup", stopResize, { once: true });
    document.body.classList.add("wb-resizing");
}

function onResizeMove(event: PointerEvent) {
    const panel = resizePanel;
    if (!panel) return;
    if (panel === "bottom") {
        // 面板贴在底部：指针往上拖 = 变高
        layout.bottom.height = clampLayoutSize(
            "bottom",
            resizeStartSize - (event.clientY - resizeOrigin),
            window.innerHeight
        );
        return;
    }
    // 右侧栏在右边：指针往左拖 = 变宽
    const delta =
        panel === "right"
            ? resizeOrigin - event.clientX
            : event.clientX - resizeOrigin;
    layout[panel].width = clampLayoutSize(panel, resizeStartSize + delta);
}

function stopResize() {
    resizePanel = null;
    window.removeEventListener("pointermove", onResizeMove);
    document.body.classList.remove("wb-resizing");
}

function resetSize(panel: WorkbenchPanel) {
    if (panel === "bottom") layout.bottom.height = WORKBENCH_LIMITS.bottom.default;
    else layout[panel].width = WORKBENCH_LIMITS[panel].default;
}

onUnmounted(stopResize);

const activeTab = ref<"info" | "operations" | "stats">("info");

// ---------- 键鼠操作设置 ----------

/**
 * 区域一「相机 / 地图」的两行绑定。
 *
 * `binding` 存的是响应式对象本身（不是拷贝），模板里的 `v-model` 才会写回
 * `inputBindings` 并触发下面的持久化 watch。
 */
const cameraRows: {
    action: CameraAction;
    label: string;
    binding: InputBinding;
}[] = [
    { action: "pan", label: "拖动操作", binding: inputBindings.pan },
    { action: "rotate", label: "视角操作", binding: inputBindings.rotate },
];

/** 输入选项文案；「滚轮」= 按住滚轮拖动（滚轮滚动固定是缩放） */
const deviceText: Record<InputDevice, string> = {
    none: "不绑定",
    left: "左键",
    wheel: "滚轮",
    right: "右键",
};

/** 修饰键选项文案 */
const modifierText: Record<InputModifier, string> = {
    none: "无",
    ctrl: "Ctrl",
    shift: "Shift",
    alt: "Alt",
};

/**
 * 视角操作灵敏度：滑条范围与步进取自 `inputBindings` 的常量，
 * 避免 UI 与 `clampRotateSpeed()` 的夹取范围各写一份而漂移。
 */
const rotateSpeedMin = ROTATE_SPEED_MIN;
const rotateSpeedMax = ROTATE_SPEED_MAX;
const rotateSpeedStep = ROTATE_SPEED_STEP;

/** 倍率文案（1 位小数，避免 1.2000000000000002 这类浮点尾巴） */
const rotateSpeedText = computed(() => `${inputSettings.rotateSpeed.toFixed(1)}×`);

/** 两个动作撞在同一「按键 + 修饰键」上 → 提示用户加修饰键 */
const inputConflict = computed(() => hasBindingConflict());

// 键鼠设置：改动立即写入 localStorage，且对相机立即生效（无需重新导入蓝图）
watch(inputSettings, () => persistInputSettings(), { deep: true });

// 键鼠操作面板折叠状态（与「高级」一致，默认收起）
const inputSettingsOpen = ref(false);

// ---------- 渲染高级设置 ----------
const advancedOpen = ref(false);
const settingsDirty = ref(false);

const textureChannels: {
    key: TextureChannel;
    suffix: string;
    label: string;
    unavailable?: boolean;
}[] = [
    { key: "albedo", suffix: "-a", label: "反照率" },
    { key: "normal", suffix: "-n", label: "法线" },
    { key: "spec", suffix: "-s", label: "高光/粗糙" },
    { key: "emissive", suffix: "-e", label: "自发光" },
    { key: "effect", suffix: "-eff", label: "特效", unavailable: true },
    { key: "dirt", suffix: "-dirt", label: "污渍", unavailable: true },
    { key: "glass", suffix: "-glass", label: "玻璃", unavailable: true },
];

/** 滑动条数值上限；再往右那一档代表「无限」 */
const limitSliderMax = 2048;

const limitSliderValue = computed(() => {
    const limit = renderSettings.maxInstancesPerModel;
    if (!Number.isFinite(limit)) return limitSliderMax + 1;
    return Math.min(limitSliderMax, Math.max(1, Math.round(limit)));
});

const maxModelText = computed(() =>
    Number.isFinite(renderSettings.maxInstancesPerModel)
        ? String(renderSettings.maxInstancesPerModel)
        : t("无限")
);

const parseLimitText = (text: string): number => {
    const normalized = text.trim().toLowerCase();
    if (
        normalized === "无限" ||
        normalized === "∞" ||
        normalized === "inf" ||
        normalized === "infinite" ||
        normalized === "infinity"
    )
        return Infinity;
    const value = Number(normalized);
    // 非法输入：保持原值
    if (normalized === "" || !Number.isFinite(value))
        return renderSettings.maxInstancesPerModel;
    return Math.max(1, Math.floor(value));
};

const onLimitSliderInput = (e: Event) => {
    const value = Number((e.target as HTMLInputElement).value);
    renderSettings.maxInstancesPerModel =
        value > limitSliderMax ? Infinity : value;
};

const commitMaxModel = (e: Event) => {
    const input = e.target as HTMLInputElement;
    renderSettings.maxInstancesPerModel = parseLimitText(input.value);
    // 输入不合法时回显当前值（无限显示为「无限」）
    input.value = Number.isFinite(renderSettings.maxInstancesPerModel)
        ? String(renderSettings.maxInstancesPerModel)
        : t("无限");
};

// 设置变化后立即写入 sessionStorage，并提示「需重新导入蓝图」
watch(
    renderSettings,
    () => {
        persistRenderSettings();
        settingsDirty.value = true;
    },
    { deep: true }
);

// ---------- 离线模型包（可选资源的一次性持久化） ----------

/**
 * 模型是懒加载的：只有真的出现在蓝图里的才会下载。用户若想「断网也能翻任意
 * 蓝图」，就要把全部模型（73 个、约 128 MB）预先存到本地——这份成本必须由
 * 用户主动点击才承担，所以入口是「高级」里的一个按钮，不做启动时预取。
 *
 * 落盘位置见 `@/models/modelCache`（Cache Storage，键是带内容哈希的 URL），
 * 下载流程见 `@/models/modelPack`。
 */
type PackState =
    | "idle"
    | "checking"
    | "downloading"
    | "complete"
    | "partial"
    | "unsupported"
    | "error";

const packState = ref<PackState>("idle");
/** 离线包总文件数（磁盘上真实存在的 GLB 数） */
const packTotal = ref(0);
/** 已经在本地缓存里的文件数 */
const packCached = ref(0);
/** 本次下载已完成的文件数 */
const packDone = ref(0);
/** 本次下载已接收的字节数 */
const packBytes = ref(0);
/** 尚未缓存模型的总字节数；null = 构建期清单不可用 */
const packMissingBytes = ref<number | null>(null);
const packError = ref("");
/** 本地持久化是否被构建配置（config/persistence.config.js）关闭：与「浏览器不支持」分开提示 */
const packPersistenceOff = ref(false);
/** 进行中的下载；null = 空闲 */
let packAbort: AbortController | null = null;

/** 下载期间禁止改动渲染设置（避免一半模型走新设置、一半走旧设置） */
const packBusy = computed(() => packState.value === "downloading");
const packChecking = computed(() => packState.value === "checking");
const packDisabled = computed(
    () => packState.value === "checking" || packState.value === "unsupported"
);

const packPercent = computed(() => {
    if (packTotal.value <= 0) return 0;
    return Math.min(
        100,
        Math.round((packDone.value / packTotal.value) * 100)
    );
});

const formatSize = (bytes: number): string => {
    if (bytes <= 0) return "0 KB";
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const packStatusText = computed(() => {
    switch (packState.value) {
        case "unsupported":
            // 「持久化开关被关掉」和「浏览器不支持」是两回事，提示要能区分
            return packPersistenceOff.value ? t("已关闭") : t("不支持");
        case "checking":
            return t("检查中…");
        case "downloading":
            return `${t("下载中")} ${packPercent.value}%`;
        case "error":
            return t("下载失败");
        case "complete":
            return `${t("已下载")} ${packCached.value}/${packTotal.value}`;
        case "partial":
            return `${packCached.value}/${packTotal.value}`;
        default:
            // 还没检查过（面板没展开过）时不显示 0/0，避免误导
            return packTotal.value > 0
                ? `${packCached.value}/${packTotal.value}`
                : "";
    }
});

const packActionText = computed(() => {
    switch (packState.value) {
        case "complete":
            return t("已是离线状态");
        case "partial":
            return `${t("继续下载")}（${packCached.value}/${packTotal.value}）`;
        case "error":
            return t("重试下载");
        case "checking":
            return t("检查中…");
        case "unsupported":
            return t("下载全部模型");
        default:
            return packTotal.value > 0
                ? `${t("下载全部模型")}（${packTotal.value}）`
                : t("下载全部模型");
    }
});

const packHint = computed(() => {
    const missingSize =
        packMissingBytes.value !== null && packMissingBytes.value > 0
            ? `${t("待下载")} ${formatSize(packMissingBytes.value)}`
            : "";
    switch (packState.value) {
        case "unsupported":
            return packPersistenceOff.value
                ? t("本地持久化已在构建配置中关闭，模型仍可在联网时加载")
                : t("当前浏览器不支持本地缓存，模型仍可在联网时加载");
        case "checking":
            return t("正在检查本地已缓存的模型…");
        case "downloading":
            return `${packDone.value}/${packTotal.value} · ${formatSize(
                packBytes.value
            )}/${formatSize(packMissingBytes.value!)} · ${t("下载完成前无法切换渲染设置")}`;
        case "error":
            return `${t("下载失败")}：${packError.value}`;
        case "complete":
            return t("已缓存到本地，断网也能查看这些模型");
        case "partial":
            return missingSize !== ""
                ? missingSize
                : t("可选：下载模型到本地");
        default:
            return missingSize !== ""
                ? missingSize
                : t("可选：下载模型到本地");
    }
});

function loadPackModule(): Promise<typeof import("@/models/modelPack")> {
    return import(
        /* webpackChunkName: "model-pack" */ "@/models/modelPack"
    );
}

function isAbortError(error: unknown): boolean {
    return (error as { name?: unknown } | null)?.name === "AbortError";
}

/** 只统计，不下载：刷新「已缓存多少」 */
const refreshPackState = async (): Promise<void> => {
    if (packState.value === "downloading") return;
    packState.value = "checking";
    try {
        const pack = await loadPackModule();
        packPersistenceOff.value = !pack.isPersistenceEnabled();
        if (!pack.isPackSupported()) {
            packState.value = "unsupported";
            return;
        }
        const status = await pack.inspectPack();
        packTotal.value = status.total;
        packCached.value = status.cached;
        packMissingBytes.value = status.missingBytes;
        packDone.value = status.cached;
        packBytes.value = 0;
        if (status.total > 0 && status.cached >= status.total)
            packState.value = "complete";
        else if (status.cached > 0) packState.value = "partial";
        else packState.value = "idle";
    } catch (e) {
        packState.value = "error";
        packError.value = e instanceof Error ? e.message : String(e);
    }
};

const startPackDownload = async (): Promise<void> => {
    if (packState.value === "downloading") return;
    packError.value = "";
    // 先切到「检查中」：清点缓存可能耗时，进度条会以不确定动画立即反馈
    packState.value = "checking";
    try {
        const pack = await loadPackModule();
        packPersistenceOff.value = !pack.isPersistenceEnabled();
        if (!pack.isPackSupported()) {
            packState.value = "unsupported";
            return;
        }
        const status = await pack.inspectPack();
        packTotal.value = status.total;
        packCached.value = status.cached;
        packMissingBytes.value = status.missingBytes;
        packDone.value = status.cached;
        packBytes.value = 0;
        if (status.missing === 0 && status.total > 0) {
            packState.value = "complete";
            return;
        }

        packAbort = new AbortController();
        packState.value = "downloading";
        await pack.downloadPack({
            signal: packAbort.signal,
            onProgress: (progress) => {
                packDone.value = status.cached + progress.completed;
                packBytes.value = progress.bytes;
            },
        });
        packCached.value = packDone.value;
        packMissingBytes.value = 0;
        packState.value = "complete";
        // 之前加载失败（网络抖动等）的模型现在本地有了：清掉负缓存，
        // 下次重建场景 / 重新导入蓝图就能用上
        void import("@/models/glbLoader").then((glb) => glb.resetGlbFailure());
    } catch (e) {
        if (isAbortError(e)) {
            // 取消：已完成的文件保留（下次点是续传），半成品不落盘
            packCached.value = packDone.value;
            // 已下载部分的组成未知，不再展示可能过期的剩余大小
            packMissingBytes.value = null;
            packState.value =
                packCached.value >= packTotal.value && packTotal.value > 0
                    ? "complete"
                    : "partial";
        } else {
            packState.value = "error";
            packMissingBytes.value = null;
            packError.value = e instanceof Error ? e.message : String(e);
        }
    } finally {
        packAbort = null;
    }
};

const cancelPackDownload = (): void => {
    packAbort?.abort();
};

// 展开「高级」时才去数一遍本地缓存（不对首屏产生任何请求或耗时）
watch(advancedOpen, (open) => {
    if (open) void refreshPackState();
});

const working = ref(false);
const codeExpired = ref(false);
/** 蓝图每次被编辑自增，资源管理器据此追踪未保存草稿 */
const blueprintRevision = ref(0);
const parseErrorMessage = ref("");
const selectedBuildingIndex = ref(null as number | null);

const commandQueue = computed(() => {
    if (data.value === null) return null;
    return new CommandQueue(data.value);
});
provide(commandQueueKey, commandQueue);

// ---------- 顶部菜单：命令与勾选状态 ----------

/** 文件 > 打开：复用隐藏 input 的 change 处理器，.txt 校验与最近文件缓存不重复 */
function openBlueprintFile() {
    openBlueprintInput.value?.click();
}

/** 文件 > 新建：与「编辑」按钮创建空蓝图的路径一致，并解除当前文件绑定 */
function newBlueprint() {
    parseBp(toStr(createEmptyBlueprint()));
    resourceExplorer.value?.clearCurrentFile();
}

function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.();
}

/**
 * 菜单项按「当前蓝图 / 当前文件 / 撤销栈 / 侧栏状态」实时算可用性。
 * 勾选状态（✓）用于窗口菜单的侧栏显隐和视图菜单的当前语言。
 */
const workbenchMenus = computed<MenuDefinition[]>(() => {
    const explorer = resourceExplorer.value;
    const queue = commandQueue.value;
    return [
        {
            id: "file",
            label: t("文件"),
            items: [
                {
                    id: "file.save",
                    label: t("保存"),
                    shortcut: "Ctrl+S",
                    disabled: !explorer?.canSave,
                },
                { id: "file.new", label: t("新建"), shortcut: "Ctrl+N" },
                { id: "file.open", label: t("打开"), shortcut: "Ctrl+O" },
                {
                    id: "file.saveAs",
                    label: t("另存为"),
                    shortcut: "Ctrl+Shift+S",
                    disabled: !explorer?.canSaveAs,
                },
                {
                    id: "file.export",
                    label: t("导出"),
                    disabled: !explorer?.canDownload,
                },
                { separator: true },
                {
                    id: "file.closeFolder",
                    label: t("关闭文件夹"),
                    disabled: !explorer?.hasFolder,
                },
            ],
        },
        {
            id: "edit",
            label: t("编辑"),
            items: [
                {
                    id: "edit.undo",
                    label: t("撤销"),
                    shortcut: "Ctrl+Z",
                    disabled: !queue?.canUndo(),
                },
                {
                    id: "edit.redo",
                    label: t("重做"),
                    shortcut: "Ctrl+Y",
                    disabled: !queue?.canRedo(),
                },
            ],
        },
        {
            id: "view",
            label: t("视图"),
            items: [
                { id: "view.resetLayout", label: t("重置布局") },
                { id: "view.fullscreen", label: t("切换全屏") },
                { separator: true },
                { id: "view.legacyLayout", label: t("返回旧页面") },
                { separator: true },
                { header: true, label: t("语言") },
                {
                    id: "view.lang.auto",
                    label: t("自动选择语言"),
                    checked: lang.value === "auto",
                },
                {
                    id: "view.lang.zh",
                    label: "中文",
                    checked: lang.value === "zh",
                },
                {
                    id: "view.lang.en",
                    label: "English",
                    checked: lang.value === "en",
                },
            ],
        },
        {
            id: "tools",
            label: t("工具"),
            items: [{ id: "tools.none", label: t("无"), disabled: true }],
        },
        {
            id: "window",
            label: t("窗口"),
            items: [
                {
                    id: "window.left",
                    label: t("左侧边栏"),
                    shortcut: "Ctrl+B",
                    checked: layout.left.visible,
                },
                {
                    id: "window.right",
                    label: t("右侧边栏"),
                    shortcut: "Ctrl+Alt+B",
                    checked: layout.right.visible,
                },
                {
                    id: "window.bottom",
                    label: t("底部面板"),
                    shortcut: "Ctrl+J",
                    checked: layout.bottom.visible,
                },
                { separator: true },
                { id: "window.resetLayout", label: t("重置布局") },
            ],
        },
        {
            id: "help",
            label: t("帮助"),
            items: [
                { id: "help.about", label: t("关于") },
                { id: "help.version", label: t("版本") },
                { id: "help.guide", label: t("帮助") },
                { separator: true },
                { id: "help.github", label: "GitHub" },
                { id: "help.feedback", label: t("反馈") },
            ],
        },
    ];
});

function onMenuCommand(id: string) {
    switch (id) {
        case "file.save":
            resourceExplorer.value?.save();
            break;
        case "file.new":
            newBlueprint();
            break;
        case "file.open":
            openBlueprintFile();
            break;
        case "file.saveAs":
            resourceExplorer.value?.saveAs();
            break;
        case "file.export":
            resourceExplorer.value?.download();
            break;
        case "file.closeFolder":
            resourceExplorer.value?.closeFolder();
            break;
        case "edit.undo":
            commandQueue.value?.undo();
            break;
        case "edit.redo":
            commandQueue.value?.redo();
            break;
        case "view.resetLayout":
        case "window.resetLayout":
            resetLayout();
            break;
        case "view.fullscreen":
            toggleFullscreen();
            break;
        case "view.legacyLayout":
            // 旧布局整壳另存于 src/legacy，写入开关后整页刷新由 main.ts 分流
            applyLayoutMode("legacy");
            break;
        case "view.lang.auto":
            lang.value = "auto";
            break;
        case "view.lang.zh":
            lang.value = "zh";
            break;
        case "view.lang.en":
            lang.value = "en";
            break;
        case "window.left":
            togglePanel("left");
            break;
        case "window.right":
            togglePanel("right");
            break;
        case "window.bottom":
            togglePanel("bottom");
            break;
        case "help.about":
        case "help.version":
            aboutOpen.value = true;
            break;
        case "help.guide":
            tutorialModal.value?.open();
            break;
        case "help.github":
            window.open(GITHUB_URL, "_blank", "noopener,noreferrer");
            break;
        case "help.feedback":
            window.open(FEEDBACK_URL, "_blank", "noopener,noreferrer");
            break;
        default:
            break;
    }
}

watchEffect((onCleanup) => {
    if (commandQueue.value) {
        // 非 silent 命令（几何/拓扑变更）与 silent 命令（纯数据变更）都应标记蓝图代码过期
        const stopWatch = watch(
            commandQueue.value.stateVersion,
            () => (codeExpired.value = true)
        );
        onCleanup(stopWatch);
    }
});

const buildingFocused = (index: number | null) => {
    // 有配方的建筑改用配方弹窗展示详情，不再自动展开底部信息面板
    if (index !== null) {
        const b = data.value?.buildings[index];
        if (
            b !== undefined &&
            (isRecipeBuilding(b.itemId) || b.recipeId > 0)
        )
            return;
    }
    // 其余建筑选中时展开底部工作面板；取消选择不主动收起
    if (index === null) return;
    layout.bottom.visible = true;
};

// 右键列表图标：一键剔除全部同 itemId 建筑（支持撤销/重做）
const removeBuildingsByItem = (itemId: number) => {
    const queue = commandQueue.value;
    if (!queue) return;
    queue.push(new RemoveBuildingsByItemCommand(itemId, queue.data));
    selectedBuildingIndex.value = null;
};

const selectedBuilding = computed(() => {
    if (data.value === null || selectedBuildingIndex.value === null)
        return null;
    return data.value.buildings[selectedBuildingIndex.value];
});
/** 有配方的建筑由游戏风格弹窗展示，底部巡检栏改为设施概览，避免同一份属性出现两次 */
const isSelectedRecipeBuilding = computed(() => {
    const b = selectedBuilding.value;
    return (
        b !== null && (isRecipeBuilding(b.itemId) || b.recipeId > 0)
    );
});
const recipeWindowBuilding = computed(() => {
    const b = selectedBuilding.value;
    if (b === null || !(isRecipeBuilding(b.itemId) || b.recipeId > 0))
        return null;
    return b;
});
const buildingInfo = computed(() => {
    if (data.value === null) return null;
    // 拓扑类命令（铺传送带 / 架分拣器 / 增删建筑）后重建邻接表：
    // data 是 shallowRef，命令原地改 buildings 数组不会触发 computed 重算，
    // 依赖 execVersion 才能让侧栏（分流器面板等）的邻接关系与 3D 场景同步刷新。
    commandQueue.value?.execVersion.value;
    return new BuildingInfo(data.value.buildings);
});
provide(buildingInfoKey, buildingInfo);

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
const iconLayout = computed<number>({
    get() {
        return data.value?.header.layout ?? 0;
    },
    set(v) {
        data.value!.header.layout = v;
    },
});

const editingIconSlot = ref<number | null>(null);
const editHeaderIcon = (index: number) => {
    if (!data.value) return;
    editingIconSlot.value = index;
    iconPickerModal.value?.open();
};
const setHeaderIcon = (iconId: number) => {
    if (data.value && editingIconSlot.value !== null)
        data.value.header.icons[editingIconSlot.value] = iconId;
    editingIconSlot.value = null;
};

/** 将 properties 原始字符串解析为 [{ name, value }] 列表 */
const propertyPairs = computed<{ name: string; value: string }[]>(() => {
    const raw = data.value?.header.properties ?? "";
    if (!raw) return [];
    return raw
        .split(";")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .map((s) => {
            const idx = s.indexOf(":");
            if (idx < 0) return { name: s, value: "" };
            return { name: s.substring(0, idx), value: s.substring(idx + 1) };
        });
});

const rebuildProperties = (pairs: { name: string; value: string }[]) => {
    data.value!.header.properties = pairs
        .map((p) => `${p.name}:${p.value};`)
        .join("");
};

const updateProperty = (
    index: number,
    field: "name" | "value",
    val: string
) => {
    const pairs = propertyPairs.value.map((p) => ({ ...p }));
    pairs[index][field] = val;
    rebuildProperties(pairs);
};

const addProperty = () => {
    const pairs = [...propertyPairs.value, { name: "", value: "" }];
    rebuildProperties(pairs);
};

const removeProperty = (index: number) => {
    const pairs = propertyPairs.value.filter((_, i) => i !== index);
    rebuildProperties(pairs);
};

const encodeBp = () => {
    if (!codeExpired.value || !data.value) return;
    bpStr.value = toStr(data.value);
    codeExpired.value = false;
};
const bpStrLatest = () => {
    encodeBp();
    return bpStr.value;
};

const bpStrInput = ref("");
const bpStrDisplay = () => {
    if (codeExpired.value) return "BLUEPRINT:...";
    const len = bpStr.value.length;
    if (len < 1000) return bpStr.value;
    return (
        bpStr.value.substring(0, 400) +
        "\n...\n" +
        bpStr.value.substring(len - 400, len)
    );
};
watchEffect(() => {
    bpStrInput.value = bpStrDisplay();
});

/**
 * 「代码分享」显示的代码字节数。
 *
 * 蓝图代码是 gzip + base64，长度只能靠序列化测出来。这里单独序列化一次量长度，
 * **不写回 bpStr / codeExpired** —— 那两个是代码框的显示状态，顺手改掉会让
 * 「过期占位」提前消失、正在编辑的输入被冲掉。
 *
 * 序列化要跑一遍整张蓝图（gzip），所以放在 400ms 防抖里，
 * 且只在右侧信息页可见时才做。
 */
const codeByteCount = ref(0);
const codeByteCountText = computed(() => codeByteCount.value.toLocaleString());
let codeSizeTimer: number | null = null;

/**
 * 量一次当前分享出去的代码长度。
 *
 * 代码没过期时分享出去的就是 `bpStr` 原文（导入进来时游戏给的那串），
 * 直接量它即可；过期后（编辑过）要按当前数据重新序列化才是真实长度。
 * 判断放在防抖回调里做：此时所有 watcher 都已经跑完，`codeExpired` 才是最新值。
 */
const measureCodeSize = () => {
    const bp = data.value;
    if (!bp) {
        codeByteCount.value = 0;
        return;
    }
    if (!codeExpired.value) {
        codeByteCount.value = bpStr.value.length;
        return;
    }
    try {
        codeByteCount.value = toStr(bp).length;
    } catch {
        // 序列化失败（数据异常）时保留上一次的长度，不打断界面
    }
};

const scheduleCodeSize = () => {
    // 不在信息页时没人看这个数字，省掉一次序列化；切回来时会补测
    if (activeTab.value !== "info") return;
    if (codeSizeTimer !== null) window.clearTimeout(codeSizeTimer);
    codeSizeTimer = window.setTimeout(() => {
        codeSizeTimer = null;
        measureCodeSize();
    }, 400);
};

onUnmounted(() => {
    if (codeSizeTimer !== null) {
        window.clearTimeout(codeSizeTimer);
        codeSizeTimer = null;
    }
});

// 蓝图内容变了（载入新蓝图 / 任意命令 / 撤销重做）就重新算长度
watch(
    [
        () => commandQueue.value,
        () => commandQueue.value?.stateVersion.value,
    ],
    () => {
        if (!data.value) {
            codeByteCount.value = 0;
            return;
        }
        scheduleCodeSize();
    },
    { immediate: true }
);

// 切到信息页时补测一次：编辑期间可能停在别的标签页，测量被跳过
watch(activeTab, (tab) => {
    if (tab === "info" && codeExpired.value) scheduleCodeSize();
});

const bpUrl = ref("");
watchEffect(() => {
    if (codeExpired.value && bpUrl.value) {
        URL.revokeObjectURL(bpUrl.value);
        bpUrl.value = "";
    }
});
const prepareSave = () => {
    if (!bpUrl.value) {
        bpUrl.value = URL.createObjectURL(
            new Blob([bpStrLatest()], { type: "text/plain" })
        );
    }
};
onUnmounted(() => {
    if (bpUrl.value) {
        URL.revokeObjectURL(bpUrl.value);
        bpUrl.value = "";
    }
});

// 用于判断蓝图是否被替换（而非同一份重新粘贴）：
// 若建筑数量或末尾 33 字符（" + 32 位 MD5 校验）变化，则视为新蓝图，重置相机视角
let prevMd5Suffix = "";
let prevBuildingsCount = -1;

/**
 * 载入蓝图。`parsed` 为资源管理器的预解析结果，传了就跳过重复解析。
 * 返回是否成功：失败时保留当前 data / 主蓝图文本 / 3D 预览不动的既有行为。
 */
const parseBp = (s: string, parsed?: BlueprintData) => {
    // 加载新蓝图或清空时退出编辑模式，恢复预览
    if (placement.appMode === "edit") exitEditMode();
    const md5Suffix = s.length >= 33 ? s.slice(-33) : "";
    if (s) {
        try {
            data.value = shallowReactive(parsed ?? fromStr(s.trim()));
            data.value.header = reactive(data.value.header);
            parseErrorMessage.value = "";
            watch(data.value, () => {
                codeExpired.value = true;
                blueprintRevision.value++;
            });
            if (typeof gtag !== "undefined") {
                gtag("event", "bp_parse", {
                    bp_length: s.length,
                });
            }
        } catch (e) {
            parseErrorMessage.value = String(e);
            console.error(e);
            // 解析失败：不更新 prev 状态，也不重置相机
            selectedBuildingIndex.value = null;
            bpStr.value = s;
            codeExpired.value = false;
            return false;
        }
    } else {
        data.value = null;
        parseErrorMessage.value = "";
    }

    const newBuildingsCount = data.value?.buildings.length ?? 0;
    const blueprintChanged =
        md5Suffix !== prevMd5Suffix || newBuildingsCount !== prevBuildingsCount;
    prevMd5Suffix = md5Suffix;
    prevBuildingsCount = newBuildingsCount;

    selectedBuildingIndex.value = null;
    bpStr.value = s;
    codeExpired.value = false;
    // 导入蓝图：把面板设置固化为「已生效」快照，本次及之后的中途重建都按它渲染
    captureRenderSettings();
    // 设置只在导入时生效：模型已经加载过时不会自动重挂，这里显式重挂一次。
    // 编辑器重建路径不再每帧重挂（见 BlueprintEditor.vue 的 reapplyMaterials: false），
    // 否则每次删除/编辑都会把已编译的 program 打回未编译。
    reapplyLoadedModelMaterials(getAppliedRenderSettings());
    // 重新导入后场景已按最新设置重建，清掉「待生效」提示
    settingsDirty.value = false;
    if (blueprintChanged) {
        // 新蓝图：镜头自动对准建筑群；空蓝图 / 分布过散时回退默认视角。
        // 放在 captureRenderSettings 之后，确保 focusBlueprint 读到的场景已按最新设置构建。
        if (!renderer.value?.focusBlueprint()) renderer.value?.resetCamera();
    }
    return true;
};

/**
 * 注入给资源管理器的三个按钮：与「保存文件」下载同源。
 * 必须复用 `bpStrLatest()`（内部按 codeExpired 调 encodeBp → toStr），
 * 直接 `toStr(data.value)` 会绕过脏标记，保存内容可能与界面不一致。
 * 未载入蓝图或序列化失败时返回空串，按钮随之置灰。
 */
const getBlueprintText = (): string => {
    if (!data.value) return "";
    try {
        return bpStrLatest();
    } catch {
        return "";
    }
};

/** 轻量存在性判断：资源管理器用它算按钮状态，避免渲染期触发序列化 */
const hasBlueprint = (): boolean => data.value !== null;

/** 首页粘贴 / 导入写入的缓存；与资源管理器共用同一个 IndexedDB，实例分开也无妨 */
const importCache = createIndexedDbCache();

/**
 * 首页「文本粘贴 / 文件导入」成功后把蓝图写入 IndexedDB，
 * 让资源管理器的「最近打开的文件」能看到这次导入。
 * 文件名优先取缩略图文字（header.shortDesc），为空时用来源兜底名。
 */
const cacheImportedBlueprint = async (fallbackName: string): Promise<void> => {
    if (!data.value) return;
    let text = "";
    try {
        text = bpStrLatest();
    } catch {
        return;
    }
    if (!text) return;

    const desc = (data.value.header.shortDesc ?? "").trim();
    const name = desc || fallbackName;
    // 显示名保留缩略图文字原样；存储路径去掉分隔符，避免「另存为」把它当子目录
    const storageName = name.replace(/[\\/]/g, "_");
    const record: CachedBlueprintFile = {
        // 同名缩略图文字视为同一份导入，重复粘贴只刷新时间，不产生多条记录
        id: `local:import:${name}`,
        name,
        path: storageName,
        text,
        sourceType: "local",
        size: new TextEncoder().encode(text).byteLength,
        cachedAt: Date.now(),
        openedAt: Date.now(),
        dirName: t("导入"),
    };
    // 缓存失败只影响「最近打开」列表，不打断已完成的导入
    await importCache.put(record).catch(() => undefined);
};

/** 资源管理器打开成功后的回调：payload.parsed 已是解析结果，跳过重复解析 */
const onResourceBlueprintOpen = (payload: OpenBlueprintPayload) => {
    parseBp(payload.text, payload.parsed);
};

// 照片 → 地基蓝图
const rgbaOpen = ref(false);
const photoInput = ref<HTMLInputElement | null>(null);

const fromPhoto = async (file: File) => {
    working.value = true;
    try {
        const bp = await photoToBlueprint(file);
        parseBp(toStr(bp));
    } catch (err) {
        parseErrorMessage.value = t("照片解析失败") + ": " + String(err);
        console.error(err);
    } finally {
        working.value = false;
    }
};

const onPhotoFile = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ""; // 允许重复选择同一文件
    if (file) fromPhoto(file);
};

// 拖拽状态
const isDragOver = ref(false);

// 拖拽进入
const onDragOver = (e: DragEvent) => {
    isDragOver.value = true;
    if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
    }
};

// 拖拽离开
const onDragLeave = () => {
    isDragOver.value = false;
};

// 拖拽放下：读取文件内容并解析
const onDrop = async (e: DragEvent) => {
    isDragOver.value = false;
    if (!e.dataTransfer) return;

    const files = e.dataTransfer.files;
    if (files.length === 0) return;

    const file = files[0];
    // 限制文件类型：仅允许 .txt 或 text/plain
    const isTxt =
        file.name.toLowerCase().endsWith(".txt") || file.type === "text/plain";

    if (!isTxt) {
        parseErrorMessage.value = t("仅支持 .txt 文件");
        return;
    }

    working.value = true;
    try {
        if (parseBp(await file.text())) {
            void cacheImportedBlueprint(file.name);
        }
    } catch (err) {
        parseErrorMessage.value = String(err);
        console.error(err);
    } finally {
        working.value = false;
    }
};
const onBpFile = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    if (input.files && input.files[0]) {
        const file = input.files[0];
        // 限制文件类型：仅允许 .txt 或 text/plain
        const isTxt =
            file.name.toLowerCase().endsWith(".txt") ||
            file.type === "text/plain";

        if (!isTxt) {
            parseErrorMessage.value = t("仅支持 .txt 文件");
            input.value = "";
            return;
        }

        working.value = true;
        try {
            if (parseBp(await file.text())) {
                void cacheImportedBlueprint(file.name);
            }
        } catch (err) {
            parseErrorMessage.value = String(err);
            console.error(err);
        } finally {
            working.value = false;
        }
    }
    input.value = "";
};

const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", bpStrLatest());
};

const onCut = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", bpStrLatest());
    parseBp("");
};

const onTextChange = (e: Event) => {
    if (parseBp((e.target as HTMLTextAreaElement).value)) {
        void cacheImportedBlueprint(t("粘贴的蓝图"));
    }
};

const onPaste = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.preventDefault();
    (e.target as HTMLElement).blur();
    if (parseBp(e.clipboardData.getData("text/plain"))) {
        void cacheImportedBlueprint(t("粘贴的蓝图"));
    }
};

const copy = async () => {
    working.value = true;
    try {
        await navigator.clipboard.writeText(bpStrLatest());
    } catch {
        alert(t("复制粘贴不支持"));
    }
    working.value = false;
};

const paste = async () => {
    working.value = true;
    try {
        if (parseBp(await navigator.clipboard.readText())) {
            void cacheImportedBlueprint(t("粘贴的蓝图"));
        }
    } catch {
        alert(t("复制粘贴不支持"));
    }
    working.value = false;
};

const placement = usePlacement();

// 建筑面板已从视口浮层移入底部面板：进入编辑模式时自动展开，否则用户找不到建筑列表
watch(
    () => placement.appMode,
    (mode) => {
        if (mode === "edit") layout.bottom.visible = true;
    }
);

const hotkey = (event: KeyboardEvent) => {
    const isEdit = placement.appMode === "edit";

    if (event.isComposing) return;

    // 工作台快捷键：Ctrl+S / Ctrl+Shift+S / Ctrl+O / Ctrl+N / Ctrl+B / Ctrl+Alt+B / Ctrl+J。
    // 必须放在下面的 Ctrl+Z/Y 分支与「输入框内不触发」判断之前：
    // 保存/打开在文本域里也要生效，Ctrl+B / Ctrl+J 还要压掉浏览器默认行为。
    if (event.ctrlKey || event.metaKey) {
        if (event.code === "KeyS") {
            event.preventDefault();
            if (event.shiftKey) resourceExplorer.value?.saveAs();
            else resourceExplorer.value?.save();
            return;
        }
        if (event.code === "KeyO") {
            event.preventDefault();
            openBlueprintFile();
            return;
        }
        if (event.code === "KeyN") {
            event.preventDefault();
            newBlueprint();
            return;
        }
        if (event.code === "KeyJ") {
            event.preventDefault();
            togglePanel("bottom");
            return;
        }
        if (event.code === "KeyB" && !event.shiftKey) {
            event.preventDefault();
            togglePanel(event.altKey ? "right" : "left");
            return;
        }
    }
    // Track Shift for free placement
    // Shift：仅编辑模式
    if ((event.code === "ShiftLeft" || event.code === "ShiftRight") && isEdit) {
        if (placement.mode === "placing") placement.freePlacement = true;
    }

    // Ctrl+Z/Y
    if (event.ctrlKey && !event.altKey) {
        if (event.code === "KeyZ") {
            if (event.shiftKey) commandQueue.value?.redo();
            else commandQueue.value?.undo();
        } else if (event.code === "KeyY" && !event.shiftKey) {
            commandQueue.value?.redo();
        }
        return;
    }

    // Esc：仅编辑模式，分层
    if (event.code === "Escape") {
        if (!isEdit) return;
        if (placement.mode !== "idle") resetToIdle();
        else palette.value?.collapse();
        return;
    }

    // 编辑模式专属
    // X：进入删除模式
    if (event.code === "KeyX" && isEdit) {
        enterDeleteMode();
        return;
    }
    // Tab：切换变形样式（四向分流器 38/39/40 三种形态），仅放置模式下生效，
    // 并且要吃掉默认的焦点切换行为（3D 画布不应被 Tab 移走焦点）
    if (event.code === "Tab" && isEdit && placement.mode === "placing") {
        event.preventDefault();
        cycleBuildingVariant();
        return;
    }
    // R：传送带切换路径走法，其他建筑旋转 90°（仅在放置模式）
    if (event.code === "KeyR" && isEdit && placement.mode === "placing") {
        if (
            placement.selectedItemId !== null &&
            isBelt(placement.selectedItemId)
        )
            renderer.value?.cycleBeltPathMode();
        else rotateBuilding();
        return;
    }
    // 1-9：切换分类并展开建筑列表（面板收起时先拉起来，否则按键看起来没反应）
    if (event.code >= "Digit1" && event.code <= "Digit9" && isEdit) {
        const cat = parseInt(event.code.slice(5));
        placement.categoryIndex = cat;
        layout.bottom.visible = true;
        palette.value?.expand();
        if (placement.mode === "deleting") resetToIdle();
        return;
    }
    // F1-F12：选中建筑并呼唤出建筑列表（删除模式下忽略，避免静默切回放置模式）
    if (event.code.startsWith("F") && isEdit && placement.mode !== "deleting") {
        event.preventDefault();
        const fn = parseInt(event.code.slice(1));
        if (fn >= 1 && fn <= 12) {
            const cat = buildingCategories.find(
                (c) => c.key === placement.categoryIndex
            );
            if (cat && fn <= cat.buildings.length) {
                const b = cat.buildings[fn - 1];
                if (!b.disabled) {
                    if (b.foundation) selectFoundation();
                    else selectBuilding(b.itemId, b.modelIndex);
                }
            }
        }
        palette.value?.expand();
        return;
    }
    // N：重置镜头到初始状态（预览/编辑模式均可用）
    if (event.code === "KeyN") {
        // 焦点在编辑器里时 PlanetMapControls 已启动带过渡的复位，别再用瞬移覆盖它
        if (!event.defaultPrevented) renderer.value?.resetCamera(true);
        return;
    }
    // O：快速开关右侧栏（保留原有肌肉记忆；放置模式下不触发）
    if (event.code === "KeyO") {
        togglePanel("right");
        if (layout.right.visible) activeTab.value = "info";
    }

    // Alt/Meta，无默认功能，不触发
    if (event.altKey || event.metaKey) return;

    // 在输入框/文本域中打字时不触发
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
    )
        return;

    // ↑/↓：放置传送带时调整整条带的放置高度（整层步进，见 data/阶梯高度传送带.json）。
    // 预览刷新由 BlueprintEditor 内部的 watchEffect 读取 placement.beltZ 自动触发。
    if (
        (event.code === "ArrowUp" || event.code === "ArrowDown") &&
        isEdit &&
        placement.mode === "placing" &&
        placement.selectedItemId !== null &&
        isBelt(placement.selectedItemId)
    ) {
        event.preventDefault();
        adjustBeltZ(event.code === "ArrowUp" ? 1 : -1);
        return;
    }

    // ←/→：放置传送带时调整拧转角度（左减右加，每次 15°）。
    // 未设 A 点时作用于整条带；设了 A 点后 A 点角度锁定，只改目标角度。
    if (
        (event.code === "ArrowLeft" || event.code === "ArrowRight") &&
        isEdit &&
        placement.mode === "placing" &&
        placement.selectedItemId !== null &&
        isBelt(placement.selectedItemId)
    ) {
        event.preventDefault();
        adjustBeltTilt(event.code === "ArrowRight" ? 15 : -15);
        return;
    }

    // /：打开使用教程
    if (event.key === "/") {
        event.preventDefault();
        tutorialModal.value?.open();
    }
};

// Shift
const onKeyUp = (event: KeyboardEvent) => {
    if (event.code === "ShiftLeft" || event.code === "ShiftRight")
        placement.freePlacement = false;
};
// 失焦兜底：窗口失焦 / 页面隐藏时浏览器不再派发 keyup，
// 强制清空「按住 Shift = 自由放置」等按键状态，避免卡在按下态。
const resetHeldKeys = () => {
    placement.freePlacement = false;
};
const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") resetHeldKeys();
};
// 原生右键菜单同样会吞掉 keyup；只对真的会弹菜单的右键复位（画布右键已被 preventDefault）
const onContextMenuFallback = (event: Event) => {
    if (!event.defaultPrevented) resetHeldKeys();
};
// 添加事件监听
onMounted(() => {
    document.body.addEventListener("keydown", hotkey);
    document.body.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", resetHeldKeys);
    window.addEventListener("contextmenu", onContextMenuFallback);
    document.addEventListener("visibilitychange", onVisibilityChange);
});
// 移除事件监听
onUnmounted(() => {
    document.body.removeEventListener("keydown", hotkey);
    document.body.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", resetHeldKeys);
    window.removeEventListener("contextmenu", onContextMenuFallback);
    document.removeEventListener("visibilitychange", onVisibilityChange);
});
// 初始化建筑面板
const palette = ref<InstanceType<typeof BuildingPalette> | null>(null);

const onModeButton = () => {
    if (placement.appMode === "edit") {
        // 保存：无条件刷回代码框 → 回预览
        if (data.value) {
            bpStr.value = toStr(data.value);
            codeExpired.value = false;
        }
        exitEditMode();
    } else {
        // 编辑：data 为空则自动创建空蓝图
        if (!data.value) {
            parseBp(toStr(createEmptyBlueprint())); // 复用 parseBp，保证 bpStr/codeExpired 一致
        }
        // 进入编辑前把蓝图展开成"全球画布"（一条纬度带一个区域）：
        // 之后建筑/地基/传送带都能放在星球任意纬度，导出时再收缩回游戏惯例的紧凑区域
        if (data.value && expandToGlobalCanvas(data.value)) {
            selectedBuildingIndex.value = null;
        }
        enterEditMode();
    }
};
</script>

<style lang="scss">
body {
    margin: 0;
    background: var(--wb-bg);
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    color: var(--wb-text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen,
        Ubuntu, Cantarell, "Open Sans", "Helvetica Neue", sans-serif;

    /* 拖拽侧栏尺寸时锁住文本选择，光标跟随拖拽方向 */
    &.wb-resizing {
        cursor: col-resize;
        user-select: none;
    }
}

.container {
    display: flex;
    flex-direction: column;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background: var(--wb-bg);
}

/* ---------- 工作台骨架：标题栏 / 三块可显隐区域 / 状态栏 ---------- */

.wb-body {
    position: relative;
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
}

.wb-side {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    min-height: 0;
    /* 内联宽度来自拖拽结果，窄屏时用 max-width 兜底，保证中间视口不被挤没 */
    max-width: 42vw;
    background: var(--wb-side-bg);
    color: var(--wb-text);
}

.wb-side-left {
    border-right: 1px solid var(--wb-border);
}

.wb-side-right {
    border-left: 1px solid var(--wb-border);
}

.wb-editor {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    background: var(--wb-editor-bg);
    overflow: hidden;
}

/* 分隔条：4px 命中区，悬浮时才显出一条 1px 高亮线 */
.wb-resizer {
    position: absolute;
    z-index: 5;
    background: transparent;

    &::after {
        content: "";
        position: absolute;
        background: var(--wb-accent);
        opacity: 0;
        transition: opacity 0.15s;
    }

    &:hover::after {
        opacity: 1;
    }

    &.wb-resizer-v {
        top: 0;
        bottom: 0;
        right: 0;
        width: 4px;
        cursor: col-resize;

        &::after {
            top: 0;
            bottom: 0;
            left: 1px;
            width: 1px;
        }
    }

    /* 右侧栏的分隔条贴左边缘 */
    &.wb-resizer-left {
        right: auto;
        left: 0;
    }

    &.wb-resizer-h {
        left: 0;
        right: 0;
        top: 0;
        height: 4px;
        cursor: row-resize;

        &::after {
            left: 0;
            right: 0;
            top: 1px;
            height: 1px;
        }
    }
}

.wb-panel {
    position: relative;
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 0;
    /* 拖拽上限在 TS 里按 60% 视口算；滚动/窗口变化时再由 CSS 兜一层 */
    max-height: 60vh;
    background: var(--wb-panel-bg);
    border-top: 1px solid var(--wb-border);
    color: var(--wb-text);
}

.wb-panel-head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    height: var(--wb-tabbar-height);
    padding: 0 10px;
    background: var(--wb-bar-bg);
    border-bottom: 1px solid var(--wb-border);
    font-size: 12px;
}

.wb-panel-title {
    color: var(--wb-text);
    font-weight: 600;
}

.wb-panel-sub {
    color: var(--wb-text-muted);
}

.wb-panel-close {
    margin-left: auto;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--wb-text-dim);
    font: inherit;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;

    &:hover {
        background: var(--wb-hover);
        color: var(--wb-text);
    }
}

.wb-panel-body {
    display: flex;
    align-items: stretch;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
}

/* 左侧：建筑面板 / 空状态，占满剩余宽度 */
.wb-panel-main {
    display: flex;
    align-items: flex-start;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: auto;
}

/* 右侧：选中建筑详情或设施概览；固定宽度、独立滚动，避免撑高底部面板 */
.wb-panel-inspector {
    flex: none;
    width: 320px;
    max-width: 45%;
    min-height: 0;
    padding: 8px 10px;
    overflow-y: auto;
    border-left: 1px solid var(--wb-border);
    box-sizing: border-box;
    scrollbar-width: thin;
    scrollbar-color: rgba(128, 124, 124, 0.4) rgba(255, 255, 255, 0.08);

    &::-webkit-scrollbar {
        width: 6px;
    }

    &::-webkit-scrollbar-track {
        background: transparent;
    }

    &::-webkit-scrollbar-thumb {
        border-radius: 999px;
        background: rgba(100, 160, 220, 0.35);
    }

    /* 建筑信息面板原先依赖右侧栏的通用表单样式，移入底部面板后在此补回 */
    h2 {
        margin: 0 0 6px;
        font-size: 1.1rem;
    }

    select,
    input[type="text"],
    textarea {
        background: #ffffff40;
        border: 0;
        font-size: 0.9rem;
        box-sizing: border-box;
        color: inherit;

        &:focus {
            background: #4f6671;
        }
    }
}

.wb-panel-empty {
    margin: auto;
    color: var(--wb-text-muted);
    font-size: 12px;
}

/* 窄屏：左右侧栏改为浮层，不再挤压 3D 视口（宽度由内联样式给出，故用 !important） */
@media screen and (max-width: 900px) {
    .wb-side {
        position: absolute;
        top: 0;
        bottom: 0;
        z-index: 30;
        width: min(80vw, 360px) !important;
        /* 浮层模式下不再受 42vw 限制，否则会被压到装不下内容 */
        max-width: none;
        box-shadow: var(--wb-shadow);
    }

    .wb-side-left {
        left: 0;
    }

    .wb-side-right {
        right: 0;
    }
}

/* 右侧栏顶部的视图切换条（信息 / 操作 / 统计） */
.tab-bar {
    flex: none;
    display: flex;
    align-items: stretch;
    height: var(--wb-tabbar-height);
    padding: 0 6px;
    background: var(--wb-bar-bg);
    border-bottom: 1px solid var(--wb-border);
}

.tab {
    position: relative;
    height: 100%;
    width: 44px;
    opacity: 0.55;
    display: inline-block;
    cursor: pointer;

    &:hover {
        opacity: 0.9;
        background: var(--wb-hover);
    }

    &.active {
        opacity: 1;

        &::after {
            content: "";
            position: absolute;
            left: 6px;
            right: 6px;
            bottom: 0;
            height: 2px;
            background: var(--wb-accent);
        }
    }
}

.info-tab {
    background: url(@/assets/icons/menu.svg) center / 20px no-repeat;
}

.operations-tab {
    background: url(@/assets/icons/settings.svg) center / 20px no-repeat;
}

.stats-tab {
    background: url(@/assets/icons/stats-tab-icon.png) center / 22px no-repeat;
}

.empty-hint {
    color: var(--wb-text-muted);
    font-size: 0.85rem;
}

.row {
    display: flex;
    flex-direction: row;
    align-items: baseline;
}

.sidebar {
    /* 右侧栏：宽度由工作台布局状态以内联样式给出；内部滚动交给 .sidebar-scroll，
       tab 条始终吸顶，不再随内容滚走 */
    box-sizing: border-box;
    padding: 0;
    z-index: 1;
    overflow: hidden;

    .sidebar-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 8px 10px;
        scrollbar-width: thin;
        scrollbar-color: rgba(128, 124, 124, 0.4) rgba(255, 255, 255, 0.08);

        &::-webkit-scrollbar {
            width: 6px;
        }

        &::-webkit-scrollbar-track {
            background: transparent;
        }

        &::-webkit-scrollbar-thumb {
            border-radius: 999px;
            background: rgba(100, 160, 220, 0.35);
        }
    }

    section {
        margin: 5px 0;
    }

    .error {
        color: var(--wb-danger);
    }

    button,
    .button {
        color: inherit;
        background: #64a0dc;
        border: 0;
        box-sizing: border-box;
        font-size: 0.9rem;
        padding: 1px 4px;
        margin: 0;
        text-decoration: none;
        text-align: center;
        user-select: none;
        cursor: pointer;

        &[disabled] {
            background: gray;
            cursor: default;
        }
    }

    textarea,
    input[type="text"],
    select {
        background: #ffffff40;
        border: 0;
        width: 100%;
        font-size: 0.9rem;
        box-sizing: border-box;
        resize: none;
        color: inherit;

        &:focus {
            background: #4f6671;
        }
    }

    /* ---------- 蓝图属性：游戏内样式（切角标签 + 整行内容 + 新建按钮） ---------- */
    .prop-add {
        flex: none;
        align-self: flex-end;
        padding: 2px 10px;
        white-space: nowrap;
        background: #4a90d9;

        &:hover {
            background: #5aa0ec;
        }
    }

    .properties-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: 6px;
    }

    .property-item {
        display: flex;
        flex-direction: column;
        gap: 4px;
    }

    .property-name-row {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: 6px;
    }

    $tag-cut: 10px;
    $tag-clip: polygon(
        0 0,
        100% 0,
        100% calc(100% - #{$tag-cut}),
        calc(100% - #{$tag-cut}) 100%,
        0 100%
    );

    .property-name-row .prop-tag {
        flex: 0 1 72%;
        min-width: 0;
        padding: 1px;
        background: rgba(150, 195, 235, 0.65);
        clip-path: $tag-clip;
    }

    .property-name-row .prop-name {
        width: 100%;
        box-sizing: border-box;
        padding: 3px 8px;
        border: 0;
        border-radius: 0;
        background: rgba(20, 36, 54, 0.92);
        clip-path: $tag-clip;

        &::placeholder {
            color: rgba(255, 255, 255, 0.38);
        }

        &:focus {
            background: rgba(36, 60, 88, 0.95);
        }
    }

    .property-item .prop-value {
        box-sizing: border-box;
        padding: 4px 8px;
        border: 0;
        border-radius: 3px;
        background: rgba(255, 255, 255, 0.1);

        &::placeholder {
            color: rgba(255, 255, 255, 0.35);
        }

        &:focus {
            background: rgba(100, 160, 220, 0.18);
        }
    }

    .property-name-row .prop-del {
        flex: none;
        width: 22px;
        height: 22px;
        padding: 0;
        line-height: 1;
        font-size: 14px;
        border: 0;
        border-radius: 50%;
        background: rgba(192, 57, 43, 0.28);
        color: #ff8d7d;
        transition: background 0.15s, color 0.15s;

        &:hover {
            background: #c0392b;
            color: #fff;
        }
    }

    /* ---------- 蓝图代码区样式微调 ---------- */
    .bp-code {
        word-break: break-all;
        font-family: "Menlo", "Consolas", monospace;
        font-size: 0.8rem;
        line-height: 1.4;
        background: #1e2a33;
        border-radius: 4px;
        padding: 6px;
        border: 1px solid rgba(255, 255, 255, 0.12);

        &:focus {
            background: #1e2a33;
            border-color: #64a0dc;
        }
    }
}

/* ---------- 右侧信息页：游戏内「蓝图信息」面板版式 ---------- */
.info-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;

    /* 顶部：左侧字段区 + 右侧缩略图；作者 / 版本 / 新建属性在下方同一行 */
    .info-head {
        display: grid;
        grid-template-columns: minmax(0, 1fr) clamp(88px, 18%, 120px);
        grid-template-areas:
            "fields thumb"
            "meta meta";
        align-items: start;
        gap: 8px 12px;
    }

    .info-fields {
        grid-area: fields;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .info-field-row {
        display: flex;
        align-items: flex-end;
        gap: 6px;
    }

    .info-field {
        flex: 1 1 0;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 3px;
    }

    /* 作者 / 版本 / 新建属性同一行，按钮宽度与缩略图列一致，落在缩略图下方 */
    .info-meta-row {
        grid-area: meta;
        display: grid;
        grid-template-columns:
            minmax(0, 1.4fr) minmax(0, 1fr)
            clamp(88px, 18%, 120px);
        align-items: end;
        gap: 8px;
        min-width: 0;
    }

    .info-meta-row .info-field {
        min-width: 0;
    }

    .prop-add {
        white-space: nowrap;
    }

    .info-meta-row .prop-add {
        width: 100%;
    }

    label {
        font-size: 0.78rem;
        line-height: 1.2;
        color: var(--wb-text-dim);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    /* 缩略图卡片：底图是 220×220 的蓝图网格，随侧栏宽度缩放（最大 120） */
    .info-thumb-col {
        grid-area: thumb;
        min-width: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
    }

    .info-thumb {
        position: relative;
        width: 100%;
        aspect-ratio: 1 / 1;
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        background: url(@/assets/icons/ui-blueprint-file-220px.png) center / 100%
            100% no-repeat;
    }

    .info-thumb-icon {
        width: 78%;
        height: 78%;
        display: block;
    }

    /* 缩略图文字压在缩略图底部居中，不再占独立一行 */
    .info-thumb-caption {
        position: absolute;
        bottom: 6%;
        left: 50%;
        max-width: 86%;
        font-size: 0.8rem;
        line-height: 1.2;
        text-align: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        color: #e8e8e8;
        text-shadow: 0 1px 3px #000000b0;
        font-weight: 900;
        transform: translateX(-50%);
        pointer-events: none;
    }

    /* 分区：标题行 + 内容，之间用细线隔开（对应游戏里的分区线） */
    .info-section {
        margin: 0;
        padding-top: 8px;
        border-top: 1px solid var(--wb-border-soft);
    }

    .info-section-head {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 4px;
    }

    .info-section-title {
        font-size: 0.85rem;
        font-weight: 700;
        color: var(--wb-text);
    }

    .info-section-meta {
        font-size: 0.78rem;
        color: var(--wb-text-dim);
    }

    /* 保存/编辑、粘贴与复制按钮统一尺寸 */
    .info-action-btn,
    .info-copy {
        padding: 2px 12px;
        white-space: nowrap;
    }

    /* 操作按钮整组顶到标题行最右 */
    .info-code .info-section-head button:first-of-type {
        margin-left: auto;
    }

    .info-desc {
        min-height: 3.2em;
        max-height: 12em;
        resize: vertical;
        line-height: 1.4;
    }

    /* 代码分享：游戏里是「一段等宽文本」，这里保留可编辑但去掉输入框外观 */
    .info-code .bp-code {
        background: transparent;
        border: 0;
        border-left: 2px solid var(--wb-border);
        border-radius: 0;
        padding: 2px 6px;
        font-size: 0.72rem;
        line-height: 1.35;
        color: var(--wb-text-dim);
        resize: vertical;
        min-height: 4.4em;
        max-height: 30vh;

        &:focus {
            background: rgba(255, 255, 255, 0.06);
            border-color: var(--wb-accent);
        }

        &.drag-over {
            background: #24384d;
            border-color: #64a0dc;
        }
    }

    .info-code-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: stretch;
        gap: 4px;
        margin-top: 6px;

        /* 仅「选择文件」时占满整行；出现「清空」与「保存文件」时各占一半 */
        > button,
        > a {
            flex: 1 1 0;
            min-width: 0;
        }
    }

    /* 「选择文件」把 file input 铺满按钮当点击热区 */
    .info-file-btn {
        position: relative;
        overflow: hidden;

        input[type="file"] {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            opacity: 0;
            cursor: pointer;
        }
    }

    /* 复用底部面板的设施概览组件：标题字号跟其它分区标题对齐 */
    .overview-header {
        margin: 0 0 4px;
        font-size: 0.85rem;
        font-weight: 700;
        color: var(--wb-text);
    }

    /* 创建版本号 / 创建时间：两列并排，窄了自动换行 */
    .info-meta {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 18px;
    }

    .info-meta-item {
        display: flex;
        align-items: baseline;
        gap: 6px;
        min-width: 0;
    }

    .info-meta-label {
        font-size: 0.85rem;
        font-weight: 700;
        color: var(--wb-text);
        white-space: nowrap;
    }

    .info-meta-value {
        font-size: 0.85rem;
        color: var(--wb-text-dim);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
}

.bp-code {
    word-break: break-all;
    font-family: "Menlo", "Consolas", monospace;
    font-size: 0.8rem;
    line-height: 1.4;
    background: #1e2a33;
    border-radius: 4px;
    padding: 6px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    transition: border-color 0.15s, background 0.15s, box-shadow 0.15s;

    &:focus {
        background: #1e2a33;
        border-color: #64a0dc;
    }

    // 拖拽悬停时高亮
    &.drag-over {
        border-color: #64a0dc;
        background: #24384d;
        box-shadow: 0 0 0 2px rgba(100, 160, 220, 0.35);
    }
}

ul.operations {
    padding: 0;
    display: flex;
    flex-direction: column;
    flex: auto;

    > li {
        display: block;
        list-style: none;
        border-bottom: 1px solid #fff6;
        margin: 0;

        button,
        .select-li {
            box-sizing: border-box;
            padding: 5px;
            color: white;
            width: 100%;
            background: transparent;
            text-align: start;

            &[disabled] {
                background: transparent;
                opacity: 0.5;
            }
        }

        img {
            vertical-align: middle;
        }
    }
}

.select-li {
    display: flex;

    > select {
        margin-left: 5px;
        flex: 1 100px;
    }
}

/* ---------- 渲染高级设置 ---------- */
.operations-panel {
    display: flex;
    flex-direction: column;
    /* 高度交给侧栏滚动容器：内容超出时由 .sidebar-scroll 滚动，不再自己撑满视口 */
    height: auto;
    flex: none;
    min-height: 0;

    /* 自定义细滚动条：与 TutorialModal / SWStatus 的深色主题保持一致 */
    scrollbar-width: thin;
    scrollbar-color: rgba(128, 124, 124, 0.4) rgba(255, 255, 255, 0.08);

    &::-webkit-scrollbar {
        width: 6px;
    }

    &::-webkit-scrollbar-track {
        background: transparent;
    }

    &::-webkit-scrollbar-thumb {
        border-radius: 999px;
        background: rgba(100, 160, 220, 0.35);
    }

    &::-webkit-scrollbar-thumb:hover {
        background: rgba(100, 160, 220, 0.55);
    }
}

ul.operations > li.render-settings-li {
    border-bottom: 0;
    padding: 2px 0;
}

ul.operations > li.github-settings-li {
    border-bottom: 0;
    padding: 2px 0;
}

.render-settings,
.input-settings {
    flex: none;
    margin: 6px 0;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.05);
    overflow: hidden;
}

/* 用两级类名压过 .sidebar button 的通用按钮样式 */
.render-settings .advanced-toggle,
.input-settings .advanced-toggle {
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

.render-settings .switch-track,
.input-settings .switch-track {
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

.render-settings .switch {
    flex: none;
    display: inline-flex;
    cursor: pointer;

    input {
        display: none;
    }

    input:checked + .switch-track {
        background: #64a0dc;

        &::after {
            transform: translateX(18px);
        }
    }

    input:disabled + .switch-track {
        opacity: 0.4;
    }
}

.advanced-body,
.input-settings-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 4px 10px 10px;
    font-size: 0.9rem;
}

.option-row,
.channel-row,
.field-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.channel-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-left: 10px;
    border-left: 2px solid rgba(100, 160, 220, 0.5);

    &.disabled {
        opacity: 0.5;
    }
}

.channel-name code {
    margin-left: 4px;
    font-family: "Menlo", "Consolas", monospace;
    font-size: 0.78rem;
    color: #9ec4e8;
}

.render-settings .field-row input[type="text"] {
    flex: none;
    width: 90px;
    text-align: right;
}

.slider-row {
    display: flex;
    flex-direction: column;
    gap: 2px;

    input[type="range"] {
        width: 100%;
        margin: 0;
        accent-color: #64a0dc;
    }
}

.slider-ticks {
    display: flex;
    justify-content: space-between;
    font-size: 0.75rem;
    color: #aaa;
}

.settings-hint {
    font-size: 0.8rem;
    color: #bbb;

    &.dirty {
        color: #ffcf6b;
    }
}

/* ---------- 键鼠操作设置 ---------- */
ul.operations > li.input-settings-li {
    border-bottom: 0;
    padding: 2px 0;
}

.input-settings {
    display: flex;
    flex-direction: column;
}

.input-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-left: 10px;
    border-left: 2px solid rgba(100, 160, 220, 0.5);
}

.input-group-title {
    font-size: 0.8rem;
    color: #9ec4e8;
}

/* 一行 = 动作名 + 按键 + 修饰键，用 grid 对齐两个下拉 */
.input-row {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    gap: 6px;
}

.input-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.input-row select {
    width: auto;
    min-width: 52px;
    padding: 1px 4px;
    color: inherit;
}

.input-row .input-device {
    min-width: 70px;
}

.input-settings .settings-hint.conflict {
    color: #ff8f8f;
}

/* 视角灵敏度：标题行（名称 + 当前倍率）+ 滑条 + 两端刻度，整块归到区域一里 */
.sensitivity-row {
    display: flex;
    flex-direction: column;
    gap: 2px;

    input[type="range"] {
        width: 100%;
        margin: 0;
        accent-color: #64a0dc;
    }
}

.sensitivity-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}

.sensitivity-value {
    flex: none;
    font-size: 0.78rem;
    color: #9ec4e8;
}

/* ---------- 离线模型包 ---------- */
.pack-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 2px;
    padding-top: 8px;
    border-top: 1px dashed rgba(255, 255, 255, 0.16);
}

.pack-status {
    flex: none;
    font-size: 0.78rem;
    color: #9ec4e8;
}

.pack-actions {
    display: flex;
    align-items: center;
    gap: 6px;
}

.render-settings .pack-action {
    position: relative;
    flex: auto;
    overflow: hidden;
    padding: 5px 10px;
    border: 1px solid rgba(100, 160, 220, 0.6);
    border-radius: 4px;
    background: rgba(100, 160, 220, 0.18);
    color: inherit;
    font: inherit;
    font-size: 0.82rem;
    cursor: pointer;

    &:hover:not([disabled]) {
        background: rgba(100, 160, 220, 0.32);
    }

    &[disabled] {
        opacity: 0.45;
        cursor: default;
    }

    &.is-downloading .pack-action-fill {
        background: linear-gradient(
            90deg,
            rgba(77, 143, 204, 0.55),
            rgba(143, 214, 255, 0.85),
            rgba(77, 143, 204, 0.55)
        );
        background-size: 200% 100%;
        animation: pack-action-flow 1.2s linear infinite;
    }

    &.is-checking .pack-action-fill {
        width: 35%;
        background: rgba(100, 160, 220, 0.45);
        animation: pack-action-slide 1.1s ease-in-out infinite;
    }
}

.pack-action-fill {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 0;
    pointer-events: none;
    transition: width 0.25s ease-out;
}

.pack-action-label {
    position: relative;
    z-index: 1;
}

@keyframes pack-action-flow {
    from {
        background-position: 0 0;
    }
    to {
        background-position: -200% 0;
    }
}

@keyframes pack-action-slide {
    from {
        transform: translateX(-100%);
    }
    to {
        transform: translateX(290%);
    }
}
</style>

<i18n>
{
    zh: {
        "复制": "复制",
        "粘贴": "粘贴",
        "粘贴的蓝图": "粘贴的蓝图",
        "导入": "导入",
        "选择文件": "选择文件",
        "清空": "清空",
        "复制粘贴不支持": "不支持，请手动复制",
        "保存文件": "保存文件",
        "批量替换": "批量替换",
        "撤销": "撤销",
        "重做": "重做",
        "自动选择语言": "自动选择",
        "语言": "语言",
        "新建属性": "新建属性",
        "新属性": "新属性",
        "属性内容": "属性内容",
        "删除属性": "删除属性",
        "代码分享": "代码分享",
        "{count} 字节": "{count} 字节",
        "右键点击剔除": "右键点击建筑可剔除",
        "仅支持 .txt 文件": "仅支持 .txt 文件",
        "拖拽文件到此处打开": "拖拽文件到此处打开",
        "编辑": "编辑",
        "保存": "保存",
        "请先打开蓝图": "请先打开蓝图",
        "高级": "高级",
        "展示真实模型": "展示真实模型",
        "开启贴图": "开启贴图",
        "反照率": "反照率",
        "法线": "法线",
        "高光/粗糙": "高光/粗糙",
        "自发光": "自发光",
        "特效": "特效",
        "污渍": "污渍",
        "玻璃": "玻璃",
        "渲染最大模型": "渲染最大模型",
        "无限": "无限",
        "修改后需重新导入蓝图才能生效": "修改后需重新导入蓝图才能生效",
        "设置已修改，重新导入蓝图后生效": "设置已修改，重新导入蓝图后生效",
        "当前素材包未提供该通道贴图": "当前素材包未提供该通道贴图",
        "GitHub": "GitHub",
        "反馈": "反馈",

        "文件": "文件",
        "视图": "视图",
        "工具": "工具",
        "窗口": "窗口",
        "帮助": "帮助",
        "无": "无",
        "新建": "新建",
        "打开": "打开",
        "另存为": "另存为",
        "导出": "导出",
        "关闭文件夹": "关闭文件夹",
        "关于": "关于",
        "版本": "版本",
        "重置布局": "重置布局",
        "切换全屏": "切换全屏",
        "返回旧页面": "返回旧页面",
        "左侧边栏": "左侧边栏",
        "右侧边栏": "右侧边栏",
        "底部面板": "底部面板",
        "底部工作面板": "底部工作面板",
        "建筑面板": "建筑面板",
        "建筑信息": "建筑信息",
        "暂无内容": "暂无内容",
        "未打开蓝图": "未打开蓝图",
        "拖动调整宽度": "拖动调整宽度",
        "拖动调整高度": "拖动调整高度",
        "隐藏底部面板": "隐藏底部面板",

        "离线模型包": "离线模型包",
        "下载全部模型": "下载全部模型",
        "继续下载": "继续下载",
        "重试下载": "重试下载",
        "取消下载": "取消下载",
        "已下载": "已下载",
        "已是离线状态": "已是离线状态",
        "下载中": "下载中",
        "待下载": "待下载",
        "检查中…": "检查中…",
        "下载失败": "下载失败",
        "不支持": "不支持",
        "已关闭": "已关闭",
        "下载完成前无法切换渲染设置": "下载完成前无法切换渲染设置",
        "已缓存到本地，断网也能查看这些模型": "已缓存到本地，断网也能查看这些模型",
        "可选：把全部模型存到本地，断网也能看 3D 模型": "可选：把全部模型存到本地，断网也能看 3D 模型",
        "当前浏览器不支持本地缓存，模型仍可在联网时加载": "当前浏览器不支持本地缓存，模型仍可在联网时加载",
        "本地持久化已在构建配置中关闭，模型仍可在联网时加载": "本地持久化已在构建配置中关闭，模型仍可在联网时加载",
        "正在检查本地已缓存的模型…": "正在检查本地已缓存的模型…",

        "键鼠操作": "键鼠操作",
        "相机 / 地图": "相机 / 地图",
        "拖动操作": "拖动操作",
        "视角操作": "视角操作",
        "视角灵敏度": "视角灵敏度",
        "快捷操作": "快捷操作",
        "暂无可设置操作": "暂无可设置操作",
        "恢复默认": "恢复默认",
        "左键": "左键",
        "滚轮": "滚轮",
        "右键": "右键",
        "无": "无",
        "不绑定": "不绑定",
        "Ctrl": "Ctrl",
        "Shift": "Shift",
        "Alt": "Alt",
        "操作冲突：同一按键已绑定多个操作，请为其中一项添加修饰键": "操作冲突：同一按键已绑定多个操作，请为其中一项添加修饰键",
        "滚轮滚动固定为缩放；「滚轮」指按住滚轮拖动": "滚轮滚动固定为缩放；「滚轮」指按住滚轮拖动"
    },
    en: {
        "复制": "Copy",
        "粘贴": "Paste",
        "粘贴的蓝图": "Pasted blueprint",
        "导入": "Import",
        "选择文件": "Select File",
        "清空": "Clear",
        "复制粘贴不支持": "Not supported, please copy manually",
        "保存文件": "Save File",

        "批量替换": "Batch Replace",
        "撤销": "Undo",
        "重做": "Redo",
        "自动选择语言": "Auto Select",
        "语言": "Language",
        "新建属性": "New Property",
        "新属性": "New Property",
        "属性内容": "Property Value",
        "删除属性": "Delete Property",
        "代码分享": "Share Code",
        "{count} 字节": "{count} bytes",
        "右键点击剔除": "Right-click a building to remove it",
        "仅支持 .txt 文件": "Only .txt files are supported",
        "拖拽文件到此处打开": "Drop file here to open",
        "编辑": "Edit",
        "保存": "Save",
        "请先打开蓝图": "Please open a blueprint first",
        "高级": "Advanced",
        "展示真实模型": "Render real models",
        "开启贴图": "Enable textures",
        "反照率": "Albedo",
        "法线": "Normal",
        "高光/粗糙": "Specular/Roughness",
        "自发光": "Emissive",
        "特效": "Effect",
        "污渍": "Dirt",
        "玻璃": "Glass",
        "渲染最大模型": "Max model instances",
        "无限": "Unlimited",
        "修改后需重新导入蓝图才能生效": "Re-import the blueprint for changes to take effect",
        "设置已修改，重新导入蓝图后生效": "Settings changed — re-import the blueprint to apply",
        "当前素材包未提供该通道贴图": "This texture channel is not available in the asset pack",
        "GitHub": "GitHub",
        "反馈": "Feedback",

        "文件": "File",
        "视图": "View",
        "工具": "Tools",
        "窗口": "Window",
        "帮助": "Help",
        "无": "None",
        "新建": "New",
        "打开": "Open",
        "另存为": "Save As",
        "导出": "Export",
        "关闭文件夹": "Close Folder",
        "关于": "About",
        "版本": "Version",
        "重置布局": "Reset Layout",
        "切换全屏": "Toggle Full Screen",
        "返回旧页面": "Back to Old Layout",
        "左侧边栏": "Left Sidebar",
        "右侧边栏": "Right Sidebar",
        "底部面板": "Bottom Panel",
        "底部工作面板": "Bottom Panel",
        "建筑面板": "Building Palette",
        "建筑信息": "Building Info",
        "暂无内容": "No content",
        "未打开蓝图": "No blueprint opened",
        "拖动调整宽度": "Drag to resize",
        "拖动调整高度": "Drag to resize",
        "隐藏底部面板": "Hide bottom panel",

        "离线模型包": "Offline models",
        "下载全部模型": "Download all models",
        "继续下载": "Resume",
        "重试下载": "Retry download",
        "取消下载": "Cancel",
        "已下载": "Downloaded",
        "已是离线状态": "Already offline",
        "下载中": "Downloading",
        "待下载": "To download",
        "检查中…": "Checking…",
        "下载失败": "Download failed",
        "不支持": "Unsupported",
        "已关闭": "Disabled",
        "下载完成前无法切换渲染设置": "Rendering settings are locked until the download finishes",
        "已缓存到本地，断网也能查看这些模型": "Stored locally — these models now work offline",
        "可选：把全部模型存到本地，断网也能看 3D 模型": "Optional: store every model locally to view 3D models offline",
        "当前浏览器不支持本地缓存，模型仍可在联网时加载": "This browser does not support local caching; models still load while online",
        "本地持久化已在构建配置中关闭，模型仍可在联网时加载": "Local persistence is disabled in the build config; models still load while online",
        "正在检查本地已缓存的模型…": "Checking locally cached models…",

        "键鼠操作": "Mouse & keyboard",
        "相机 / 地图": "Camera / map",
        "拖动操作": "Pan (drag)",
        "视角操作": "Orbit view (drag)",
        "视角灵敏度": "View sensitivity",
        "快捷操作": "Shortcuts",
        "暂无可设置操作": "Nothing to configure yet",
        "恢复默认": "Restore defaults",
        "左键": "Left button",
        "滚轮": "Wheel button",
        "右键": "Right button",
        "无": "None",
        "不绑定": "Unbound",
        "Ctrl": "Ctrl",
        "Shift": "Shift",
        "Alt": "Alt",
        "操作冲突：同一按键已绑定多个操作，请为其中一项添加修饰键": "Binding conflict: this input already has another action — add a modifier key",
        "滚轮滚动固定为缩放；「滚轮」指按住滚轮拖动": "Scrolling the wheel always zooms; \"Wheel\" means holding the wheel down and dragging"
    },
}
</i18n>
