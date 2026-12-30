import {
    BufferGeometry,
    Float32BufferAttribute,
    Group,
    InstancedMesh,
    Matrix4,
    Mesh,
    Quaternion,
    Vector3,
} from "three";
import type { LoadedGlbModel } from "@/models/glbLoader";
import type { BuildingModelRef } from "@/lib/core/types";
import type { InserterEndpoint } from "@/lib/core/inserterLayout";
import { inserterCycle } from "./cargo-motion";

/** 已拆分的游戏模型，LOD0 才包含真实抓手和载货件。 */
export const INSERTER_MODEL_NAMES: Readonly<Record<number, string>> = {
    41: "sorter/inserter-1.lod0",
    42: "sorter/inserter-2.lod0",
    43: "sorter/inserter-3.lod0",
    483: "sorter/inserter-4.lod0",
};

const TOP_REACH = 1.03;
const BAKED_TOPS = [new Vector3(0, 1, TOP_REACH), new Vector3(0, 1, 2 - TOP_REACH)];

export interface RealInserterShape {
    a: Matrix4;
    b: Matrix4;
    buildingEnds: readonly boolean[];
    path: Vector3[];
    stretch: Matrix4[];
}

/** 游戏部件的 +Y 为上，+Z 为 A→B；两端分别按实际承托面定向。 */
export function realInserterShape(ends: readonly InserterEndpoint[], buildingEnds: readonly boolean[]): RealInserterShape {
    const forward = ends[1].position.clone().sub(ends[0].position);
    const frames = ends.map(end => {
        const axis = forward.clone().addScaledVector(end.up, -forward.dot(end.up));
        return new Matrix4().lookAt(end.position, end.position.clone().add(axis), end.up)
            .multiply(new Matrix4().makeRotationY(Math.PI)).setPosition(end.position);
    });
    const tops = ends.map((end, index) => end.position.clone().add(end.up));
    const rails = tops.map((top, index) => {
        const sign = index === 0 ? 1 : -1;
        const axis = new Vector3().setFromMatrixColumn(frames[index], 2);
        return top.clone().addScaledVector(axis, buildingEnds[index] ? sign * TOP_REACH : 0);
    });
    const stretch = frames.map((frame, index) => new Matrix4().extractRotation(frame)
        .setPosition(rails[index]).multiply(new Matrix4().makeTranslation(
            -BAKED_TOPS[index].x, -BAKED_TOPS[index].y, -BAKED_TOPS[index].z
        )));
    return {
        a: frames[0], b: frames[1], buildingEnds,
        path: [tops[0], rails[0], rails[1], tops[1]],
        stretch,
    };
}

const position = new Vector3();
const rotation = new Quaternion();
const endRotation = new Quaternion();
const unitScale = new Vector3(1, 1, 1);
const segmentLengths = new Float64Array(3);

/** 抓手沿真实模型顶轨往返，载货件只在取放行程显示。 */
export function inserterGrabberMatrix(shape: RealInserterShape, phase: number, out: Matrix4): number {
    const { travel, load } = inserterCycle(phase);
    let length = 0;
    for (let i = 0; i < 3; i++) {
        segmentLengths[i] = shape.path[i].distanceTo(shape.path[i + 1]);
        length += segmentLengths[i];
    }
    let remaining = travel * length;
    position.copy(shape.path[0]);
    for (let i = 0; i < 3; i++) {
        const segment = segmentLengths[i];
        if (remaining <= segment || i === 2) {
            position.lerpVectors(shape.path[i], shape.path[i + 1], segment > 1e-8 ? Math.min(1, remaining / segment) : 0);
            break;
        }
        remaining -= segment;
    }
    rotation.setFromRotationMatrix(shape.a).slerp(endRotation.setFromRotationMatrix(shape.b), travel);
    out.compose(position, rotation, unitScale);
    return load;
}

interface ModelEntry {
    index: number;
    shape: RealInserterShape;
}

function modelPart(model: LoadedGlbModel, name: string): Mesh | undefined {
    const part = model.scene.getObjectByName(name);
    return part instanceof Mesh ? part : undefined;
}

function sharedInstances(part: Mesh, count: number, name: string): InstancedMesh {
    const mesh = new InstancedMesh(part.geometry, part.material, count);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.userData.sharedResource = true;
    return mesh;
}

