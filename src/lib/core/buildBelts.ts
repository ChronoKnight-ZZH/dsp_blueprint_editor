import {
    BufferGeometry,
    Float32BufferAttribute,
    Mesh,
    DoubleSide,
    Matrix4,
    Vector3,
    Color,
    Object3D,
    MeshLambertMaterial,
} from "three";
import { CARGO_FADE, CARGO_LIFT_ABOVE_SURFACE } from "@/Animation/cargos";
import type { Cargos } from "@/Animation/cargos";
import { CARGO_APPEARANCE_MAP } from "@/Animation/cargo-config";

import type { BlueprintBuilding } from "@/blueprint/parser";
import type { BuildingModelRef } from "./types";
import { colorOf } from "./buildingColor";

/**
 * 条带 ribbon 的挤出厚度（世界单位）：带状网格的顶面 = 节点平面 + 该值。
 *
 * 带身、半圆端帽与弧形护栏共用这一个厚度，避免各部件之间出现台阶或缝隙。
 */
const BELT_RIBBON_THICKNESS = 0.05;

/** 条带货物中心相对节点平面的抬升：带厚 + 货半高 + 视觉间隙。 */
const BELT_CARGO_LIFT = BELT_RIBBON_THICKNESS + CARGO_LIFT_ABOVE_SURFACE;

/**
 * 传送带货物的外观。
 *
 * 蓝图里的传送带建筑只记录带级（2001～2003），不记录带上实际跑什么货物，
 * 所以这里统一使用 1101（铁块）的颜色 / 材质，并临时把堆叠与箭头拉满
 * （4 层、每侧 3 个）用于验证外观系统；等运行时有货物 ID 后，再把这里
 * 换成按货物 ID 取 `CARGO_APPEARANCE_MAP[id]`，让货物自己决定堆叠 / 箭头。
 *
 * 回退：基础外观取决于数据表里是否登记了 1101。未登记时整体回退到默认
 * 外观（单层 / 无箭头 / 无图标 / 米白），不强行套用堆叠与箭头 ——
 * 否则会得到「有堆叠、却没有对应颜色 / 图标」的半成品状态。
 */
const BELT_CARGO_BASE_APPEARANCE = CARGO_APPEARANCE_MAP[0];

const BELT_CARGO_APPEARANCE = BELT_CARGO_BASE_APPEARANCE
    ? {
          ...BELT_CARGO_BASE_APPEARANCE,
          stack: 4,
          arrows: 3,
      }
    : undefined;

/**
 * 构建所有传送带的条带网格（带身 / 端帽 / 护栏 / 方向箭头）。
 *
 * 从 `buildBuildings` 拆出：只依赖传入的变换矩阵、货物轨迹收集器与 modelRef 表，
 * 不再访问其他建筑的构建状态，便于单独阅读与测试。
 */
