<template>
    <div class="station-body">
        <fieldset class="station-fields">
            <!-- 物品栏位：行星塔 4 格 / 星际塔 5 格 -->
            <div class="station-storage">
                <div
                    v-for="(s, i) in storageList"
                    :key="i"
                    class="station-slot"
                    :class="slotModeClass(s)"
                >
                    <template v-if="s.itemId > 0">
                        <div class="station-item-group">
                            <ItemSelect
                                class="station-item"
                                :item-id="s.itemId"
                                @update:item-id="
                                    (itemId) => setItemId(i, itemId)
                                "
                            />
                            <button
                                type="button"
                                class="station-clear"
                                @click="setItemId(i, null)"
                            >
                                {{ t("清除") }}
                            </button>
                        </div>
                        <div class="station-stock">
                            <span>
                                <b>{{ t("库存") }}</b>
                                <b>0 / {{ s.max.toLocaleString() }}</b>
                            </span>
                        </div>
                        <div
                            class="station-capacity"
                            :style="capacityStyle(s.max)"
                        >
                            <input
                                type="range"
                                :aria-label="t('货物上限')"
                                :aria-valuetext="s.max.toLocaleString()"
                                min="0"
                                :max="stationMax"
                                step="100"
                                :value="s.max"
                                @change="onStorageMaxChange(i, $event)"
                            />
                            <small>{{ s.max.toLocaleString() }}</small>
                        </div>
                        <div class="station-modes">
                            <label
                                class="station-mode"
                                :class="roleModeClass(s.localLogic)"
                            >
                                <select
                                    class="station-mode-select"
                                    :aria-label="t('本地物流状态')"
                                    :value="s.localLogic"
                                    @change="
                                        (e) =>
                                            setStorageLogic(
                                                i,
                                                'localLogic',
                                                Number(
                                                    (
                                                        e.target as HTMLSelectElement
                                                    ).value
                                                )
                                            )
                                    "
                                >
                                    <option :value="LogisticRole.Supply">
                                        {{ t("本地供应") }}
                                    </option>
                                    <option :value="LogisticRole.None">
                                        {{ t("本地仓储") }}
                                    </option>
                                    <option :value="LogisticRole.Demand">
                                        {{ t("本地需求") }}
                                    </option>
                                </select>
                            </label>
                            <label
                                v-if="inter"
                                class="station-mode"
                                :class="roleModeClass(s.remoteLogic)"
                            >
                                <select
                                    class="station-mode-select"
                                    :aria-label="t('星际物流状态')"
                                    :value="s.remoteLogic"
                                    @change="
                                        (e) =>
                                            setStorageLogic(
                                                i,
                                                'remoteLogic',
                                                Number(
                                                    (
                                                        e.target as HTMLSelectElement
                                                    ).value
                                                )
                                            )
                                    "
                                >
                                    <option :value="LogisticRole.Supply">
                                        {{ t("星际供应") }}
                                    </option>
                                    <option :value="LogisticRole.None">
                                        {{ t("星际仓储") }}
                                    </option>
                                    <option :value="LogisticRole.Demand">
                                        {{ t("星际需求") }}
                                    </option>
                                </select>
                            </label>
                        </div>
                    </template>
                    <template v-else>
                        <div class="station-item-group">
                            <ItemSelect
                                class="station-item empty"
                                :item-id="null"
                                @update:item-id="
                                    (itemId) => setItemId(i, itemId)
                                "
                            />
                        </div>
                        <span class="station-empty-label">{{
                            t("空栏位")
                        }}</span>
                    </template>
                </div>
            </div>

            <!-- 运输机 / 运输船 / 空间翘曲器预览 -->
            <div class="station-fleet">
                <div
                    class="station-vehicle"
                    :data-replenish="String(p.droneAutoReplenish)"
                >
                    <BuildingIcon
                        :icon-id="itemIconId(5001)"
                        :alt="t('物流运输机')"
                    />
                    <small>{{ inter ? "0/100" : "0/50" }}</small>
                    <input
                        type="checkbox"
                        :aria-label="t('自动补充运输机')"
                        :title="t('自动补充运输机')"
                        :checked="p.droneAutoReplenish"
                        @change="
                            (e) =>
                                setParam(
                                    'droneAutoReplenish',
                                    (e.target as HTMLInputElement).checked
                                )
                        "
                    />
                </div>
                <template v-if="inter">
                    <div
                        class="station-vehicle"
                        :data-replenish="String(p.shipAutoReplenish)"
                    >
                        <BuildingIcon
                            :icon-id="itemIconId(5002)"
                            :alt="t('星际物流运输船')"
                        />
                        <small>0/10</small>
                        <input
                            type="checkbox"
                            :aria-label="t('自动补充运输船')"
                            :title="t('自动补充运输船')"
                            :checked="p.shipAutoReplenish"
                            @change="
                                (e) =>
                                    setParam(
                                        'shipAutoReplenish',
                                        (e.target as HTMLInputElement).checked
                                    )
                            "
                        />
                    </div>
                    <div class="station-vehicle">
                        <BuildingIcon
                            :icon-id="itemIconId(1210)"
                            :alt="t('空间翘曲器')"
                        />
                        <small>0</small>
                    </div>
                </template>
                <img
                    class="station-sprite station-electric"
                    src="@/assets/icons/ui/ui-elect-icon-80.png"
                    alt=""
                    draggable="false"
                />
                <div
                    class="station-energy"
                    :title="t('新建物流塔能量预览')"
                >
                    0J
                </div>
                <div
                    class="station-power-state"
                    :title="t('蓝图预览不模拟充电')"
                >
                    POWER OFF<br /><span>{{ t("无法充电") }}</span>
                </div>
            </div>

            <h3 class="station-settings-title">{{ t("物流站设置") }}</h3>
            <div class="station-settings">
                <StationSlider
                    :label="t('最大充能功率')"
                    :value="energyToMw(p.workEnergyPerTick)"
                    :steps="energySteps"
                    :format="
                        (v) =>
                            v.toLocaleString([], {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 1,
                            }) + ' MW'
                    "
                    @change="
                        (v) => setParam('workEnergyPerTick', mwToEnergy(v))
                    "
                />
                <StationSlider
                    :label="t('运输机最远路程')"
                    :value="droneRangeToDeg(p.tripRangeOfDrones)"
                    :steps="droneRangeSteps"
                    :format="
                        (v) =>
                            v.toLocaleString([], {
                                maximumFractionDigits: 0,
                            }) + ' °'
                    "
                    @change="
                        (v) => setParam('tripRangeOfDrones', degToDroneRange(v))
                    "
                />
                <StationSlider
                    v-if="inter"
                    :label="t('运输船最远路程')"
                    :value="shipRangeToLy(p.tripRangeOfShips)"
                    :steps="shipRangeSteps"
                    :format="
                        (v) =>
                            v >= 10000
                                ? '∞'
                                : v.toLocaleString([], {
                                      maximumFractionDigits: 0,
                                  }) + ' ly'
                    "
                    @change="
                        (v) =>
                            setParam(
                                'tripRangeOfShips',
                                v >= 10000
                                    ? lyToShipRange(10000)
                                    : lyToShipRange(v)
                            )
                    "
                >
                    <label class="station-check">
                        <input
                            type="checkbox"
                            :checked="p.includeOrbitCollector"
                            @change="
                                (e) =>
                                    setParam(
                                        'includeOrbitCollector',
                                        (e.target as HTMLInputElement).checked
                                    )
                            "
                        />
                        {{ t("轨道采集器") }}
                    </label>
                </StationSlider>
                <StationSlider
                    v-if="inter"
                    :label="t('曲速启用路程')"
                    :value="warpToAu(p.warpEnableDistance)"
                    :steps="warpSteps"
                    :format="(v) => v + ' AU'"
                    @change="
                        (v) => setParam('warpEnableDistance', auToWarp(v))
                    "
                >
                    <label class="station-check">
                        <input
                            type="checkbox"
                            :checked="p.warperNecessary"
                            @change="
                                (e) =>
                                    setParam(
                                        'warperNecessary',
                                        (e.target as HTMLInputElement).checked
                                    )
                            "
                        />
                        {{ t("翘曲器必要性") }}
                    </label>
                </StationSlider>
                <StationSlider
                    :label="t('运输机起送量')"
                    :value="p.deliveryAmountOfDrones"
                    :steps="deliverySteps"
                    :format="(v) => v + ' %'"
                    @change="(v) => setParam('deliveryAmountOfDrones', v)"
                />
                <StationSlider
                    v-if="inter"
                    :label="t('运输船起送量')"
                    :value="p.deliveryAmountOfShips"
                    :steps="deliverySteps"
                    :format="(v) => v + ' %'"
                    @change="(v) => setParam('deliveryAmountOfShips', v)"
                />
                <StationSlider
                    :label="t('货物集装数量')"
                    :value="p.pilerCount === 0 ? 4 : p.pilerCount"
                    :steps="pilerSteps"
                    :format="String"
                    :disabled="p.pilerCount === 0"
                    @change="(v) => setParam('pilerCount', v)"
                >
                    <label class="station-check">
                        <input
                            type="checkbox"
                            :checked="p.pilerCount === 0"
                            @change="
                                (e) =>
                                    setPilerTechLimit(
                                        (e.target as HTMLInputElement).checked
                                    )
                            "
                        />
                        {{ t("使用科技上限") }}
                    </label>
                </StationSlider>
            </div>

            <!-- 端口：方向 + 该口携带物品（只读方向由传送带连接自动维护） -->
            <div class="station-ports">
                <h3 class="station-settings-title">{{ t("端口") }}</h3>
                <div class="station-ports-grid">
                    <div
                        class="port-row"
                        v-for="port in portList"
                        :key="port.slot"
                    >
                        <span class="port-slot"
                            >{{ t("口") }} {{ port.slot }}</span
                        >
                        <span
                            class="role role-readonly"
                            :class="portDirClass(port.dir)"
                        >
                            {{ portDirText(port.dir) }}
                        </span>
                        <span
                            class="port-item"
                            :class="{
                                'port-item-none':
                                    portItemId(port.storageIdx) === 0,
                            }"
                        >
                            {{ portItemLabel(port.storageIdx) }}
                        </span>
                        <select
                            class="role"
                            :value="port.storageIdx"
                            @change="
                                (e) =>
                                    setPortItem(
                                        port.slot,
                                        Number(
                                            (e.target as HTMLSelectElement)
                                                .value
                                        )
                                    )
                            "
                        >
                            <option
                                v-for="c in portChoices"
                                :key="c"
                                :value="c"
                            >
                                {{ portItemLabel(c) }}
                            </option>
                        </select>
                    </div>
                </div>
            </div>
        </fieldset>
    </div>
