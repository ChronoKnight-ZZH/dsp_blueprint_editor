import { BlueprintBuilding, BlueprintData } from "@/blueprint/parser";
import { onUnmounted, onMounted, ref } from "vue";
import type { RenderDelta } from "@/blueprint/renderDelta";

export type { RenderDelta } from "@/blueprint/renderDelta";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class EventDispatcher<TArgs extends Array<any>> {
    private callbacks = new Set<(...args: TArgs) => void>();
    on(callback: (...args: TArgs) => void) {
        this.callbacks.add(callback);
    }
    onMounted(callback: (...args: TArgs) => void) {
        onMounted(() => this.callbacks.add(callback));
        onUnmounted(() => this.callbacks.delete(callback));
    }
    dispatch(...args: TArgs) {
        for (const cb of this.callbacks) {
            cb(...args);
        }
    }
    /** 清空所有回调，防止 registerUpdater 在重建时重复注册 */
    clear() {
        this.callbacks.clear();
    }
}

export class Updater {
    updateBuildingIcon = new EventDispatcher<[b: BlueprintBuilding]>();
    updateBeltIcon = new EventDispatcher<[b: BlueprintBuilding]>();
    updateBeltIconSubscript = new EventDispatcher<[b: BlueprintBuilding]>();
    updateSorterIcon = new EventDispatcher<[b: BlueprintBuilding]>();

    /**
     * 建筑信息面板的增量刷新通道（当前用于四向分流器）：
     * "优先输入/输出"与"筛选物品"改动后派发，SpitterInfo 借此 bump 版本号重算
     * （`props.building` 是原始对象，直接改字段不会触发 Vue 响应式）。
     */
    updateStationInfo = new EventDispatcher<[b: BlueprintBuilding]>();

    /** 清空所有 dispatcher 的回调（场景重建前调用，避免陈旧回调引用已销毁的 AllBuildings） */
    clearAll() {
        this.updateBuildingIcon.clear();
        this.updateBeltIcon.clear();
        this.updateBeltIconSubscript.clear();
        this.updateSorterIcon.clear();
        this.updateStationInfo.clear();
    }
}

export interface Command {
    do(data: BlueprintData, updater: Updater): void;
    undo(data: BlueprintData, updater: Updater): void;
    merge(c: Command): boolean;
    /**
     * true  = 只改图标/颜色/文字/纯数据，不改变几何/拓扑 → 触发 stateVersion++，不触发 execVersion++
     * false = 改了几何/拓扑（模型/尺寸/位置/连接关系/数组增删） → 触发 execVersion++，3D 层重建
     * 省略等价于 false
     */
    readonly silent?: boolean;
    /**
     * 可选增量描述：`do()` 之后调用。返回非 null 时编辑器尝试只更新脏层；
     * 返回 null/未实现等价于整场重建。
     */
    getRenderDelta?(): RenderDelta | null;
}

export class CommandQueue {
    private _maxSize = 256;
    public get maxSize() {
        return this._maxSize;
    }
    public set maxSize(value) {
        this._maxSize = value;
        this.trim();
    }

    /**
     * 状态版本号：每次命令（无论 silent 与否）都递增。
     * 用于通知 App.vue 蓝图代码需要重新生成（codeExpired）。
     */
    public readonly stateVersion = ref(0);
    /**
     * 执行版本号：仅非 silent 命令递增。
     * 保留给侧栏/统计等「拓扑可能变化」的消费者（App.vue 的邻接表）；
     * 3D 场景不再直接依赖它，见 `sceneVersion` / `deltaVersion`。
     */
    public readonly execVersion = ref(0);
    /**
     * 整场重建版本号：仅「无法增量」的非 silent 命令递增。
     * BlueprintEditor 的 `b` 只依赖它 + modelVersion，删除类命令改走 delta。
     */
    public readonly sceneVersion = ref(0);
    /** 增量渲染版本号：有待消费的 `RenderDelta` 时递增 */
    public readonly deltaVersion = ref(0);
    public readonly updater;
    constructor(public readonly data: BlueprintData) {
        this.updater = new Updater();
    }

    // commands:         c1 c2 c3
    // currentPosition: 0  1  2  3
    private commands: Command[] = [];
    private currentPosition = 0;

