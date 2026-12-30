import { Matrix4, Vector3 } from "three";
import {
    INSERTER_ARM_END_EXTEND,
    INSERTER_ARM_END_INSET,
    INSERTER_BEAM_EXTRA_LIFT,
    INSERTER_BEAM_THICKNESS,
    INSERTER_BEAM_WIDTH,
    INSERTER_FRAME_HEIGHT,
    INSERTER_FRAME_WIDTH,
} from "@/Animation/inserter";
import { INSERTER_HEIGHT } from "./geometryHelpers";

export interface InserterEndpoint {
    position: Vector3;
    up: Vector3;
}

/**
 * 实体与编辑幽灵共用横梁、边框及分端支架的空间布局。
 *
 * `surfaceExtensions` 为建筑端经表面检测得到的外延量（世界单位，正=超出端点、
 * 负=向臂内缩回）；缺省或 null 时沿用固定内缩规则。逻辑端点坐标始终不变。
 */
export function inserterLayout(
    ends: readonly InserterEndpoint[],
    buildingEnds: readonly boolean[],
    surfaceExtensions: readonly (number | null | undefined)[] = []
) {
    const tops = ends.map(end => end.position.clone().addScaledVector(
        end.up, INSERTER_HEIGHT + INSERTER_BEAM_EXTRA_LIFT
    ));
    const length = tops[0].distanceTo(tops[1]);
    const up = ends[0].up.clone().add(ends[1].up).normalize();
    const base = new Matrix4().lookAt(tops[0], tops[1], up).setPosition(tops[0]);
    const extensions = buildingEnds.map((connected, index) => {
        if (!connected) return INSERTER_ARM_END_EXTEND;
        const detected = surfaceExtensions[index];
        if (detected !== null && detected !== undefined && Number.isFinite(detected))
            return detected;
        return -Math.min(INSERTER_ARM_END_EXTEND, length * 0.2);
    });
    const armLength = length + extensions[0] + extensions[1];
    const center = (extensions[0] - length - extensions[1]) * 0.5;
    const beam = base.clone()
        .multiply(new Matrix4().makeTranslation(0, 0, center))
        .multiply(new Matrix4().makeScale(1, 1, armLength));
    const frameX = (INSERTER_BEAM_WIDTH - INSERTER_FRAME_WIDTH) * 0.5;
    const frames = [-1, 1].map(sign => base.clone()
        .multiply(new Matrix4().makeTranslation(
            sign * frameX, INSERTER_BEAM_THICKNESS * 0.5 + 0.025, center
        ))
        .multiply(new Matrix4().makeScale(INSERTER_FRAME_WIDTH, INSERTER_FRAME_HEIGHT, armLength))
    );
    const supportZ = [
        extensions[0] - INSERTER_ARM_END_INSET,
        -(length + extensions[1] - INSERTER_ARM_END_INSET),
    ];
    const supports = ends.flatMap((end, index) => {
        if (buildingEnds[index]) return [];
        const top = new Vector3(0, INSERTER_BEAM_THICKNESS * 0.5, supportZ[index]).applyMatrix4(base);
        const direction = new Vector3().setFromMatrixColumn(base, 2).negate();
        const horizontal = direction.addScaledVector(end.up, -direction.dot(end.up)).normalize();
        const matrix = new Matrix4().lookAt(top, top.clone().add(horizontal), end.up).setPosition(top);
        return [{ matrix, groundY: end.position.clone().sub(top).dot(end.up) }];
    });
    const railInsets = extensions.map(extension => Math.max(0, -extension) / Math.max(length, 1e-6));
    return { beam, frames, supports, railInsets };
}