</template>

<script lang="ts">
import {
    LogisticRole,
    BlueprintBuilding,
    StationParameters,
    BlueprintData,
    IODir,
} from "@/blueprint/parser";
import { Command, Updater } from "@/render/command";
import { BuildingInfo } from "@/blueprint/buildingInfo";
import { itemIconId } from "@/data/icons";

class SetStationStorageItemCommand implements Command {
    public readonly previousItemId;
    public readonly previousLocalLogic;
    public readonly previousRemoteLogic;
    public readonly previousMax;
    public readonly belts: BlueprintBuilding[];

    constructor(
        public readonly building: BlueprintBuilding,
        buildingInfo: BuildingInfo,
        public readonly storageIndex: number,
        public readonly newItemId: number
    ) {
        const p = building.parameters as StationParameters;
        const s = p.storage[storageIndex];
        this.previousItemId = s.itemId;
        this.previousLocalLogic = s.localLogic;
        this.previousRemoteLogic = s.remoteLogic;
        this.previousMax = s.max;

        this.belts = [];
        const adj = buildingInfo.adjacency[this.building.index];
        for (let i = 0; i < p.slots.length; i++) {
            if (p.slots[i].storageIdx - 1 === storageIndex) {
                const belt = adj[i];
                if (belt) {
                    this.belts.push(belt);
                }
            }
        }
    }
    private setItemId(itemId: number, updater: Updater) {
        const p = this.building.parameters as StationParameters;
        const s = p.storage[this.storageIndex];

        s.itemId = itemId;
        updater.updateStationInfo.dispatch(this.building);
        for (const belt of this.belts) {
            if (itemId === null) belt.parameters = null;
            else belt.parameters = { iconId: itemIconId(itemId), count: 0 };
            updater.updateBeltIcon.dispatch(belt);
        }
    }
    do(data: BlueprintData, updater: Updater): void {
        // 每次设置物品时，强制重置为默认值：本地供应 + 星际供应，上限 20000
        if (this.newItemId !== 0) {
            const s = (this.building.parameters as StationParameters).storage[
                this.storageIndex
            ];
            s.localLogic = LogisticRole.Supply;
            s.remoteLogic = LogisticRole.Supply;
            s.max = 20000;
        }
        this.setItemId(this.newItemId, updater);
    }
    undo(data: BlueprintData, updater: Updater): void {
        const s = (this.building.parameters as StationParameters).storage[
            this.storageIndex
        ];
        s.localLogic = this.previousLocalLogic;
        s.remoteLogic = this.previousRemoteLogic;
        s.max = this.previousMax;
        this.setItemId(this.previousItemId, updater);
    }
    merge() {
        return false;
    }
    /** 只改 storage 数据，不改几何/拓扑 → 局部刷新，不重建 3D 场景 */
    readonly silent = true;
}

