import {
    InstancedMesh,
    Matrix4,
    Vector3,
    BoxGeometry,
    MeshLambertMaterial,
    Object3D,
} from "three";
import type { Cargos } from "@/Animation/cargos";
import type { CargoAppearanceConfig } from "@/Animation/cargo-types";
import type { BlueprintBuilding } from "@/blueprint/parser";
import type { BuildingModelRef } from "./types";
import { INSERTER_HEIGHT, inserterTrans } from "./geometryHelpers";
import { colorOf } from "./buildingColor";
import { isBelt, isInserter } from "@/data/items";
import { Inserters, INSERTER_FRAME_COLOR } from "@/Animation/inserter";
import { inserterLayout } from "./inserterLayout";
import { InserterGrabbers, INSERTER_MODEL_NAMES, realInserterShape, type RealInserterShape } from "@/Animation/InserterGrabbers";
import { getLoadedGlbModel, loadGlbModel, type LoadedGlbModel } from "@/models/glbLoader";
import { InserterSupports } from "@/Animation/InserterSupports";
import { BELT_CARGO_LIFT, type BeltRenderAnchor } from "./buildBelts";
import { InserterSurfaceResolver } from "./inserterSurface";
import { makeInserterClipPair, type InserterClipPair } from "@/render/inserterClipping";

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
    fallbackAppearance?: CargoAppearanceConfig,
    buildings: BlueprintBuilding[] = [],
    beltAnchors?: ReadonlyMap<number, BeltRenderAnchor>,
    /** 本次实际使用 GLB 渲染的建筑下标（用于选择表面检测模型来源） */
    glbBuildingIndexes?: ReadonlySet<number>
): [Inserters, ...Object3D[]] {
    /** 货物相对基础姿态下移 */
    const CARGO_DROP = 0.1;

    /** 货物末端淡出宽度，占整个运输行程的比例 */
    const INSERTER_CARGO_FADE = 0.15;

    const beamMesh = new Inserters(inserters.length);
    const groups = new Map<string, { model: LoadedGlbModel; entries: Array<{ index: number; shape: RealInserterShape; track: number; clip?: InserterClipPair }> }>();
    let fallbackCount = 0;
    const buildingByIndex = new Map(buildings.map(b => [b.index, b]));
    const isBuildingEnd = (index: number, slot: number) => {
        const target = buildingByIndex.get(index);
        return slot >= 0 && target !== undefined &&
            !isBelt(target.itemId) && !isInserter(target.itemId);
    };
    // 建筑表面检测：逻辑端点不动，只求视觉截断长度与裁剪平面（见 inserterSurface.ts）
    const surfaceResolver = new InserterSurfaceResolver(
        transforms,
        buildingByIndex,
        glbBuildingIndexes
    );

    /**
     * 门形支架：每个非建筑端各一个，由两根立柱、两个底座和一根顶部横梁组成。
     *
     * `InserterSupports` 只在「端点局部空间」里写矩阵（+Y = 球面法线，
     * -Z = 臂轴）。这里传入局部端点后再应用该端点的矩阵，而不是直接传世界坐标：
     * 球面上不同经/纬度的「上」并不等于世界 +Y，按世界坐标生成会让支架
     * 偏离球面法线。建筑端由建筑结构承托，其余端点生成门形支架。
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

    const supportEndpoint = new Vector3();
    const supportAxis = new Vector3(0, 0, -1);
    const endpointPose = (pose: Matrix4, targetIndex: number) => {
        const position = new Vector3().setFromMatrixPosition(pose);
        const anchor = beltAnchors?.get(targetIndex);
        const target = transforms[targetIndex]?.[0];
        const up = anchor?.up.clone() ?? new Vector3().setFromMatrixColumn(pose, 2).normalize();
        if (anchor && target) {
            // 保留蓝图记录的分拣器取放偏移，只同步带面抬升。
            position.add(anchor.position.clone().sub(new Vector3().setFromMatrixPosition(target)));
        }
        return { position, up };
    };

    for (let i = 0; i < inserters.length; i++) {
        const b = inserters[i];

        // 原始姿态与臂长；后续所有结构都只在这个局部空间里偏移
        const original = transforms[b.index];
        const ends = [
            endpointPose(original[0], b.inputObjIdx),
            endpointPose(original[1], b.outputObjIdx),
        ];
        const adjusted = original.map((matrix, j) => matrix.clone().setPosition(ends[j].position));
        const len = inserterTrans(adjusted, trans);
        const buildingEnds = [
            isBuildingEnd(b.inputObjIdx, b.inputFromSlot),
            isBuildingEnd(b.outputObjIdx, b.outputToSlot),
        ];
        const contacts = buildingEnds.map((connected, endIndex) => {
            if (!connected) return null;
            const targetIndex = endIndex === 0 ? b.inputObjIdx : b.outputObjIdx;
            const slot = endIndex === 0 ? b.inputFromSlot : b.outputToSlot;
            return surfaceResolver.resolve(targetIndex, slot, ends, endIndex as 0 | 1);
        });
        const surfaceExtensions = contacts.map(contact => contact?.extension ?? null);
        const clip = contacts.some(contact => contact !== null)
            ? makeInserterClipPair(contacts.map(contact => contact?.plane ?? null))
            : undefined;
        const modelName = INSERTER_MODEL_NAMES[b.modelIndex] ?? INSERTER_MODEL_NAMES[41];
        const model = getLoadedGlbModel(modelName);
        if (!model) void loadGlbModel(modelName);
        const real = model?.scene.getObjectByName("grabber") !== undefined;
        const color = colorOf(b.modelIndex);

        // 接带端与实际带面货物高度对齐，两个端点各自提供姿态。
        const attached = [b.inputObjIdx, b.outputObjIdx].map(index => beltAnchors?.has(index) ?? false);
        const pickupHeights = attached.map(connected => connected ? BELT_CARGO_LIFT : INSERTER_HEIGHT - CARGO_DROP);
        const track = cargosMesh.cargoCount;
        const cargoOptions = {
            inserter: true,
            nativeInserter: real,
            fadeIn: INSERTER_CARGO_FADE,
            fadeOut: INSERTER_CARGO_FADE,
            appearance: appearanceMap?.get(b.index) ?? fallbackAppearance,
        };
        if (attached.some(Boolean) || buildingEnds.some(Boolean)) {
            const points = ends.map((end, j) => end.position.clone().addScaledVector(
                end.up, pickupHeights[j]
            ));
            const forward = points[1].clone().sub(points[0]);
            const distance = forward.length();
            forward.normalize();
            // 控制柄在取货端略微抬升，在放货端回落，保持货物位于横梁下方。
            const rise = Math.min(0.08, distance * 0.12);
            const factor = 3 * rise / Math.max(distance, 1e-6);
            cargosMesh.addTrack({
                ...cargoOptions,
                start: points[0],
                end: points[1],
                up: ends[0].up,
                startUp: ends[0].up,
                endUp: ends[1].up,
                startForward: forward.clone().addScaledVector(ends[0].up, factor).normalize(),
                endForward: forward.clone().addScaledVector(ends[1].up, -factor).normalize(),
                distance,
            });
        } else {
            cargoTrans.copy(trans).multiply(temp.makeTranslation(0, -CARGO_DROP, 0));
            cargosMesh.addTrack({ ...cargoOptions, matrix: cargoTrans, distance: len });
        }

        if (real && model) {
            const group = groups.get(modelName) ?? { model, entries: [] };
            group.entries.push({ index: b.index, shape: realInserterShape(ends, buildingEnds), track, clip });
            groups.set(modelName, group);
            continue;
        }

        // 模型到达前保留静态占位，真实模型加载成功后由原有模型刷新机制替换。
        const layout = inserterLayout(ends, buildingEnds, surfaceExtensions);
        const index = fallbackCount++;
        beamMesh.setMatrixAt(index, layout.beam);
        beamMesh.setColorAt(index, color);
        for (const support of layout.supports)
            supportMesh.addSupport(supportEndpoint, supportAxis, color, support.groundY, support.matrix);
        for (let side = 0; side < layout.frames.length; side++)
            frameMesh.setMatrixAt(index * 2 + side, layout.frames[side]);
        modelRef[b.index] = { mesh: beamMesh, instance: index };
    }

    beamMesh.count = fallbackCount;
    frameMesh.count = fallbackCount * 2;
    beamMesh.instanceMatrix.needsUpdate = true;
    if (beamMesh.instanceColor !== null) {
        beamMesh.instanceColor.needsUpdate = true;
    }

    frameMesh.instanceMatrix.needsUpdate = true;
    supportMesh.update();
    const models = Array.from(groups.values(), group => new InserterGrabbers(group.model, group.entries, modelRef, cargosMesh));
    beamMesh.modelAnimation = phase => {
        for (const model of models) model.update(phase);
    };

    // 首元素是横梁：调用方用它驱动 `cargoMove`，其余是纯视觉结构
    return [beamMesh, supportMesh, frameMesh, ...models];
}
