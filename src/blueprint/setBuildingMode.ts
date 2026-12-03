import {
    BlueprintBuilding,
    BlueprintData,
    EnergyExchangerMode,
    EnergyExchangerParameters,
    PowerGeneratorParameters,
    TankParameters,
} from "./parser";
import { Command, Updater } from "@/render/command";

/** 射线接收站"光子生成"模式产出的物品 id（临界光子）；"直接发电"时 productId = 0 */
export const RAY_RECEIVER_PHOTON_ID = 1208;

export type TankIoField = "input" | "output";

/**
 * 切换储液罐输入/输出开关（TankParameters.input / output）。
 * 只改参数字段，不影响几何/拓扑 → silent=true；
 * 派发 updateBuildingIcon 让详情面板重渲染开关态，同时 stateVersion++ 使蓝图代码过期重算。
 * 连续对同一储液罐同一字段切换时合并，避免撤销栈膨胀。
 */
export class SetTankIoCommand implements Command {
    readonly silent = true;

    private readonly oldValue: boolean;

    constructor(
        private readonly building: BlueprintBuilding,
        private readonly field: TankIoField,
        private value: boolean
    ) {
        this.oldValue = (building.parameters as TankParameters)[field];
    }

    do(_data: BlueprintData, updater: Updater): void {
        (this.building.parameters as TankParameters)[this.field] = this.value;
        updater.updateBuildingIcon.dispatch(this.building);
    }

    undo(_data: BlueprintData, updater: Updater): void {
        (this.building.parameters as TankParameters)[this.field] = this.oldValue;
        updater.updateBuildingIcon.dispatch(this.building);
    }

    merge(): boolean {
        // 离散开关不做合并：合并会命中 CommandQueue.push 的早退分支而不 bump
        // stateVersion，导致 App 的 codeExpired 不置位、导出的蓝图代码与面板不一致。
        return false;
    }
}

/**
 * 切换射线接收站模式：productId = 0 → 直接发电；productId = 临界光子 → 光子生成。
 * 只改参数字段 → silent=true。
 */
export class SetRayReceiverProductCommand implements Command {
    readonly silent = true;

    private readonly oldProductId: number;

    constructor(
        private readonly building: BlueprintBuilding,
        private productId: number
    ) {
        this.oldProductId = (
            building.parameters as PowerGeneratorParameters
        ).productId;
    }

    do(_data: BlueprintData, updater: Updater): void {
        (this.building.parameters as PowerGeneratorParameters).productId =
            this.productId;
        updater.updateBuildingIcon.dispatch(this.building);
    }

    undo(_data: BlueprintData, updater: Updater): void {
        (this.building.parameters as PowerGeneratorParameters).productId =
            this.oldProductId;
        updater.updateBuildingIcon.dispatch(this.building);
    }

    merge(): boolean {
        // 离散模式切换不合并，理由同 SetTankIoCommand。
        return false;
    }
}

/**
 * 切换能量枢纽模式（EnergyExchangerParameters.mode：放电 -1 / 待机 0 / 充电 1）。
 *
 * **非 silent**：模式决定渲染哪个形态模型（`energy-exchanger-0/1/2`，见
 * `buildingModel.ts` 的 `ENERGY_EXCHANGER_MODE_MODELS`），参数变了模型也得跟着换，
 * 否则 3D 与数据不一致；因此这里走 execVersion，让渲染层重建。
 */
export class SetEnergyExchangerModeCommand implements Command {
    readonly silent = false;

    private readonly oldMode: EnergyExchangerMode;

    constructor(
        private readonly building: BlueprintBuilding,
        private mode: EnergyExchangerMode
    ) {
        this.oldMode = (
            building.parameters as EnergyExchangerParameters
        ).mode;
    }

    do(_data: BlueprintData, updater: Updater): void {
        (this.building.parameters as EnergyExchangerParameters).mode =
            this.mode;
        updater.updateBuildingIcon.dispatch(this.building);
    }

    undo(_data: BlueprintData, updater: Updater): void {
        (this.building.parameters as EnergyExchangerParameters).mode =
            this.oldMode;
        updater.updateBuildingIcon.dispatch(this.building);
    }

    merge(): boolean {
        // 离散模式切换不合并，理由同 SetTankIoCommand。
        return false;
    }
}