/**
 * 通用物流塔参数修改命令。
 * 只改 storage / 标量数据，不改几何/拓扑 → silent，只触发 stateVersion++。
 */
class SetStationParamCommand implements Command {
    constructor(
        public readonly building: BlueprintBuilding,
        private readonly applyFn: (p: StationParameters) => void,
        private readonly revertFn: (p: StationParameters) => void
    ) {}
    do(data: BlueprintData, updater: Updater): void {
        this.applyFn(this.building.parameters as StationParameters);
        updater.updateStationInfo.dispatch(this.building);
    }
    undo(data: BlueprintData, updater: Updater): void {
        this.revertFn(this.building.parameters as StationParameters);
        updater.updateStationInfo.dispatch(this.building);
    }
    merge() {
        return false;
    }
    /** 只改数据 → 局部刷新，不重建 3D 场景 */
    readonly silent = true;
}
</script>

<script lang="ts" setup>
import { computed, inject } from "vue";
import { useI18n } from "vue-i18n";

import { isInterstellarStation } from "@/data/items";
import { buildingInfoKey, commandQueueKey } from "@/define";
import { itemName } from "@/i18n";
import {
    SetStationPortCommand,
    stationPortItemChoices,
    stationPortItemId,
} from "@/blueprint/setStationPort";
import BuildingIcon from "./BuildingIcon.vue";
import ItemSelect from "./ItemSelect.vue";
import StationSlider from "./StationSlider.vue";