export function buildBelts(
    transforms: Matrix4[][],
    belts: BlueprintBuilding[],
    cargosMesh: Cargos,
    modelRef: BuildingModelRef[]
): Object3D[] {
    const objects: Object3D[] = [];

    const linkThickness = BELT_RIBBON_THICKNESS;
    {
        // 带宽 0.7（halfWidth 为半宽）。每个连接节点共用同一截面，
        // 并从节点 Matrix4 读取实际带面朝向，包含 planet.ts 中应用的 roll。
        const halfWidth = 0.35;
        const beltSurfaceColor = new Color(0x4a4744);
        const beltBottomColor = new Color(0x4a4744);
        const miterLimit = 4;
        const capSegments = 12;
        const railCapSegments = 8;
        const railWidth = 0.045;
        const railHeight = 0.032;
        const railSurfaceLift = 0.0015;
        const junctionRailInset = 0.16;
        const p1 = new Vector3();
        const p2 = new Vector3();
        const direction = new Vector3();
        const axisX = new Vector3();
        const axisY = new Vector3();
        const axisZ = new Vector3();

        type EndpointFrame = {
            side: Vector3;
            normal: Vector3;
        };
        type BeltLink = {
            source: number;
            target: number;
            creationOrder: number;
            outputToSlot: number;
            /** 连接两端同 (x,y)、仅 z 不同 => 竖直堆叠段 */
            vertical: boolean;
            start: Vector3;
            end: Vector3;
            tangent: Vector3;
            startFrame: EndpointFrame;
            endFrame: EndpointFrame;
            color: Color;
        };
        type BeltNodeFrame = { sideOffset: Vector3; normal: Vector3 };

        const getEndpointFrame = (
            matrix: Matrix4,
            tangent: Vector3
        ): EndpointFrame => {
            matrix.extractBasis(axisX, axisY, axisZ);

            // 竖直堆叠段：切线≈局部 +Z（径向），带面法线无法由 +Z 投影得到，
            // 改用水平侧向 axisX 构造稳定帧，避免两端各自退化产生隐性拧转。
            if (Math.abs(axisZ.dot(tangent)) > 0.999) {
                const side = axisX
                    .clone()
                    .addScaledVector(tangent, -axisX.dot(tangent));
                if (side.lengthSq() < 1e-8) {
                    side
                        .copy(axisY)
                        .addScaledVector(tangent, -axisY.dot(tangent));
                }
                if (side.lengthSq() < 1e-8) {
                    side.set(1, 0, 0).addScaledVector(tangent, -tangent.x);
                }
                side.normalize();
                // 与水平段保持同号约定：normal = side × tangent。
                const normal = new Vector3()
                    .crossVectors(side, tangent)
                    .normalize();
                return { side, normal };
            }

            // 局部 +Z 是 Matrix4 中的实际带面法线（已包含 roll）。
            // 投影到垂直于连接切线的平面，保证截面与带段相接。
            const normal = axisZ
                .clone()
                .addScaledVector(tangent, -axisZ.dot(tangent));
            if (normal.lengthSq() < 1e-8) {
                // 极端姿态下法线与切线近乎平行，改用矩阵局部 +X 恢复框架。
                const side = axisX
                    .clone()
                    .addScaledVector(tangent, -axisX.dot(tangent));
                if (side.lengthSq() < 1e-8) {
                    side.set(1, 0, 0).addScaledVector(tangent, -tangent.x);
                }
                side.normalize();
                normal.crossVectors(side, tangent).normalize();
                return { side, normal };
            }
            normal.normalize();
            const side = new Vector3()
                .crossVectors(tangent, normal)
                .normalize();

            return { normal, side };
        };

        /** 切线是否≈节点径向（同 (x,y) 仅 z 不同的竖直堆叠段） */
        const isVerticalTangent = (
            matrix: Matrix4,
            tangent: Vector3
        ): boolean => {
            matrix.extractBasis(axisX, axisY, axisZ);
            return Math.abs(axisZ.dot(tangent)) > 0.999;
        };

        /**
         * 滚转支撑抬升：按滚转后的带面截面（含两侧护栏外扩）求最低点，
         * 把节点沿球面径向外移，使最低边缘刚好落在球面上。
         *
         * tilt = 0 时最低点就在节点平面上，返回 0，保持原有高度不变。
         */
        const getSupportLift = (
            center: Vector3,
            side: Vector3,
            normal: Vector3,
            halfSpan: number
        ): number => {
            const radial = center.clone().normalize();
            if (radial.lengthSq() < 1e-8) return 0;

            const sideUnit = side.clone().normalize();
            const normalUnit = normal.clone().normalize();
            if (
                sideUnit.lengthSq() < 1e-8 ||
                normalUnit.lengthSq() < 1e-8
            )
                return 0;

            const railOuter = halfSpan + railWidth;
            const railBase = linkThickness + railSurfaceLift;
            // 截面四角 + 低侧护栏外沿：足以覆盖带面、侧壁和护栏的最低点。
            const samples: Array<[number, number]> = [
                [-halfSpan, 0],
                [halfSpan, 0],
                [-halfSpan, linkThickness],
                [halfSpan, linkThickness],
                [-railOuter, railBase],
                [railOuter, railBase],
            ];

            let minOffset = Infinity;
            for (const [lateral, height] of samples) {
                const offset = sideUnit
                    .clone()
                    .multiplyScalar(lateral)
                    .addScaledVector(normalUnit, height)
                    .dot(radial);
                minOffset = Math.min(minOffset, offset);
            }

            // 只有真正低于球面时才抬升；+2mm 避免与地面网格 z-fighting。
            return minOffset < 0 ? -minOffset + 0.002 : 0;
        };

        const links: BeltLink[] = [];
        const incoming = new Map<number, BeltLink[]>();
        const outgoing = new Map<number, BeltLink[]>();

        // 先收集连接图。带段起点和终点分别读取两端节点的最终矩阵姿态。
        for (let beltOrder = 0; beltOrder < belts.length; beltOrder++) {
            const belt = belts[beltOrder];
            if (belt.outputObjIdx < 0) continue;
            const target = transforms[belt.outputObjIdx];
            if (target === undefined || target[0] === undefined) continue;

            p1.setFromMatrixPosition(transforms[belt.index][0]);
            p2.setFromMatrixPosition(target[0]);
            direction.subVectors(p2, p1);
            const len = direction.length();
            if (len < 1e-6) continue;

            const tangent = direction.multiplyScalar(1 / len).clone();
            const edge: BeltLink = {
                source: belt.index,
                target: belt.outputObjIdx,

                creationOrder: beltOrder,
                outputToSlot: belt.outputToSlot,
                vertical: isVerticalTangent(
                    transforms[belt.index][0],
                    tangent
                ),

                start: p1.clone(),
                end: p2.clone(),
                tangent,
                startFrame: getEndpointFrame(
                    transforms[belt.index][0],
                    tangent
                ),
                endFrame: getEndpointFrame(target[0], tangent),
                color: colorOf(belt.modelIndex),
            };
            links.push(edge);

            const out = outgoing.get(edge.source) ?? [];
            out.push(edge);
            outgoing.set(edge.source, out);
            const inc = incoming.get(edge.target) ?? [];
            inc.push(edge);
            incoming.set(edge.target, inc);
        }

        // 孤立带子格由两个半圆端帽合成传送带半径的整圆；有连接的格由
        // 跑道形条带端帽覆盖，不再需要端点圆柱。
        const linkedBelts = new Set<number>();
        for (const edge of links) {
            linkedBelts.add(edge.source);
            linkedBelts.add(edge.target);
        }

        const isolatedBelts = belts.filter((b) => !linkedBelts.has(b.index));
        for (const b of belts) {
            // 带子不再依赖 InstancedMesh 实例做 modelRef，
            // 返回节点 base 矩阵即可满足 getBuildingModel 与定位需求。
            modelRef[b.index] = { matrix: transforms[b.index][0].clone() };
        }

        // 连接图收齐后再建货物：淡出必须按端点拓扑决定，不能只看单条边。
        //
        // 所有货物共用一个 `cargoMove`，相邻段的货物在节点处是「一件停住、下一件接力」的
        // 交接关系，所以中段两端都不该缩放；只有链条真的断掉的地方才淡：
        //   - 起点淡入：该节点没有入边 → 没有前一段货物接班，否则会看到段尾瞬移回段首；
        //   - 终点淡出：该节点没有出边 → 没有后一段货物接班。
        // （实际 addTrack 放在滚转支撑抬升之后，保证货物与带面共用同一组端点。）

        if (links.length || isolatedBelts.length) {
            const nodeFrames = new Map<number, BeltNodeFrame>();
            const nodeIds = new Set<number>();
            for (const edge of links) {
                nodeIds.add(edge.source);
                nodeIds.add(edge.target);
            }

            for (const nodeId of nodeIds) {
                const ins = incoming.get(nodeId) ?? [];
                const outs = outgoing.get(nodeId) ?? [];
                const incidentFrames: EndpointFrame[] = [
                    ...ins.map((edge) => edge.endFrame),
                    ...outs.map((edge) => edge.startFrame),
                ];
                if (!incidentFrames.length) continue;

                // 竖直堆叠段与水平段不在同一平面，不能共用同一次 Miter：
                // 有水平段时只用水平段的截面；纯竖直节点才退回自身边帧。
                const horizontalFrames: EndpointFrame[] = [
                    ...ins
                        .filter((edge) => !edge.vertical)
                        .map((edge) => edge.endFrame),
                    ...outs
                        .filter((edge) => !edge.vertical)
                        .map((edge) => edge.startFrame),
                ];
                const sideFrames =
                    horizontalFrames.length > 0
                        ? horizontalFrames
                        : incidentFrames;

                const referenceSide = sideFrames[0].side.clone();

                // 法线以节点自身矩阵的 +Z 为基准（保留 blueprint roll），
                // 只叠加同平面的水平边帧；纯竖直节点没有可用的径向带面，
                // 退回该段自己的水平墙面法线。竖直边帧永远不参与平均。
                transforms[nodeId][0].extractBasis(axisX, axisY, axisZ);
                const normal = axisZ.clone();
                if (horizontalFrames.length > 0) {
                    for (const frame of horizontalFrames) {
                        const n = frame.normal.clone();
                        if (normal.dot(n) < 0) n.negate();
                        normal.add(n);
                    }
                    if (normal.lengthSq() < 1e-8) {
                        normal.copy(horizontalFrames[0].normal);
                    }
                } else {
                    normal.copy(incidentFrames[0].normal);
                }
                normal.normalize();

                // 转弯节点只用同平面边帧的侧向量做 miter 平均，形成共享截面边界。
                const sideSum = new Vector3();
                for (const frame of sideFrames) {
                    // side 已经由运输方向 × 带面法线确定方向。
                    // 不再根据 side 点积决定是否翻转。
                    sideSum.add(frame.side);
                }
                if (sideSum.lengthSq() < 1e-8) {
                    sideSum.copy(referenceSide);
                }
                sideSum.normalize();

                // 保持截面宽度方向与实际带面法线正交。
                sideSum.addScaledVector(normal, -sideSum.dot(normal));
                if (sideSum.lengthSq() < 1e-8) {
                    sideSum.copy(referenceSide);
                    sideSum.addScaledVector(normal, -sideSum.dot(normal));
                }
                sideSum.normalize();

                const sideProjections = sideFrames.map((frame) =>
                    Math.abs(sideSum.dot(frame.side))
                );
                const denom = Math.max(0.25, Math.min(...sideProjections));
                const miterLength = Math.min(
                    halfWidth / denom,
                    halfWidth * miterLimit
                );
                const sideOffset = sideSum.multiplyScalar(miterLength);
                // 再正交化一次，确保 0.05 厚度沿节点局部带面法线挤出。
                normal
                    .addScaledVector(
                        sideSum,
                        -normal.dot(sideSum) / sideSum.lengthSq()
                    )
                    .normalize();

                nodeFrames.set(nodeId, { sideOffset, normal });
            }

            // ============================================================
            // 滚转支撑抬升
            //
            // 带面法线保留 blueprint tilt 的 roll，但整条带子要沿球面径向外移：
            // 每个节点按“滚转后的截面最低点（含护栏外扩）”求位移，再取所有
            // 相邻段的包络最大值，保证任一入射/出射方向都不会切入球面。
            // ============================================================
            const nodeLift = new Map<number, number>();
            const nodeCenter = new Vector3();

            for (const [nodeId, nodeFrame] of nodeFrames) {
                const ins = incoming.get(nodeId) ?? [];
                const outs = outgoing.get(nodeId) ?? [];
                // 纯竖直列没有铺在球面上的水平截面，抬升会把整列墙段
                // 沿径向顶起；保持节点原高度，避免竖直堆叠整体漂移。
                const hasHorizontalIncident =
                    ins.some((edge) => !edge.vertical) ||
                    outs.some((edge) => !edge.vertical);
                if (!hasHorizontalIncident) continue;

                nodeCenter.setFromMatrixPosition(transforms[nodeId][0]);
                const halfSpan = Math.max(
                    halfWidth,
                    nodeFrame.sideOffset.length()
                );

                let lift = getSupportLift(
                    nodeCenter,
                    nodeFrame.sideOffset,
                    nodeFrame.normal,
                    halfSpan
                );
                // 相邻段各自的滚转截面取最大值：交界处任一侧都不允许穿地。
                for (const edge of ins) {
                    lift = Math.max(
                        lift,
                        getSupportLift(
                            nodeCenter,
                            edge.endFrame.side,
                            edge.endFrame.normal,
                            halfSpan
                        )
                    );
                }
                for (const edge of outs) {
                    lift = Math.max(
                        lift,
                        getSupportLift(
                            nodeCenter,
                            edge.startFrame.side,
                            edge.startFrame.normal,
                            halfSpan
                        )
                    );
                }
                if (lift > 0) nodeLift.set(nodeId, lift);
            }

            // 孤立格没有连接边，用它自身矩阵的滚转截面计算。
            for (const b of isolatedBelts) {
                transforms[b.index][0].extractBasis(axisX, axisY, axisZ);
                nodeCenter.setFromMatrixPosition(transforms[b.index][0]);
                const lift = getSupportLift(
                    nodeCenter,
                    axisY,
                    axisZ,
                    halfWidth
                );
                if (lift > 0) nodeLift.set(b.index, lift);
            }

            // 把支撑位移写回带段端点，并按抬升后的弦重新求切线与端点 frame，
            // 避免端帽朝向与带身实际方向错开。
            for (const edge of links) {
                const startLift = nodeLift.get(edge.source) ?? 0;
                if (startLift > 0) {
                    edge.start.addScaledVector(
                        edge.start.clone().normalize(),
                        startLift
                    );
                }
                const endLift = nodeLift.get(edge.target) ?? 0;
                if (endLift > 0) {
                    edge.end.addScaledVector(
                        edge.end.clone().normalize(),
                        endLift
                    );
                }

                direction.subVectors(edge.end, edge.start);
                const len = direction.length();
                if (len < 1e-6) continue;
                edge.tangent = direction.multiplyScalar(1 / len).clone();
                edge.vertical = isVerticalTangent(
                    transforms[edge.source][0],
                    edge.tangent
                );
                edge.startFrame = getEndpointFrame(
                    transforms[edge.source][0],
                    edge.tangent
                );
                edge.endFrame = getEndpointFrame(
                    transforms[edge.target][0],
                    edge.tangent
                );
            }

            // 节点运输切线：穿过该节点的所有带段切线相加。
            // 直段保持原方向，90° 转弯得到角平分线；相邻两段在同一节点共用它，
            // 货物的 Bézier 轨迹因此跨段连续。分叉节点不跨路线平均 —— 各走各的边，
            // 否则 T 字口会把两条不同去向的货物拧向中间。
            const nodeFlow = new Map<number, Vector3>();
            for (const nodeId of nodeIds) {
                const ins = incoming.get(nodeId) ?? [];
                const outs = outgoing.get(nodeId) ?? [];
                if (ins.length + outs.length !== 2) continue;
                const flow = new Vector3();
                for (const edge of ins) flow.add(edge.tangent);
                for (const edge of outs) flow.add(edge.tangent);
                if (flow.lengthSq() > 1e-8) {
                    nodeFlow.set(nodeId, flow.normalize());
                }
            }

            // 「混合节点」= 至少接了一条非竖直边（水平 / 坡度 / 转弯）。
            // 竖直段在这种节点上必须与水平段共用节点法线，否则接缝处货物 up
            // 会从径向硬跳到水平墙面法线，抬升方向翻转 → 位置瞬移 + 闪烁。
            // 只有全部邻居都是竖直段的节点才保留该段自身的墙面法线（整列贴墙）。
            const mixedNodes = new Set<number>();
            for (const edge of links) {
                if (edge.vertical) continue;
                mixedNodes.add(edge.source);
                mixedNodes.add(edge.target);
            }

            // 两端的法线取带身共用的节点 frame，确保接缝两侧位置与法线连续。
            for (const edge of links) {
                const startFrame = nodeFrames.get(edge.source);
                const endFrame = nodeFrames.get(edge.target);
                if (startFrame === undefined || endFrame === undefined)
                    continue;
                // 竖直段在纯竖直节点上用自身水平法线当承托面（合并法线是径向，
                // 沿它会与行进方向重合而退化）；混合节点上改用共享节点法线，
                // 由着色器在段内做翻面过渡。
                const startUp =
                    edge.vertical && !mixedNodes.has(edge.source)
                        ? edge.startFrame.normal
                        : startFrame.normal;
                const endUp =
                    edge.vertical && !mixedNodes.has(edge.target)
                        ? edge.endFrame.normal
                        : endFrame.normal;
                cargosMesh.addTrack({
                    start: edge.start,
                    end: edge.end,
                    up: edge.startFrame.normal,
                    startUp,
                    endUp,
                    startForward: nodeFlow.get(edge.source) ?? edge.tangent,
                    endForward: nodeFlow.get(edge.target) ?? edge.tangent,
                    vertical: edge.vertical,
                    distance: edge.start.distanceTo(edge.end),
                    fadeIn: incoming.has(edge.source) ? 0 : CARGO_FADE,
                    fadeOut: outgoing.has(edge.target) ? 0 : CARGO_FADE,
                    lift: BELT_CARGO_LIFT,
                    appearance: BELT_CARGO_APPEARANCE,
                });
            }

            const positions: number[] = [];
            const colors: number[] = [];
            // 带身顶面 6 个顶点的法线要在 `computeVertexNormals()` 之后覆写：
            // 三角面硬法线在坡口处与货物底面法线最多差 ~15°，着色会出现一条亮/暗折痕。
            const topSurfaceNormals: Array<{
                index: number;
                start: Vector3;
                end: Vector3;
            }> = [];
            const addVertex = (v: Vector3, color: Color) => {
                positions.push(v.x, v.y, v.z);
                colors.push(color.r, color.g, color.b);
            };
            const addTriangle = (
                a: Vector3,
                b: Vector3,
                c: Vector3,
                color: Color
            ) => {
                addVertex(a, color);
                addVertex(b, color);
                addVertex(c, color);
            };
            const addQuad = (
                a: Vector3,
                b: Vector3,
                c: Vector3,
                d: Vector3,
                color: Color,
                reverse = false
            ) => {
                if (reverse) {
                    addTriangle(a, c, b, color);
                    addTriangle(a, d, c, color);
                } else {
                    addTriangle(a, b, c, color);
                    addTriangle(a, c, d, color);
                }
            };
            /**
             * 退化三角面过滤：只给交会补面这类可选的扇形剖分使用，
             * 不替换普通带身 / 端帽的 addTriangle，避免改变既有三角面布局。
             */
            const addSafeTriangle = (
                a: Vector3,
                b: Vector3,
                c: Vector3,
                color: Color
            ) => {
                const ab = new Vector3().subVectors(b, a);
                const ac = new Vector3().subVectors(c, a);
                if (ab.cross(ac).lengthSq() < 1e-16) return;
                addTriangle(a, b, c, color);
            };

            // ============================================================
            // 双侧类型色边框：低矮、窄幅，明确传送带边缘但不再形成高护栏。
            // 边框颜色继承当前传送带类型色，T 字节点附近仍会收短避让。
            // ============================================================
            const railPositions: number[] = [];
            const railColors: number[] = [];

            type RailSection = {
                innerBottom: Vector3;
                outerBottom: Vector3;
                innerTop: Vector3;
                outerTop: Vector3;
            };

            const addRailTriangle = (
                a: Vector3,
                b: Vector3,
                c: Vector3,
                color: Color
            ) => {
                railPositions.push(
                    a.x,
                    a.y,
                    a.z,
                    b.x,
                    b.y,
                    b.z,
                    c.x,
                    c.y,
                    c.z
                );
                for (let i = 0; i < 3; i++) {
                    railColors.push(color.r, color.g, color.b);
                }
            };

            const addRailQuad = (
                a: Vector3,
                b: Vector3,
                c: Vector3,
                d: Vector3,
                color: Color
            ) => {
                addRailTriangle(a, b, c, color);
                addRailTriangle(a, c, d, color);
            };

            const makeRailSection = (
                base: Vector3,
                normal: Vector3,
                outward: Vector3
            ): RailSection => {
                const innerBottom = base
                    .clone()
                    .addScaledVector(normal, railSurfaceLift);
                const outerBottom = innerBottom
                    .clone()
                    .addScaledVector(outward, railWidth);
                const innerTop = innerBottom
                    .clone()
                    .addScaledVector(normal, railHeight);
                const outerTop = outerBottom
                    .clone()
                    .addScaledVector(normal, railHeight);

                return { innerBottom, outerBottom, innerTop, outerTop };
            };

            const lerpRailSection = (
                a: RailSection,
                b: RailSection,
                t: number
            ): RailSection => ({
                innerBottom: a.innerBottom.clone().lerp(b.innerBottom, t),
                outerBottom: a.outerBottom.clone().lerp(b.outerBottom, t),
                innerTop: a.innerTop.clone().lerp(b.innerTop, t),
                outerTop: a.outerTop.clone().lerp(b.outerTop, t),
            });

            const addGuardRail = (
                startBase: Vector3,
                endBase: Vector3,
                startNormal: Vector3,
                endNormal: Vector3,
                startOutward: Vector3,
                endOutward: Vector3,
                startTrim: number,
                endTrim: number,
                edgeLength: number,
                color: Color
            ) => {
                if (edgeLength < 1e-6) return;

                const startSection = makeRailSection(
                    startBase,
                    startNormal,
                    startOutward
                );
                const endSection = makeRailSection(
                    endBase,
                    endNormal,
                    endOutward
                );

                // 在 T 字/多分支节点附近收短护栏，并封闭收口端面。
                const tStart = Math.min(0.2, startTrim / edgeLength);
                const tEnd = Math.max(0.8, 1 - endTrim / edgeLength);
                if (tStart >= tEnd) return;

                const a = lerpRailSection(startSection, endSection, tStart);
                const b = lerpRailSection(startSection, endSection, tEnd);

                // 顶面、内外侧壁、首尾端盖和底面，构成闭合的金属护栏截面。
                addRailQuad(
                    a.innerTop,
                    b.innerTop,
                    b.outerTop,
                    a.outerTop,
                    color
                );
                addRailQuad(
                    a.innerBottom,
                    b.innerBottom,
                    b.innerTop,
                    a.innerTop,
                    color
                );
                addRailQuad(
                    a.outerBottom,
                    a.outerTop,
                    b.outerTop,
                    b.outerBottom,
                    color
                );
                addRailQuad(
                    a.innerBottom,
                    a.outerBottom,
                    a.outerTop,
                    a.innerTop,
                    color
                );
                addRailQuad(
                    b.innerBottom,
                    b.innerTop,
                    b.outerTop,
                    b.outerBottom,
                    color
                );
                addRailQuad(
                    a.innerBottom,
                    b.innerBottom,
                    b.outerBottom,
                    a.outerBottom,
                    color
                );
            };

            /**
             * 在带段端点生成半圆端帽：圆心落在节点中心，半径等于该端实际半宽，
             * 半圆朝向带段外侧（起点向后、终点向前），与矩形带身拼成跑道形。
             */
            const addHalfDiscCap = (
                center: Vector3,
                normal: Vector3,
                sideDir: Vector3,
                forwardDir: Vector3,
                radius: number,
                color: Color
            ) => {
                if (radius < 1e-6) return;

                const bottomCenter = center.clone();
                const topCenter = center
                    .clone()
                    .addScaledVector(normal, linkThickness);
                const arcBottom: Vector3[] = [];
                const arcTop: Vector3[] = [];

                for (let i = 0; i <= capSegments; i++) {
                    const theta = -Math.PI / 2 + (Math.PI * i) / capSegments;
                    const u = Math.cos(theta);
                    const v = Math.sin(theta);
                    const radial = forwardDir
                        .clone()
                        .multiplyScalar(u)
                        .add(sideDir.clone().multiplyScalar(v));
                    const p = center
                        .clone()
                        .addScaledVector(radial, radius);
                    arcBottom.push(p);
                    arcTop.push(
                        p.clone().addScaledVector(normal, linkThickness)
                    );
                }

                // 弧形侧壁
                for (let i = 0; i < capSegments; i++) {
                    addQuad(
                        arcBottom[i],
                        arcBottom[i + 1],
                        arcTop[i + 1],
                        arcTop[i],
                        color
                    );
                }

                // 顶面半圆（扇形）
                for (let i = 0; i < capSegments; i++) {
                    addTriangle(
                        topCenter,
                        arcTop[i + 1],
                        arcTop[i],
                        color
                    );
                }

                // 底面半圆（扇形，法线朝下）
                for (let i = 0; i < capSegments; i++) {
                    addTriangle(
                        bottomCenter,
                        arcBottom[i],
                        arcBottom[i + 1],
                        color
                    );
                }
            };

            /**
             * 沿半圆路径挤出护栏截面，连接矩形带身两端的护栏端点，形成闭合边框。
             */
            const addCurvedRail = (
                center: Vector3,
                normal: Vector3,
                sideDir: Vector3,
                forwardDir: Vector3,
                radius: number,
                color: Color
            ) => {
                if (radius < 1e-6) return;

                const sections: RailSection[] = [];
                for (let i = 0; i <= railCapSegments; i++) {
                    const theta =
                        -Math.PI / 2 + (Math.PI * i) / railCapSegments;
                    const u = Math.cos(theta);
                    const v = Math.sin(theta);
                    const outward = forwardDir
                        .clone()
                        .multiplyScalar(u)
                        .add(sideDir.clone().multiplyScalar(v));
                    const base = center
                        .clone()
                        .addScaledVector(outward, radius);
                    sections.push(makeRailSection(base, normal, outward));
                }

                for (let i = 0; i < railCapSegments; i++) {
                    const a = sections[i];
                    const b = sections[i + 1];
                    // 顶面
                    addRailQuad(
                        a.innerTop,
                        b.innerTop,
                        b.outerTop,
                        a.outerTop,
                        color
                    );
                    // 外侧壁
                    addRailQuad(
                        a.outerBottom,
                        b.outerBottom,
                        b.outerTop,
                        a.outerTop,
                        color
                    );
                    // 内侧壁
                    addRailQuad(
                        a.innerBottom,
                        a.innerTop,
                        b.innerTop,
                        b.innerBottom,
                        color
                    );
                    // 底面
                    addRailQuad(
                        a.innerBottom,
                        b.innerBottom,
                        b.outerBottom,
                        a.outerBottom,
                        color
                    );
                }
            };

            // 孤立带子格：两个半圆端帽朝相反方向合成传送带半径的整圆，
            // 并用同款弧形边框围一圈，与有连接格的跑道形端帽保持同一视觉语言。
            for (const b of isolatedBelts) {
                transforms[b.index][0].extractBasis(axisX, axisY, axisZ);
                const center = new Vector3().setFromMatrixPosition(
                    transforms[b.index][0]
                );
                const isolatedLift = nodeLift.get(b.index) ?? 0;
                if (isolatedLift > 0) {
                    center.addScaledVector(
                        center.clone().normalize(),
                        isolatedLift
                    );
                }
                const normal = axisZ.clone().normalize();
                const sideDir = axisY.clone().normalize();
                const forwardDir = axisX.clone().normalize();
                const radius = halfWidth;

                addHalfDiscCap(
                    center,
                    normal,
                    sideDir,
                    forwardDir,
                    radius,
                    beltSurfaceColor
                );
                addHalfDiscCap(
                    center,
                    normal,
                    sideDir,
                    forwardDir.clone().negate(),
                    radius,
                    beltSurfaceColor
                );

                addCurvedRail(
                    center,
                    normal,
                    sideDir,
                    forwardDir,
                    radius,
                    colorOf(b.modelIndex)
                );
                addCurvedRail(
                    center,
                    normal,
                    sideDir,
                    forwardDir.clone().negate(),
                    radius,
                    colorOf(b.modelIndex)
                );
            }

            const getNodeDegree = (nodeId: number) =>
                (incoming.get(nodeId)?.length ?? 0) +
                (outgoing.get(nodeId)?.length ?? 0);

            // 判断节点是否为 90° 或其他角度的转弯节点
            const isTurnNode = (nodeId: number): boolean => {
                const ins = incoming.get(nodeId) ?? [];
                const outs = outgoing.get(nodeId) ?? [];

                if (ins.length + outs.length !== 2) return false;

                // 将两条边转换成从节点向外的方向
                const directions = [
                    ...ins.map(edge => edge.tangent.clone().negate()),
                    ...outs.map(edge => edge.tangent.clone())
                ];

                const dot = directions[0]
                    .normalize()
                    .dot(directions[1].normalize());

                // 接近 -1 表示直线，其他情况视为转弯
                return dot > -0.985;
            };

            // 判断两条连接边是否构成真正的转弯。
            // 直线连接不需要补面，90° 转弯需要补面。
            const isBentDegree2Node = (
                nodeId: number,
                ins: BeltLink[],
                outs: BeltLink[]
            ): boolean => {
                if (ins.length + outs.length !== 2) return false;

                const outwardDirections = [
                    ...ins.map(edge => edge.tangent.clone().negate()),
                    ...outs.map(edge => edge.tangent.clone())
                ];

                const dot = outwardDirections[0]
                    .normalize()
                    .dot(outwardDirections[1].normalize());

                // 两条射线近似反向代表直线连接。
                return dot > -0.985;
            };

            const getEdgeSideOffset = (
                nodeId: number,
                frame: EndpointFrame,
                nodeFrame: BeltNodeFrame,
                vertical = false
            ): Vector3 => {
                // 竖直堆叠段完全独立，不参与节点 Miter：
                // 它的截面方向是水平墙面，与水平段的带面截面不同平面。
                if (vertical) {
                    return frame.side
                        .clone()
                        .normalize()
                        .multiplyScalar(halfWidth);
                }

                const degree =
                    (incoming.get(nodeId)?.length ?? 0) +
                    (outgoing.get(nodeId)?.length ?? 0);

                // 普通两段式连接继续使用原来的 Miter 算法。
                if (degree < 3) {
                    return nodeFrame.sideOffset.clone();
                }

                // T 字及多分支节点：
                // 每条传送带独立使用自己的截面方向，
                // 不再强制共用平均后的斜向截面。
                const side = frame.side.clone();

                // 保证宽度方向与节点带面法线正交。
                side.addScaledVector(
                    nodeFrame.normal,
                    -side.dot(nodeFrame.normal)
                );

                if (side.lengthSq() < 1e-8) {
                    return nodeFrame.sideOffset.clone();
                }

                return side.normalize().multiplyScalar(halfWidth);
            };

            // ============================================================
            // 深灰色带面上的类型色边缘线 + 运输方向箭头
            // 横向凸棱已移除，避免带面产生地毯/踏板感；改为清晰的双侧窄边框。
            // ============================================================
            const surfacePositions: number[] = [];
            const surfaceColors: number[] = [];
            // 缓存 90° 转弯节点处两条边缘装饰带的端截面。
            // 后续使用两条截面生成转角连接补片。
            type TurnBorderEnd = {
                color: Color;
                plusInner: Vector3;
                plusOuter: Vector3;
                minusInner: Vector3;
                minusOuter: Vector3;
            };

            const turnBorderEnds = new Map<number, TurnBorderEnd[]>();
            const arrowLighten = new Color(0xc8d0c8);

            const addSurfaceTriangle = (
                a: Vector3,
                b: Vector3,
                c: Vector3,
                color: Color
            ) => {
                for (const vertex of [a, b, c]) {
                    surfacePositions.push(vertex.x, vertex.y, vertex.z);
                    surfaceColors.push(color.r, color.g, color.b);
                }
            };

            const addSurfaceQuad = (
                a: Vector3,
                b: Vector3,
                c: Vector3,
                d: Vector3,
                color: Color
            ) => {
                addSurfaceTriangle(a, b, c, color);
                addSurfaceTriangle(a, c, d, color);
            };

            for (const edge of links) {
                const startFrame = nodeFrames.get(edge.source);
                const endFrame = nodeFrames.get(edge.target);
                if (startFrame === undefined || endFrame === undefined)
                    continue;

                // 竖直段的节点合并法线是径向，若沿它做厚度会与行进方向重合而退化；
                // 该段改用自身 edge frame 的水平法线，水平/坡度段仍用节点法线。
                const startNormal = edge.vertical
                    ? edge.startFrame.normal
                    : startFrame.normal;
                const endNormal = edge.vertical
                    ? edge.endFrame.normal
                    : endFrame.normal;

                const startSideOffset = getEdgeSideOffset(
                    edge.source,
                    edge.startFrame,
                    startFrame,
                    edge.vertical
                );

                const endSideOffset = getEdgeSideOffset(
                    edge.target,
                    edge.endFrame,
                    endFrame,
                    edge.vertical
                );

                const surfaceEdgeLength = edge.start.distanceTo(edge.end);

                // 在带段任意位置采样带面中心、宽度方向和实际法线。
                // 使用节点已计算好的截面偏移，确保纹理贴合 Miter 转角与 roll。
                const sampleSurface = (
                    distance: number,
                    halfSpan: number
                ) => {
                    const t = Math.max(
                        0,
                        Math.min(1, distance / surfaceEdgeLength)
                    );
                    const center = edge.start.clone().lerp(edge.end, t);
                    // 与带身顶面同一组节点法线：装饰线 / 箭头不会在坡口处
                    // 沿三角面硬法线突然偏一个角度。
                    const normal = startNormal.clone().lerp(endNormal, t);
                    if (normal.lengthSq() < 1e-8) {
                        normal.copy(startNormal);
                    }
                    normal.normalize();

                    const side = startSideOffset
                        .clone()
                        .lerp(endSideOffset, t);
                    side.addScaledVector(normal, -side.dot(normal));
                    if (side.lengthSq() < 1e-8) {
                        side.copy(edge.startFrame.side);
                        side.addScaledVector(normal, -side.dot(normal));
                    }
                    side.normalize().multiplyScalar(halfSpan);
                    return { center, normal, side };
                };

                // 只有真正的物理末端（该节点只有这一条带）才生成半圆端帽。
                // 直线、转弯、T 字与多分支连接节点一律不生成：
                // 端帽会盖住交汇区，并与补面、边框、护栏重叠。
                const startCap = getNodeDegree(edge.source) === 1;
                const endCap = getNodeDegree(edge.target) === 1;

                const startRadius = startSideOffset.length();
                const endRadius = endSideOffset.length();

                // 转弯节点和多分支节点都需要收缩装饰边缘线，
                // 避免相邻带段的边缘线伸入转弯区域。
                const borderStartInset = startCap
                    ? 0.02
                    : (
                        getNodeDegree(edge.source) >= 3 ||
                        isTurnNode(edge.source)
                    )
                        ? 0.22
                        : 0.015;

                const borderEndInset = endCap
                    ? 0.02
                    : (
                        getNodeDegree(edge.target) >= 3 ||
                        isTurnNode(edge.target)
                    )
                        ? 0.22
                        : 0.015;
                const borderLength =
                    surfaceEdgeLength - borderStartInset - borderEndInset;
                const borderOuterSpan = halfWidth - 0.006;
                const borderInnerSpan = halfWidth - 0.034;
                const borderLift = 0.003;

                if (borderLength > 0.04) {
                    const aOuter = sampleSurface(
                        borderStartInset,
                        borderOuterSpan
                    );
                    const aInner = sampleSurface(
                        borderStartInset,
                        borderInnerSpan
                    );
                    const bOuter = sampleSurface(
                        surfaceEdgeLength - borderEndInset,
                        borderOuterSpan
                    );
                    const bInner = sampleSurface(
                        surfaceEdgeLength - borderEndInset,
                        borderInnerSpan
                    );

                    const liftPoint = (
                        frame: typeof aOuter,
                        sign: number
                    ) =>
                        frame.center
                            .clone()
                            .addScaledVector(
                                frame.side.clone().normalize(),
                                sign * frame.side.length()
                            )
                            .addScaledVector(
                                frame.normal,
                                linkThickness + borderLift
                            );
                    // 保存转角处边缘装饰带的两个端截面。
                    // +side 和 -side 分开记录，避免内外侧连接交叉。
                    const recordTurnBorderEnd = (
                        nodeId: number,
                        innerFrame: typeof aInner,
                        outerFrame: typeof aOuter
                    ) => {
                        if (!isTurnNode(nodeId)) return;

                        const ends = turnBorderEnds.get(nodeId) ?? [];

                        ends.push({
                            color: edge.color.clone(),

                            plusInner: liftPoint(innerFrame, 1),
                            plusOuter: liftPoint(outerFrame, 1),

                            minusInner: liftPoint(innerFrame, -1),
                            minusOuter: liftPoint(outerFrame, -1),
                        });

                        turnBorderEnds.set(nodeId, ends);
                    };

                    // 记录起点和终点的截断截面。
                    recordTurnBorderEnd(
                        edge.source,
                        aInner,
                        aOuter
                    );

                    recordTurnBorderEnd(
                        edge.target,
                        bInner,
                        bOuter
                    );

                    // +side 一侧
                    addSurfaceQuad(
                        liftPoint(aInner, 1),
                        liftPoint(bInner, 1),
                        liftPoint(bOuter, 1),
                        liftPoint(aOuter, 1),
                        edge.color
                    );
                    // -side 一侧
                    addSurfaceQuad(
                        liftPoint(aOuter, -1),
                        liftPoint(bOuter, -1),
                        liftPoint(bInner, -1),
                        liftPoint(aInner, -1),
                        edge.color
                    );
                }

                // 方向箭头沿 edge.start -> edge.end 排列。
                // 短模块尽量放一个居中箭头，长模块则按约 1.6 单位的节奏重复。
                // 端帽区域不排箭头，让箭头完整落在矩形带身上。
                const arrowStartInset = startCap
                    ? 0.05
                    : getNodeDegree(edge.source) >= 3
                        ? 0.28
                        : 0.18;
                const arrowEndInset = endCap
                    ? 0.05
                    : getNodeDegree(edge.target) >= 3
                        ? 0.28
                        : 0.18;
                const arrowAvailable =
                    surfaceEdgeLength - arrowStartInset - arrowEndInset;
                if (arrowAvailable >= 0.42) {
                    const arrowSpacing = 1.6;
                    const arrowCount = Math.max(
                        1,
                        Math.round(arrowAvailable / arrowSpacing)
                    );
                    const arrowHalfWidth = 0.072;
                    const arrowLift = 0.006;
                    const arrowTint = edge.color
                        .clone()
                        .lerp(arrowLighten, 0.48);
                    const arrowShape: Array<[number, number]> = [
                        [0.112, 0],
                        [0.018, 0.072],
                        [0.018, 0.026],
                        [-0.102, 0.026],
                        [-0.102, -0.026],
                        [0.018, -0.026],
                        [0.018, -0.072],
                    ];

                    for (let i = 0; i < arrowCount; i++) {
                        const distance =
                            arrowStartInset +
                            ((i + 0.5) / arrowCount) * arrowAvailable;
                        const frame = sampleSurface(
                            distance,
                            arrowHalfWidth
                        );
                        const arrowCenter = frame.center
                            .clone()
                            .addScaledVector(
                                frame.normal,
                                linkThickness + arrowLift
                            );
                        const arrowVertices = arrowShape.map(
                            ([forward, lateral]) =>
                                arrowCenter
                                    .clone()
                                    .addScaledVector(edge.tangent, forward)
                                    .addScaledVector(
                                        frame.side.clone().normalize(),
                                        lateral
                                    )
                        );

                        // 三角扇填充箭头轮廓，尖端始终朝向输出节点。
                        for (let j = 0; j < arrowVertices.length; j++) {
                            const next = (j + 1) % arrowVertices.length;
                            addSurfaceTriangle(
                                arrowCenter,
                                arrowVertices[j],
                                arrowVertices[next],
                                arrowTint
                            );
                        }
                    }
                }

                // 跑道形带身：矩形中段 + 两端半圆端帽。
                const startBody = edge.start.clone();
                const endBody = edge.end.clone();

                const bodyStartLeft = startBody.clone().add(startSideOffset);
                const bodyStartRight = startBody.clone().sub(
                    startSideOffset
                );
                const bodyEndLeft = endBody.clone().add(endSideOffset);
                const bodyEndRight = endBody.clone().sub(endSideOffset);

                const bodyStartTopLeft = bodyStartLeft
                    .clone()
                    .addScaledVector(startNormal, linkThickness);
                const bodyStartTopRight = bodyStartRight
                    .clone()
                    .addScaledVector(startNormal, linkThickness);
                const bodyEndTopLeft = bodyEndLeft
                    .clone()
                    .addScaledVector(endNormal, linkThickness);
                const bodyEndTopRight = bodyEndRight
                    .clone()
                    .addScaledVector(endNormal, linkThickness);

                // 护栏内侧贴合带面边缘，向带面外侧延伸，不侵占有效运输宽度。
                // 多分支节点收短 0.16，避免 T 字中心出现护栏交叉和重叠。
                const bodyLength = startBody.distanceTo(endBody);
                const startJunction = getNodeDegree(edge.source) >= 3;
                const endJunction = getNodeDegree(edge.target) >= 3;

                // 普通直线和 90° 转弯不提前截断护栏。
                // 只有 T 字及多分支节点才收短。
                const startTrim =
                    !startCap && startJunction
                        ? Math.min(junctionRailInset, bodyLength * 0.2)
                        : 0;

                const endTrim =
                    !endCap && endJunction
                        ? Math.min(junctionRailInset, bodyLength * 0.2)
                        : 0;
                const startOutward = startSideOffset.clone().normalize();
                const endOutward = endSideOffset.clone().normalize();

                if (bodyLength > 1e-6) {
                    addGuardRail(
                        bodyStartTopLeft,
                        bodyEndTopLeft,
                        startNormal,
                        endNormal,
                        startOutward,
                        endOutward,
                        startTrim,
                        endTrim,
                        bodyLength,
                        edge.color
                    );
                    addGuardRail(
                        bodyStartTopRight,
                        bodyEndTopRight,
                        startNormal,
                        endNormal,
                        startOutward.clone().negate(),
                        endOutward.clone().negate(),
                        startTrim,
                        endTrim,
                        bodyLength,
                        edge.color
                    );
                }

                // 两端半圆端帽 + 弧形边框
                const startSideDir = startOutward;
                const endSideDir = endOutward;

                if (startCap && startRadius > 1e-6) {
                    addCurvedRail(
                        edge.start,
                        startNormal,
                        startSideDir,
                        edge.tangent.clone().negate(),
                        startRadius,
                        edge.color
                    );
                    addHalfDiscCap(
                        edge.start,
                        startNormal,
                        startSideDir,
                        edge.tangent.clone().negate(),
                        startRadius,
                        beltSurfaceColor
                    );
                }

                if (endCap && endRadius > 1e-6) {
                    addCurvedRail(
                        edge.end,
                        endNormal,
                        endSideDir,
                        edge.tangent,
                        endRadius,
                        edge.color
                    );
                    addHalfDiscCap(
                        edge.end,
                        endNormal,
                        endSideDir,
                        edge.tangent,
                        endRadius,
                        beltSurfaceColor
                    );
                }

                // 矩形带身
                if (bodyLength > 1e-6) {
                    // 顶面：记录起点下标，收尾时把 6 个顶点法线换成两端节点法线
                    // （a,b,c / a,c,d 顺序 → start,end,end / start,end,start）。
                    const topVertexStart = positions.length / 3;
                    addQuad(
                        bodyStartTopLeft,
                        bodyEndTopLeft,
                        bodyEndTopRight,
                        bodyStartTopRight,
                        beltSurfaceColor
                    );
                    topSurfaceNormals.push({
                        index: topVertexStart,
                        start: startNormal.clone(),
                        end: endNormal.clone(),
                    });

                    // 底面
                    addQuad(
                        bodyStartLeft,
                        bodyEndLeft,
                        bodyEndRight,
                        bodyStartRight,
                        beltBottomColor,
                        true
                    );

                    // 左侧面
                    addQuad(
                        bodyStartLeft,
                        bodyEndLeft,
                        bodyEndTopLeft,
                        bodyStartTopLeft,
                        beltSurfaceColor
                    );

                    // 右侧面
                    addQuad(
                        bodyStartRight,
                        bodyEndRight,
                        bodyEndTopRight,
                        bodyStartTopRight,
                        beltSurfaceColor,
                        true
                    );
                }
            }

            // ============================================================
            // 90° 转弯边缘装饰补片
            //
            // 直线边缘线已经在转角前收缩，
            // 这里使用相邻两段的截断截面连接内外两侧。
            // 不修改带面主体、护栏和端帽。
            // ============================================================

            for (const ends of turnBorderEnds.values()) {
                // 一个正常的两段式转弯必须恰好有两个边缘截面。
                if (ends.length !== 2) continue;

                const [a, b] = ends;

                // 如果相邻传送带颜色不同，使用两者的中间颜色。
                const patchColor = a.color.clone().lerp(b.color, 0.5);

                // +side：连接一侧的橙色装饰边缘。
                addSurfaceQuad(
                    a.plusInner,
                    a.plusOuter,
                    b.plusOuter,
                    b.plusInner,
                    patchColor
                );

                // -side：连接另一侧的橙色装饰边缘。
                addSurfaceQuad(
                    a.minusOuter,
                    a.minusInner,
                    b.minusInner,
                    b.minusOuter,
                    patchColor
                );
            }

            // ============================================================
            // 多分支交会节点补面
            //
            // 关键修复：
            // 1. 交会面边界直接复用带段实际端点。
            // 2. 顶面边界使用各带段自己的端点法线。
            // 3. 不再生成交会面外围侧壁，避免与带段端面重叠。
            // ============================================================

            type JunctionBoundaryPoint = {
                bottom: Vector3;
                top: Vector3;
                angle: number;
            };

            for (const [nodeId, nodeFrame] of nodeFrames) {
                const ins = incoming.get(nodeId) ?? [];
                const outs = outgoing.get(nodeId) ?? [];

                const degree = ins.length + outs.length;

                // ============================================================
                // 垂直堆叠安全回退
                //
                // 只要节点存在垂直连接，就不生成通用扇形交会面：
                // 不同平面的边界点共用一个中心做三角剖分会产生拉伸尖角。
                // 带身仍各自使用独立端点截面，这里只保留可接受的接缝。
                // ============================================================
                const hasVerticalIncident =
                    ins.some((edge) => edge.vertical) ||
                    outs.some((edge) => edge.vertical);

                if (hasVerticalIncident) {
                    continue;
                }

                // T 字、多分支节点始终补面。
                // degree=2 时，仅对真正的弯折连接补面。
                if (
                    degree < 2 ||
                    (degree === 2 && !isBentDegree2Node(nodeId, ins, outs))
                ) {
                    continue;
                }

                const center = new Vector3().setFromMatrixPosition(
                    transforms[nodeId][0]
                );
                const junctionLift = nodeLift.get(nodeId) ?? 0;
                if (junctionLift > 0) {
                    center.addScaledVector(
                        center.clone().normalize(),
                        junctionLift
                    );
                }

                const normal = nodeFrame.normal.clone().normalize();

                // 交会面内的二维坐标系。
                const axisX = nodeFrame.sideOffset.clone().normalize();

                const axisY = new Vector3()
                    .crossVectors(normal, axisX)
                    .normalize();

                const boundary: JunctionBoundaryPoint[] = [];

                const addBoundary = (
                    edge: BeltLink,
                    frame: EndpointFrame,
                    isStart: boolean
                ) => {
                    const endpoint = isStart ? edge.start : edge.end;

                    // 与普通带段完全共用同一套截面计算。
                    const sideOffset = getEdgeSideOffset(
                        nodeId,
                        frame,
                        nodeFrame,
                        edge.vertical
                    );

                    const left = endpoint.clone().add(sideOffset);
                    const right = endpoint.clone().sub(sideOffset);

                    // 带身顶面在端点处用的是节点 frame 法线（竖直段除外，
                    // 而竖直段不会进入交会补面），所以补面边界也必须用同一法线，
                    // 否则同一条边界会出现两种挤出高度。
                    const leftTop = left
                        .clone()
                        .addScaledVector(nodeFrame.normal, linkThickness);

                    const rightTop = right
                        .clone()
                        .addScaledVector(nodeFrame.normal, linkThickness);

                    const leftDir = left.clone().sub(center);
                    const rightDir = right.clone().sub(center);

                    boundary.push({
                        bottom: left,
                        top: leftTop,
                        angle: Math.atan2(
                            leftDir.dot(axisY),
                            leftDir.dot(axisX)
                        ),
                    });

                    boundary.push({
                        bottom: right,
                        top: rightTop,
                        angle: Math.atan2(
                            rightDir.dot(axisY),
                            rightDir.dot(axisX)
                        ),
                    });
                };

                for (const edge of ins) {
                    addBoundary(edge, edge.endFrame, false);
                }

                for (const edge of outs) {
                    addBoundary(edge, edge.startFrame, true);
                }

                // 统一按照节点中心的极角排序。
                boundary.sort((a, b) => a.angle - b.angle);

                // 去除重合点时，必须同时保留对应的顶面和底面顶点。
                const uniqueBoundary: JunctionBoundaryPoint[] = [];

                for (const point of boundary) {
                    const duplicated = uniqueBoundary.some(
                        (other) =>
                            other.bottom.distanceToSquared(point.bottom) <
                            1e-8
                    );

                    if (!duplicated) {
                        uniqueBoundary.push(point);
                    }
                }

                if (uniqueBoundary.length < 3) continue;

                // 交会区域中心。
                // 底面和顶面中心分别使用节点实际带面法线。
                const bottomCenter = center.clone();

                const topCenter = center
                    .clone()
                    .addScaledVector(normal, linkThickness);

                const color = beltSurfaceColor;

                // 顶面：边界顶点与普通带段端点完全一致。
                for (let i = 0; i < uniqueBoundary.length; i++) {
                    const next = (i + 1) % uniqueBoundary.length;

                    addSafeTriangle(
                        topCenter,
                        uniqueBoundary[i].top,
                        uniqueBoundary[next].top,
                        color
                    );
                }

                // 底面。
                for (let i = 0; i < uniqueBoundary.length; i++) {
                    const next = (i + 1) % uniqueBoundary.length;

                    addSafeTriangle(
                        bottomCenter,
                        uniqueBoundary[next].bottom,
                        uniqueBoundary[i].bottom,
                        color
                    );
                }
            }

            const geometry = new BufferGeometry();
            geometry.setAttribute(
                "position",
                new Float32BufferAttribute(positions, 3)
            );
            geometry.setAttribute(
                "color",
                new Float32BufferAttribute(colors, 3)
            );
            geometry.computeVertexNormals();
            // 顶面法线改用两端节点法线：与货物底面（同一组 startUp/endUp）同源，
            // 坡口两侧的着色不会因为三角面朝向不同而突然变亮/变暗。
            const normalAttribute = geometry.getAttribute("normal");
            for (const top of topSurfaceNormals) {
                const order = [
                    top.start,
                    top.end,
                    top.end,
                    top.start,
                    top.end,
                    top.start,
                ];
                for (let k = 0; k < 6; k++) {
                    normalAttribute.setXYZ(
                        top.index + k,
                        order[k].x,
                        order[k].y,
                        order[k].z
                    );
                }
            }
            normalAttribute.needsUpdate = true;
            const ribbonMaterial = new MeshLambertMaterial({
                vertexColors: true,
                side: DoubleSide,
            });
            const ribbonMesh = new Mesh(geometry, ribbonMaterial);
            objects.push(ribbonMesh);

            // 类型色边框单独成批，避免影响深灰带面和连接补面。
            if (railPositions.length > 0) {
                const railGeometry = new BufferGeometry();
                railGeometry.setAttribute(
                    "position",
                    new Float32BufferAttribute(railPositions, 3)
                );
                railGeometry.setAttribute(
                    "color",
                    new Float32BufferAttribute(railColors, 3)
                );
                railGeometry.computeVertexNormals();
                const railMaterial = new MeshLambertMaterial({
                    vertexColors: true,
                    side: DoubleSide,
                });
                const railMesh = new Mesh(railGeometry, railMaterial);
                objects.push(railMesh);
            }

            // 类型色边缘线与方向箭头共用一份独立顶面装饰网格。
            if (surfacePositions.length > 0) {
                const surfaceGeometry = new BufferGeometry();
                surfaceGeometry.setAttribute(
                    "position",
                    new Float32BufferAttribute(surfacePositions, 3)
                );
                surfaceGeometry.setAttribute(
                    "color",
                    new Float32BufferAttribute(surfaceColors, 3)
                );
                surfaceGeometry.computeVertexNormals();
                const surfaceMaterial = new MeshLambertMaterial({
                    vertexColors: true,
                    side: DoubleSide,
                });
                objects.push(new Mesh(surfaceGeometry, surfaceMaterial));
            }
        }
    }
    return objects;
}