    /** 尚未被编辑器消费的增量描述（同一帧内多条命令会合并应用） */
    private pendingDeltas: RenderDelta[] = [];
    private batchDepth = 0;
    private batchNonSilent = false;
    private batchFull = false;
    private batchDelta = false;

    /**
     * 取出并清空待应用的增量描述。
     *
     * 编辑器按顺序读取；调用方应在一次刷新里消费完，避免跨帧残留。
     */
    public consumeRenderDeltas(): RenderDelta[] {
        const list = this.pendingDeltas;
        this.pendingDeltas = [];
        return list;
    }

    /**
     * 强制下一次整场重建（增量路径发现无法安全处理时由编辑器调用）。
     */
    public forceSceneRebuild() {
        this.pendingDeltas = [];
        this.sceneVersion.value++;
    }

    /**
     * 批次执行：批次内只递增一次版本号。
     *
     * 连续删除 / 批量替换等「一个用户动作 = 多条命令」的场景使用，
     * 避免每条命令都触发一次 3D 刷新。批次内只要出现一条不可增量的命令，
     * 整批按整场重建处理。
     */
    public batch<T>(fn: () => T): T {
        if (this.batchDepth === 0) {
            this.batchNonSilent = false;
            this.batchFull = false;
            this.batchDelta = false;
        }
        this.batchDepth++;
        try {
            return fn();
        } finally {
            this.batchDepth--;
            if (this.batchDepth === 0 && this.batchNonSilent) {
                this.execVersion.value++;
                if (this.batchFull) {
                    this.pendingDeltas = [];
                    this.sceneVersion.value++;
                } else if (this.batchDelta) {
                    this.deltaVersion.value++;
                }
            }
        }
    }

    /** 非 silent 命令的版本号分发（push 路径） */
    private notifyCommand(c: Command) {
        const delta = c.getRenderDelta?.() ?? null;
        if (this.batchDepth > 0) {
            this.batchNonSilent = true;
            if (delta !== null) {
                this.pendingDeltas.push(delta);
                this.batchDelta = true;
            } else {
                // 有整场重建就忽略批内增量（重建会从当前数据重新构建）
                this.batchFull = true;
            }
            return;
        }
        this.execVersion.value++;
        if (delta !== null) {
            this.pendingDeltas.push(delta);
            this.deltaVersion.value++;
        } else {
            this.sceneVersion.value++;
        }
    }

    /** 不可增量的非 silent 变更（undo / redo / 强制） */
    private notifyFullRebuild() {
        if (this.batchDepth > 0) {
            this.batchNonSilent = true;
            this.batchFull = true;
            return;
        }
        this.execVersion.value++;
        this.pendingDeltas = [];
        this.sceneVersion.value++;
    }

    private trim() {
        if (this.maxSize < this.commands.length) {
            const n = Math.min(
                this.commands.length - this.maxSize,
                this.currentPosition
            );
            this.commands.splice(0, n);
            this.currentPosition -= n;
            this.stateVersion.value++;
        }
    }

    public push(c: Command) {
        this.commands.splice(this.currentPosition);
        c.do(this.data, this.updater);
        if (
            this.currentPosition > 0 &&
            this.commands[this.currentPosition - 1].merge(c)
        )
            return;
        this.commands.push(c);
        this.currentPosition++;
        this.trim();
        this.stateVersion.value++;
        if (!c.silent) this.notifyCommand(c);
    }

    public canUndo() {
        this.stateVersion.value;
        return this.currentPosition > 0;
    }

    public undo() {
        if (!this.canUndo()) return false;
        const cmd = this.commands[--this.currentPosition];
        cmd.undo(this.data, this.updater);
        this.stateVersion.value++;
        if (!cmd.silent) this.notifyFullRebuild();
        return true;
    }

    public canRedo() {
        this.stateVersion.value;
        return this.currentPosition < this.commands.length;
    }

    public redo() {
        if (!this.canRedo()) return false;
        const cmd = this.commands[this.currentPosition++];
        cmd.do(this.data, this.updater);
        this.stateVersion.value++;
        if (!cmd.silent) this.notifyFullRebuild();
        return true;
    }
}