const { t } = useI18n();

const props = defineProps<{
    building: BlueprintBuilding;
}>();

const buildingInfo = inject(buildingInfoKey)!.value!;
const commandQueue = inject(commandQueueKey)!.value!;
const stateVersion = commandQueue.stateVersion;

// 返回浅拷贝，保证 silent 命令后标量参数也能刷新模板
const p = computed(() => {
    stateVersion.value;
    return { ...(props.building.parameters as StationParameters) };
});

const storageList = computed(() => {
    stateVersion.value;
    return [...p.value.storage];
});

const inter = computed(() => isInterstellarStation(props.building.itemId));
const stationMax = computed(() => (inter.value ? 20000 : 10000));

// ---------- 端口（物流站 12 个口）----------
const portList = computed(() => {
    stateVersion.value;
    const slots = (props.building.parameters as StationParameters).slots;
    return slots.map((s, slot) => ({
        slot,
        dir: s.dir,
        storageIdx: s.storageIdx,
    }));
});
const portChoices = computed(() =>
    stationPortItemChoices(p.value.storage, inter.value)
);
const portItemId = (storageIdx: number) =>
    stationPortItemId(p.value.storage, storageIdx, inter.value);
const portItemLabel = (storageIdx: number) => {
    if (storageIdx <= 0) return t("无");
    const storage = p.value.storage;
    if (storageIdx <= storage.length) {
        const id = storage[storageIdx - 1].itemId;
        return `${storageIdx} · ${id > 0 ? itemName(id) : t("空栏位")}`;
    }
    return storageIdx === storage.length + 1 && inter.value
        ? t("空间翘曲器")
        : t("无");
};
const portDirClass = (dir: number) =>
    dir === IODir.Output
        ? "role-supply"
        : dir === IODir.Input
        ? "role-demand"
        : "role-none";
