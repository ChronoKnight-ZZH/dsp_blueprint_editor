import type { BlueprintBuilding } from "@/blueprint/parser";

/**
 * 一次拓扑变更的增量渲染描述（全局刷新优化 P1）。
 *
 * 定义在 `blueprint` 层而不是 `render/command`：`lib` 发布层要消费它，
 * 但不能依赖带 Vue 运行时的命令队列模块（见 ESLint 的 no-restricted-imports）。
 * 命令可以选择性返回它；编辑器据此只更新受影响的渲染层，
 * 而不是整场 `buildBuildings + buildBVH + buildReforms`。
 * 旧命令不实现时保持原有「整场重建」语义。
 */
export interface RenderDelta {
    /** 删除的旧数组下标（升序） */
    removed: number[];
    /** 旧下标 → 新下标；-1 表示删除。仅用于测试/诊断，增量路径按建筑对象匹配 */
    indexMap: Int32Array;
    /** 被删除的建筑对象（旧引用，undo 时原样插回） */
    removedBuildings: BlueprintBuilding[];
    /** 新增建筑（追加在尾部） */
    added: BlueprintBuilding[];
    /** 连接发生变化、需要重算货物外观的建筑（旧下标） */
    relinked: number[];
    /** 需要重建的渲染层 */
    dirty: {
        boxes: boolean;
        transport: boolean;
        icons: boolean;
        subscripts: boolean;
        bvh: boolean;
        reforms: boolean;
    };
}

export function createRenderDelta(): RenderDelta {
    return {
        removed: [],
        indexMap: new Int32Array(0),
        removedBuildings: [],
        added: [],
        relinked: [],
        dirty: {
            boxes: false,
            transport: false,
            icons: false,
            subscripts: false,
            bvh: false,
            reforms: false,
        },
    };
}
