import {
    InstancedMesh,
    Matrix4,
    Vector3,
    BoxGeometry,
    MeshLambertMaterial,
} from "three";
import type { Cargos } from "@/Animation/cargos";
import type { CargoAppearanceConfig } from "@/Animation/cargo-types";
import type { BlueprintBuilding } from "@/blueprint/parser";
import type { BuildingModelRef } from "./types";
import { INSERTER_HEIGHT, inserterTrans } from "./geometryHelpers";
import { colorOf } from "./buildingColor";
import {
    Inserters,
    INSERTER_ARM_END_EXTEND,
    INSERTER_ARM_END_INSET,
    INSERTER_BEAM_EXTRA_LIFT,
    INSERTER_BEAM_THICKNESS,
    INSERTER_BEAM_WIDTH,
    INSERTER_FRAME_COLOR,
    INSERTER_FRAME_HEIGHT,
    INSERTER_FRAME_WIDTH,
} from "@/Animation/inserter";
import { InserterSupports } from "@/Animation/InserterSupports";

/**
 * 构建所有分拣器的横梁、门形支架与两侧深色轮廓。
 *
 * 从 `buildBuildings` 拆出：只依赖传入的变换矩阵、货物轨迹收集器与 modelRef 表。
 * 返回首元素横梁 mesh，调用方用它驱动 `cargoMove`，其余为纯视觉结构。
 */