const portDirText = (dir: number) =>
    dir === IODir.Output
        ? t("出塔")
        : dir === IODir.Input
        ? t("入塔")
        : t("无");
const setPortItem = (slot: number, storageIdx: number) => {
    const s = (props.building.parameters as StationParameters).slots[slot];
    if (s.storageIdx === storageIdx) return;
    commandQueue.push(
        new SetStationPortCommand(props.building, slot, undefined, storageIdx)
    );
};

// 物流状态颜色：供应=蓝、需求=橙、仓储=灰
const roleModeClass = (role: LogisticRole) =>
    role === LogisticRole.Supply
        ? "mode-1"
        : role === LogisticRole.Demand
        ? "mode-2"
        : "mode-0";
const slotModeClass = (s: StationParameters["storage"][number]) => {
    const role =
        s.localLogic !== LogisticRole.None ? s.localLogic : s.remoteLogic;
    return roleModeClass(role);
};

// ---------- 通用 setter ----------
function pushParam(
    applyFn: (p: StationParameters) => void,
    revertFn: (p: StationParameters) => void
) {
    commandQueue.push(
        new SetStationParamCommand(props.building, applyFn, revertFn)
    );
}

const setParam = <K extends keyof StationParameters>(
    key: K,
    value: StationParameters[K]
) => {
    const bp = props.building.parameters as StationParameters;
    if (bp[key] === value) return;
    const old = bp[key];
    pushParam(
        (p) => {
            p[key] = value;
        },
        (p) => {
            p[key] = old;
        }
    );
};

const setPilerTechLimit = (checked: boolean) => {
    setParam("pilerCount", checked ? 0 : 4);
};

const setStorageMax = (i: number, value: number) => {
    const s = (props.building.parameters as StationParameters).storage[i];
    if (s.max === value) return;
    const old = s.max;
    pushParam(
        (p) => {
            p.storage[i].max = value;
        },
        (p) => {
            p.storage[i].max = old;
        }
    );
};

const onStorageMaxChange = (i: number, e: Event) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(v)) return;
    setStorageMax(i, v);
};

const capacityStyle = (max: number) => ({
    "--stock": "0%",
    "--capacity": `${Math.min(
        100,
        Math.max(0, (max / stationMax.value) * 100)
    )}%`,
});

const setStorageLogic = (
    i: number,
    which: "localLogic" | "remoteLogic",
    value: LogisticRole
) => {
    const s = (props.building.parameters as StationParameters).storage[i];
    if (s[which] === value) return;
    const old = s[which];
    pushParam(
        (p) => {
            p.storage[i][which] = value;
        },
        (p) => {
            p.storage[i][which] = old;
        }
    );
};

const setItemId = (storageIndex: number, itemId: number | null) => {
    const s = p.value.storage[storageIndex];
    const newItemId = itemId === null ? 0 : itemId;
    if (s.itemId === newItemId) return;
    commandQueue.push(
        new SetStationStorageItemCommand(
            props.building,
            buildingInfo,
            storageIndex,
            newItemId
        )
    );
};

// ---------- 刻度生成 ----------
const range = (min: number, max: number, step: number) => {
    const arr: number[] = [];
    for (let v = min; v <= max + 1e-9; v += step)
        arr.push(Math.round(v * 1e6) / 1e6);
    return arr;
};

const energySteps = computed(() =>
    range(inter.value ? 30 : 12, inter.value ? 300 : 60, 3)
); // MW
const droneRangeSteps = range(10, 180, 10); // 角度
const shipRangeSteps = [...range(1, 60, 1), 10000]; // ly，10000 = ∞
const warpSteps = [0.5, ...range(1, 60, 1)]; // AU
const deliverySteps = [1, ...range(10, 100, 10)]; // %
const pilerSteps = [1, 2, 3, 4];

// ---------- 单位换算 ----------
const MW_PER_TICK = 60 / 1_000_000; // perTick * MW_PER_TICK = MW
const ENERGY_TO_TICK = 1 / MW_PER_TICK; // MW * ENERGY_TO_TICK = perTick