/** 顶梁和箭头顶点按 GLB 自带的 _FRAME 分别绑定 ATop / BTop，原 UV 和材质保留。 */
function stretchPart(part: Mesh, entries: readonly ModelEntry[], arrow: boolean): Mesh {
    const source = part.geometry;
    const p = source.getAttribute("position");
    const n = source.getAttribute("normal");
    const uv = source.getAttribute("uv");
    const frame = source.getAttribute("_frame");
    const indices = source.getIndex();
    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], outIndices: number[] = [];
    const vertex = new Vector3();
    for (const entry of entries) {
        const shape = entry.shape;
        const offset = positions.length / 3;
        const arrowLength = shape.path[1].distanceTo(shape.path[2]) + 1;
        for (let i = 0; i < p.count; i++) {
            const end = frame && frame.getX(i) > 0.5 ? 1 : 0;
            vertex.fromBufferAttribute(p, i).applyMatrix4(shape.stretch[end]);
            positions.push(vertex.x, vertex.y, vertex.z);
            if (n) {
                vertex.fromBufferAttribute(n, i).transformDirection(shape.stretch[end]);
                normals.push(vertex.x, vertex.y, vertex.z);
            }
            if (uv) uvs.push(uv.getX(i), arrow ? end * arrowLength : uv.getY(i));
        }
        const count = indices?.count ?? p.count;
        for (let i = 0; i < count; i++) outIndices.push(offset + (indices ? indices.getX(i) : i));
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    if (n) geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
    if (uv) geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    geometry.setIndex(outIndices);
    if (!n) geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, part.material);
    mesh.name = part.name;
    return mesh;
}

/** 一组同级分拣器共享 GLB 几何及材质，仅更新抓手和载货件的实例矩阵。 */
export class InserterGrabbers extends Group {
    private readonly grabber: InstancedMesh;
    private readonly carried: InstancedMesh | undefined;
    private readonly matrix = new Matrix4();
    private readonly loadMatrix = new Matrix4();

    constructor(model: LoadedGlbModel, private readonly entries: readonly ModelEntry[], modelRef: BuildingModelRef[]) {
        super();
        this.name = "inserterGrabbers";
        const grabberPart = modelPart(model, "grabber");
        if (!grabberPart) throw new Error("分拣器模型缺少 grabber 部件");
        this.grabber = sharedInstances(grabberPart, entries.length, "grabber");
        this.add(this.grabber);
        const loadedPart = modelPart(model, "grabberLoaded");
        if (loadedPart) {
            this.carried = sharedInstances(loadedPart, entries.length, "grabberLoaded");
            this.add(this.carried);
        }
        for (const name of ["ACap", "BCap", "ARail", "BRail"]) {
            const part = modelPart(model, name);
            if (!part) continue;
            const batch = sharedInstances(part, entries.length, name);
            const side = name.startsWith("A") ? 0 : 1;
            for (const entry of entries) {
                if (name.endsWith("Rail") && !entry.shape.buildingEnds[side]) continue;
                const index = batch.count++;
                batch.setMatrixAt(index, side === 0 ? entry.shape.a : entry.shape.b);
                if (name === "ACap") modelRef[entry.index] = { mesh: batch, instance: index };
            }
            batch.instanceMatrix.needsUpdate = true;
            this.add(batch);
        }
        for (const name of ["topBeam", "arrow"]) {
            const part = modelPart(model, name);
            if (part) this.add(stretchPart(part, entries, name === "arrow"));
        }
        this.update(0);
    }

    update(phase: number) {
        let loadedCount = 0;
        for (let i = 0; i < this.entries.length; i++) {
            const load = inserterGrabberMatrix(this.entries[i].shape, phase, this.matrix);
            this.grabber.setMatrixAt(i, this.matrix);
            if (this.carried && load > 1e-4) {
                // 载货件的几何来自 GLB；在抓取与释放停顿期间渐显/渐隐。
                this.loadMatrix.copy(this.matrix).scale(unitScale.clone().multiplyScalar(load));
                this.carried.setMatrixAt(loadedCount++, this.loadMatrix);
            }
        }
        this.grabber.count = this.entries.length;
        this.grabber.instanceMatrix.needsUpdate = true;
        if (this.carried) {
            this.carried.count = loadedCount;
            this.carried.instanceMatrix.needsUpdate = true;
        }
    }
}