export function buildInserters(
    transforms: Matrix4[][],
    inserters: BlueprintBuilding[],
    cargosMesh: Cargos,
    modelRef: BuildingModelRef[],
    appearanceMap?: ReadonlyMap<number, CargoAppearanceConfig>,
    /**
     * 外观主开关关闭时的兜底外观（`PLAIN_CARGO_APPEARANCE`）：
     * 主开关一并关掉堆叠与侧边箭头，由这里传给每条轨迹。
     */
    fallbackAppearance?: CargoAppearanceConfig
): [Inserters, InserterSupports, InstancedMesh] {
    // 横梁抬升 / 臂端外延与内缩取自 `@/Animation/inserter`，
    // 编辑器幽灵预览复用同一组常量（改一处两边同步）
    const BEAM_EXTRA_LIFT = INSERTER_BEAM_EXTRA_LIFT;

    /** 货物相对基础姿态下移 */
    const CARGO_DROP = 0.1;

    /** 货物末端淡出宽度，占整个运输行程的比例 */
    const INSERTER_CARGO_FADE = 0.15;

    const beamMesh = new Inserters(inserters.length);

    /**
     * 门形支架：每个分拣器两端各一个，由两根立柱、两个底座和一根顶部横梁组成。
     *
     * `InserterSupports` 只在「端点局部空间」里写矩阵（+Y = 球面法线，
     * -Z = 臂轴）。这里传入局部端点后再右乘 `trans`，而不是直接传世界坐标：
     * 球面上不同经/纬度的「上」并不等于世界 +Y，按世界坐标生成会让支架
     * 偏离球面法线。两端都固定生成，不读取 `inputObjIdx` / `outputObjIdx`。
     */
    const supportMesh = new InserterSupports(inserters.length);

    // 横梁两侧轮廓：单位盒 + 逐实例缩放。
    const frameMesh = new InstancedMesh(
        new BoxGeometry(1, 1, 1),
        new MeshLambertMaterial({ color: INSERTER_FRAME_COLOR }),
        inserters.length * 2
    );

    // 命名便于场景调试与单测定位（不影响渲染）
    frameMesh.name = "inserterFrames";
    supportMesh.name = "inserterSupports";

    const trans = new Matrix4();
    const temp = new Matrix4();
    const cargoTrans = new Matrix4();
    const beamTrans = new Matrix4();
    const local = new Matrix4();
    const localScale = new Vector3();
    const supportEndpoint = new Vector3();
    const supportAxis = new Vector3(0, 0, -1);

    /**
     * 在分拣器局部空间里放一个盒子：
     * `base * T(x,y,z) * S(sx,sy,sz)`。
     *
     * 所有结构都从 `inserterTrans` 的原始矩阵派生，
     * 四个朝向共用同一套局部坐标，不写死世界 X/Z。
     */
    const setLocalBox = (
        mesh: InstancedMesh,
        index: number,
        base: Matrix4,
        x: number,
        y: number,
        z: number,
        sx: number,
        sy: number,
        sz: number
    ) => {
        local.makeTranslation(x, y, z);
        local.scale(localScale.set(sx, sy, sz));
        local.premultiply(base);
        mesh.setMatrixAt(index, local);
    };

    // 门形支架顶部横梁与主横梁同中心；`trans` 原点已抬到 `INSERTER_HEIGHT`，
    // 所以地面在局部 Y = -INSERTER_HEIGHT。
    const supportTopY = BEAM_EXTRA_LIFT + INSERTER_BEAM_THICKNESS * 0.5;
    const groundY = -INSERTER_HEIGHT;

    // 横梁 / 两侧框架 / 门形支架相对分拣器两端再向外延伸的距离（说明见常量定义）
    const ARM_END_EXTEND = INSERTER_ARM_END_EXTEND;

    for (let i = 0; i < inserters.length; i++) {
        const b = inserters[i];

        // 原始姿态与臂长；后续所有结构都只在这个局部空间里偏移
        const len = inserterTrans(transforms[b.index], trans);
        // 视觉长度比端点中心距多出两端延伸量，用来顶到相邻带面外缘
        const armLen = len + ARM_END_EXTEND * 2;
        const color = colorOf(b.modelIndex);

        // ① 货物：基础姿态下移，横梁缩放不污染货物
        cargoTrans.copy(trans);
        cargoTrans.multiply(temp.makeTranslation(0, -CARGO_DROP, 0));
        cargosMesh.addTrack({
            matrix: cargoTrans,
            distance: len,
            // 分拣器是单件抓放：抓取点淡入、投放点淡出
            fadeIn: INSERTER_CARGO_FADE,
            fadeOut: INSERTER_CARGO_FADE,
            // 外观：映射命中优先，主开关关闭时用兜底（单层、无箭头）
            appearance: appearanceMap?.get(b.index) ?? fallbackAppearance,
        });

        // ② 横梁：抬高 + 沿局部 Z 缩放 + 前推半梁长
        // 几何局部 z ∈ [-0.5, 0.5]；最终覆盖 z ∈ [ARM_END_EXTEND, -(len + ARM_END_EXTEND)]
        beamTrans.copy(trans); // 以分拣器基础姿态为基准，避免复用上一条记录残留的变换
        beamTrans.multiply(temp.makeTranslation(0, BEAM_EXTRA_LIFT, 0)); // 沿局部法线再抬高，与货物拉开垂直间隙
        beamTrans.multiply(temp.makeTranslation(0, 0, ARM_END_EXTEND)); // 先向起点外侧补出延伸量，缩放后两端各多一截
        beamTrans.multiply(temp.makeScale(1, 1, armLen)); // 只在局部 Z（臂轴）拉伸到臂长 + 两端余量，X/Y 不缩放
        beamTrans.multiply(temp.makeTranslation(0, 0, -0.5)); // 平移半个单位，让几何中心从 [-0.5,0.5] 移到 [-1,0]，与臂起点对齐

        beamMesh.setMatrixAt(i, beamTrans); // 写入第 i 个横梁实例的世界矩阵
        beamMesh.setColorAt(i, color); // 写入该实例的逐实例颜色（分拣器元数据色）

        // ③ 两端门形支架：随横梁一起向外延伸，端部仍内缩 0.04
        // 不依据 inputObjIdx / outputObjIdx 判断是否生成。
        const supportZ = [
            ARM_END_EXTEND - INSERTER_ARM_END_INSET,
            -(len + ARM_END_EXTEND - INSERTER_ARM_END_INSET),
        ];

        for (let j = 0; j < 2; j++) {
            supportEndpoint.set(0, supportTopY, supportZ[j]);
            supportMesh.addSupport(
                supportEndpoint,
                supportAxis,
                color,
                groundY
            );
        }

        // `addSupport` 写的是端点局部矩阵（每个端点 5 个实例：2 立柱 +
        // 2 底座 + 1 顶梁），再统一右乘分拣器姿态落回世界空间。
        const supportStart = i * 10;
        for (let k = 0; k < 10; k++) {
            supportMesh.getMatrixAt(supportStart + k, temp);
            temp.premultiply(trans);
            supportMesh.setMatrixAt(supportStart + k, temp);
        }

        // ④ 横梁两侧深色轮廓：贴着梁的 ±X 外沿，坐在梁顶面上
        const frameX =
            INSERTER_BEAM_WIDTH * 0.5 - INSERTER_FRAME_WIDTH * 0.5;
        const frameY =
            BEAM_EXTRA_LIFT + INSERTER_BEAM_THICKNESS * 0.5 + 0.025;

        for (let side = 0; side < 2; side++) {
            setLocalBox(
                frameMesh,
                i * 2 + side,
                trans,
                side === 0 ? -frameX : frameX,
                frameY,
                -len * 0.5,
                INSERTER_FRAME_WIDTH,
                INSERTER_FRAME_HEIGHT,
                armLen
            );
        }

        // 原有拾取引用仍指向横梁
        modelRef[b.index] = {
            mesh: beamMesh,
            instance: i,
        };
    }

    beamMesh.instanceMatrix.needsUpdate = true;
    if (beamMesh.instanceColor !== null) {
        beamMesh.instanceColor.needsUpdate = true;
    }

    frameMesh.instanceMatrix.needsUpdate = true;
    supportMesh.update();

    // 首元素是横梁：调用方用它驱动 `cargoMove`，其余是纯视觉结构
    return [beamMesh, supportMesh, frameMesh];
}