const energyToMw = (perTick: number) =>
    Math.round(perTick * MW_PER_TICK * 1000) / 1000;
const mwToEnergy = (mw: number) => Math.round(mw * ENERGY_TO_TICK);

const droneRangeToDeg = (v: number) =>
    (Math.acos(Math.max(-1, Math.min(1, v))) / Math.PI) * 180;
const degToDroneRange = (deg: number) => Math.cos((deg * Math.PI) / 180);

const shipRangeToLy = (v: number) => v / 2400000;
const lyToShipRange = (ly: number) => ly * 2400000;

const warpToAu = (v: number) => v / 40000;
const auToWarp = (au: number) => Math.round(au * 40000);
</script>

<style lang="scss">
/* 参考 ui-window-containers.css 的物流运输站窗口（行星 / 星际）样式 */
.station-window .station-body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    margin: 0 16px 16px;
}

.station-window .station-body::-webkit-scrollbar {
    width: 6px;
}

.station-window .station-body::-webkit-scrollbar-track {
    background: transparent;
}

.station-window .station-body::-webkit-scrollbar-thumb {
    border-radius: 999px;
    background: rgba(150, 195, 234, 0.4);
}

.station-window .station-fields {
    border: 0;
    padding: 0 24px;
    margin: 0;
    min-width: 0;
}

.station-window .station-storage {
    display: grid;
    gap: 6px;
}

.station-window .station-slot {
    position: relative;
    width: 520px;
    height: 70px;
    background: #0006;
}

.station-window .station-slot::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: #aaa;
}

.station-window .station-slot.mode-1::before {
    background: #3c8ba6;
}

.station-window .station-slot.mode-2::before {
    background: #e68a5c;
}

.station-window .station-item-group {
    position: absolute;
    left: 20px;
    top: 5px;
    width: 60px;
    height: 60px;
}

.station-window .station-item-group .icon-select.station-item {
    display: block;
    width: 60px;
    height: 60px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
}

.station-window .station-item {
    transition: filter 120ms;
}

.station-window .station-item .icon {
    display: block;
    width: 60px;
    height: 60px;
}

.station-window .station-item .icon img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}

.station-window .station-item:hover {
    filter: brightness(1.16);
}

.station-window .station-item.empty {
    border: 4px solid #ffffff14;
    border-radius: 50%;
    background: #e7e8e8;
    background-clip: padding-box;
}

.station-window .station-item.empty .icon-placeholder {
    display: none;
}

.station-window .station-item.empty .icon {
    width: 100%;
    height: 100%;
}

.station-window .station-empty-label {
    position: absolute;
    inset: 0 0 0 70px;
    display: grid;
    place-items: center;
    color: #ffffff12;
    font-size: 30px;
    pointer-events: none;
}

.station-window .station-clear {
    position: absolute;
    left: -10px;
    bottom: -7px;
    z-index: 2;
    width: 80px;
    height: 20px;
    padding: 0;
    border: 0;
    background: #3c8ba6;
    color: white;
    font: 12px/1 "DSP Saira", "DSP Chinese", sans-serif;
    cursor: pointer;
    visibility: hidden;
}

.station-window .station-item-group:hover .station-clear,
.station-window .station-item-group:focus-within .station-clear {
    visibility: visible;
}

.station-window .station-clear:hover {
    background: #5fb8d7;
}

.station-window .station-stock {
    position: absolute;
    left: 96px;
    top: 8px;
    width: 98px;
    line-height: 18px;
}

.station-window .station-stock span,
.station-window .station-stock label {
    display: flex;
    justify-content: space-between;
}

.station-window .station-stock b {
    font-weight: normal;
}

.station-window .station-capacity {
    position: absolute;
    left: 200px;
    top: 18px;
    width: 200px;
    height: 34px;
}

.station-window .station-capacity input {
    appearance: none;
    -webkit-appearance: none;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 34px;
    margin: 0;
    border: 1px solid #ffffff0c;
    background: linear-gradient(
        to right,
        #f4f4f4 var(--stock),
        #ffffff03 var(--stock)
    );
    cursor: pointer;
    outline: none;
}

.station-window .station-capacity input::-webkit-slider-thumb {
    appearance: none;
    -webkit-appearance: none;
    width: 0;
    height: 34px;
}

