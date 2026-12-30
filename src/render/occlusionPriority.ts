/**
 * 建筑模型与分拣器的屏幕遮挡优先级。
 *
 * 分拣器连接建筑时，臂端/顶梁会伸进建筑模型内部；只看几何深度时，伸到
 * 建筑外表面之前的那一段会盖在建筑上。这里用 stencil 明确优先级：
 * - 建筑模型先画（`BUILDING_RENDER_ORDER`），在通过深度测试的像素写 stencil=1；
 * - 分拣器后画（`SORTER_RENDER_ORDER`），只允许在 stencil=0 的像素落笔。
 *
 * 其它物体（传送带、货物、图标）不受影响，仍按各自原有深度/排序绘制。
 * 仅修改材质状态与 `renderOrder`，不改变几何、拾取或阴影。
 */
import {
    AlwaysStencilFunc,
    EqualStencilFunc,
    KeepStencilOp,
    Mesh,
    ReplaceStencilOp,
} from "three";
import type { Material, Object3D } from "three";

/** 建筑写入 stencil 的标记值 */
const BUILDING_STENCIL_REF = 1;

/** 建筑先于分拣器；图标层是 10/11，幽灵预览是 9，均不受影响 */
export const BUILDING_RENDER_ORDER = 1;
export const SORTER_RENDER_ORDER = 2;

function forEachMaterial(
    material: Material | Material[] | null | undefined,
    fn: (material: Material) => void
): void {
    if (material === null || material === undefined) return;
    if (Array.isArray(material)) {
        for (const item of material) fn(item);
        return;
    }
    fn(material);
}

/** 建筑模型：写 stencil 标记，并保证先于分拣器绘制 */
export function markBuildingOccluder(object: Object3D): void {
    object.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        child.renderOrder = BUILDING_RENDER_ORDER;
        forEachMaterial(child.material, (material) => {
            material.stencilWrite = true;
            material.stencilFunc = AlwaysStencilFunc;
            material.stencilRef = BUILDING_STENCIL_REF;
            material.stencilFuncMask = 0xff;
            material.stencilWriteMask = 0xff;
            material.stencilFail = KeepStencilOp;
            material.stencilZFail = KeepStencilOp;
            material.stencilZPass = ReplaceStencilOp;
        });
    });
}

/** 分拣器：只测试建筑标记，不写 stencil；落在建筑像素上的片元直接丢弃 */
export function markSorterOccluded(object: Object3D): void {
    object.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        child.renderOrder = SORTER_RENDER_ORDER;
        forEachMaterial(child.material, (material) => {
            material.stencilWrite = true;
            material.stencilFunc = EqualStencilFunc;
            material.stencilRef = 0;
            material.stencilFuncMask = 0xff;
            material.stencilWriteMask = 0;
            material.stencilFail = KeepStencilOp;
            material.stencilZFail = KeepStencilOp;
            material.stencilZPass = KeepStencilOp;
        });
    });
}