.station-window .station-capacity::before,
.station-window .station-capacity::after {
    content: "";
    position: absolute;
    left: var(--capacity);
    width: 8px;
    height: 8px;
    pointer-events: none;
    background: url("@/assets/icons/ui/ui-triangle-left.png") center / contain
        no-repeat;
    opacity: 0.65;
}

.station-window .station-capacity::before {
    top: -9px;
    transform: translateX(-50%) rotate(-90deg);
}

.station-window .station-capacity::after {
    bottom: -9px;
    transform: translateX(-50%) rotate(90deg);
}

.station-window .station-capacity small {
    position: absolute;
    left: var(--capacity);
    top: 39px;
    transform: translateX(-50%);
    color: #c5c5c5;
    font: 8px/10px "DSP Regular", sans-serif;
    white-space: nowrap;
}

.station-window .station-modes {
    position: absolute;
    right: 12px;
    top: 8px;
    display: grid;
    gap: 2px;
}

.station-window .station-mode {
    appearance: none;
    position: relative;
    isolation: isolate;
    display: block;
    width: 80px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    color: white;
    font: 14px/1 "DSP Bold", "DSP Heading", "DSP Chinese", sans-serif;
}

.station-window .station-mode::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    background: #aaa;
    -webkit-mask-box-image: url("@/assets/icons/ui/ui-window-content-4.png") 10
        4 4 10 fill / 10px 4px 4px 10px;
    mask-box-image: url("@/assets/icons/ui/ui-window-content-4.png") 10 4 4 10
        fill / 10px 4px 4px 10px;
}

.station-window .station-mode.mode-1::before {
    background: #3c8ba6;
}

.station-window .station-mode.mode-2::before {
    background: #e68a5c;
}

.station-window .station-mode:hover {
    filter: brightness(1.16);
}

.station-window.planetary .station-mode {
    height: 50px;
}

.station-window.planetary .station-modes {
    top: 10px;
}

.station-window .station-mode-select {
    appearance: none;
    -webkit-appearance: none;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    padding: 0 4px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: center;
    cursor: pointer;
    outline: none;
}

.station-window .station-mode-select option {
    color: #f4f4f4;
    background: #253133;
    font-family: "DSP Regular", "DSP Chinese", sans-serif;
}

.station-window .station-fleet {
    display: flex;
    align-items: center;
    gap: 6px;
    position: relative;
    height: 94px;
    padding-bottom: 0;
    margin-top: 0;
    border-bottom: 1px solid #ffffff12;
}

.station-window .station-vehicle {
    position: relative;
    width: 64px;
    height: 64px;
    flex-shrink: 0;
    padding: 12px;
    border-radius: 50%;
    background: #0006;
}

.station-window .station-vehicle::after {
    content: "";
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: url("@/assets/icons/ui/ui-round-64px-border-slice.png") center /
        contain no-repeat;
    opacity: 0.12;
}

.station-window .station-vehicle[data-replenish="true"]::after {
    background-image: url("@/assets/icons/ui/ui-circle-extra-thin-broken.png");
    opacity: 0.9;
}

.station-window .station-vehicle .icon {
    display: block;
    width: 100%;
    height: 100%;
}

.station-window .station-vehicle .icon img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}

.station-window .station-vehicle small {
    position: absolute;
    bottom: -1px;
    right: 2px;
    color: #70dfff;
    font-size: 12px;
    text-shadow: 0 0 4px #5bdcff;
}

.station-window .station-vehicle input {
    appearance: none;
    -webkit-appearance: none;
    position: absolute;
    top: -2px;
    right: -2px;
    width: 20px;
    height: 20px;
    border: 0;
    padding: 0;
    margin: 0;
    background: url("@/assets/icons/ui/ui-arrow-left-down.png") center / 16px
        no-repeat;
    opacity: 0.2;
    cursor: pointer;
}

.station-window .station-vehicle input:checked {
    opacity: 1;
}

.station-window .station-fleet > .station-sprite {
    width: 32px;
    height: 32px;
    margin: 0 12px 0 0;
    opacity: 0.45;
    filter: brightness(0.5) sepia(1) saturate(4) hue-rotate(310deg);
}

.station-window .station-energy {
    height: 24px;
    line-height: 24px;
    flex: 1;
    padding-left: 24px;
    color: #ff5946;
    background: #0006;
    font-size: 18px;
}

.station-window .station-power-state {
    width: 76px;
    margin-left: 8px;
    text-align: right;
    color: #ff7865;
    font-size: 14px;
    line-height: 20px;
    text-shadow: 0 0 6px #ff655dbb;
}

.station-window .station-power-state span {
    font-family: "DSP Regular", "DSP Chinese", sans-serif;
}

.station-window .station-settings-title {
    margin: 6px 0 0 -2px;
    width: 100px;
    height: 32px;
    display: grid;
    place-items: center;
    border-bottom: 2px solid #eee;
    font-size: 16px;
    font-weight: normal;
}

.station-window .station-settings {
    margin-top: 6px;
}

/* ---------- 端口列表（附加编辑区，沿用游戏窗口配色） ---------- */
.station-window .station-ports {
    margin-top: 10px;
    padding-top: 4px;
    border-top: 1px solid #b9efff40;
}

.station-window .station-ports-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 10px;
    margin-top: 6px;
}

.station-window .station-ports .port-row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    font-size: 12px;
}

.station-window .station-ports .port-slot {
    flex: none;
    min-width: 32px;
    color: #b9efff;
}

.station-window .station-ports .role {
    flex: none;
    min-width: 44px;
    padding: 1px 4px;
    border: 0;
    color: #fff;
    font: 11px/18px "DSP Regular", "DSP Chinese", sans-serif;
    text-align: center;
    cursor: pointer;
}

.station-window .station-ports .role-readonly {
    cursor: default;
    opacity: 0.9;
}

.station-window .station-ports .role-none {
    background: #b2b2b2;
}

.station-window .station-ports .role-demand {
    background: #d98a59;
}

.station-window .station-ports .role-supply {
    background: #4a8ba8;
}

.station-window .station-ports .port-item {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: #d0d1d0;
}

.station-window .station-ports .port-item-none {
    color: #999;
}

.station-window .station-ports select.role {
    flex: none;
    width: 118px;
    min-width: 0;
}
</style>

<i18n>
{
    "zh": {
        "清除": "清除",
        "库存": "库存",
        "物流站设置": "物流站设置",
        "自动补充运输机": "自动补充运输机",
        "自动补充运输船": "自动补充运输船",
        "新建物流塔能量预览": "新建物流塔能量预览",
        "蓝图预览不模拟充电": "蓝图预览不模拟充电",
        "无法充电": "无法充电",
        "使用科技上限": "使用科技上限",
        "口": "口",
        "出塔": "出塔",
        "入塔": "入塔",
        "本地物流状态": "本地物流状态",
        "星际物流状态": "星际物流状态"
    },
    "en": {
        "清除": "Clear",
        "库存": "Stock",
        "物流站设置": "Station Settings",
        "自动补充运输机": "Auto replenish drones",
        "自动补充运输船": "Auto replenish vessels",
        "新建物流塔能量预览": "New station energy preview",
        "蓝图预览不模拟充电": "Blueprint preview does not simulate charging",
        "无法充电": "Unable to charge",
        "使用科技上限": "Use tech limit",
        "口": "Port",
        "出塔": "Output",
        "入塔": "Input",
        "本地物流状态": "Local logistics mode",
        "星际物流状态": "Remote logistics mode"
    },
    "fr": {
        "清除": "Effacer",
        "库存": "Stock",
        "物流站设置": "Paramètres de la station",
        "自动补充运输机": "Ravitaillement automatique des drones",
        "自动补充运输船": "Ravitaillement automatique des vaisseaux",
        "新建物流塔能量预览": "Aperçu de l'énergie de la nouvelle station",
        "蓝图预览不模拟充电": "L'aperçu du plan ne simule pas la charge",
        "无法充电": "Charge impossible",
        "使用科技上限": "Utiliser la limite technologique",
        "口": "Port",
        "出塔": "Sortie",
        "入塔": "Entrée",
        "本地物流状态": "Mode logistique local",
        "星际物流状态": "Mode logistique interstellaire"
    }
}
</i18n>
