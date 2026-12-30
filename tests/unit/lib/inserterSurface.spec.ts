import { Matrix4, Vector3 } from "three";
import type { BlueprintBuilding } from "@/blueprint/parser";
import {
    InserterSurfaceResolver,
    clearInserterSurfaceCache,
    INSERTER_SURFACE_EMBED,
} from "@/lib/core/inserterSurface";
import { inserterLayout, type InserterEndpoint } from "@/lib/core/inserterLayout";

function building(overrides: Partial<BlueprintBuilding> = {}): BlueprintBuilding {
    return {
        index: 0,
        areaIndex: 0,
        localOffset: [
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 0 },
        ],
        yaw: [0, 0],
        tilt: 0,
        itemId: 2051,
        modelIndex: 51,
        outputObjIdx: -1,
        inputObjIdx: -1,
        outputToSlot: 0,
        inputFromSlot: 0,
        outputFromSlot: 0,
        inputToSlot: 0,
        outputOffset: 0,
        inputOffset: 0,
        recipeId: 0,
        filterId: 0,
        parameters: null,
        ...overrides,
    };
}

const up = new Vector3(0, 0, 1);

describe("分拣器建筑表面检测", () => {
    beforeEach(() => clearInserterSurfaceCache());

    it("射线命中元数据盒外表面时：给出缩回外延与朝外裁剪平面", () => {
        const target = building();
        const transforms = [[new Matrix4()]];
        const resolver = new InserterSurfaceResolver(
            transforms,
            new Map([[target.index, target]])
        );
        const ends: InserterEndpoint[] = [
            { position: new Vector3(3, 0, 0), up },
            { position: new Vector3(0.5, 0, 0), up },
        ];
        const contact = resolver.resolve(0, 0, ends, 1);
        expect(contact).not.toBeNull();
        if (contact === null) return;

        const length = 2.5;
        const faceX = 1.44; // modelIndex 51: 宽度 3.2 × 0.9 / 2
        const expected = 3 - faceX - length + INSERTER_SURFACE_EMBED;
        expect(contact.extension).toBeCloseTo(expected, 2);

        // 法线指向外部端点（+x），平面允许最多嵌入 EMBED 的距离
        expect(contact.plane.x).toBeCloseTo(1, 3);
        expect(contact.plane.y).toBeCloseTo(0, 3);
        expect(contact.plane.z).toBeCloseTo(0, 3);
        const signed = (x: number, y = 0, z = 0.71) =>
            contact.plane.x * x + contact.plane.y * y + contact.plane.z * z +
            contact.plane.w;
        expect(signed(2)).toBeGreaterThan(0);
        expect(signed(faceX - INSERTER_SURFACE_EMBED + 0.01)).toBeGreaterThan(0);
        expect(signed(faceX - INSERTER_SURFACE_EMBED - 0.05)).toBeLessThan(0);
    });

    it("射线范围内没有建筑时返回 null，由布局退回固定内缩", () => {
        const target = building();
        const resolver = new InserterSurfaceResolver(
            [[new Matrix4()]],
            new Map([[target.index, target]])
        );
        const ends: InserterEndpoint[] = [
            { position: new Vector3(10, 0, 0), up },
            { position: new Vector3(9, 0, 0), up },
        ];
        expect(resolver.resolve(0, 0, ends, 1)).toBeNull();
    });

    it("inserterLayout 使用表面检测外延缩短横梁，未命中时保持旧内缩", () => {
        const ends: InserterEndpoint[] = [
            { position: new Vector3(0, 0, 0), up },
            { position: new Vector3(2, 0, 0), up },
        ];
        const detected = inserterLayout(ends, [false, true], [null, -0.5]);
        const fallback = inserterLayout(ends, [false, true]);
        const zScale = (matrix: Matrix4) =>
            new Vector3().setFromMatrixColumn(matrix, 2).length();

        expect(zScale(detected.beam)).toBeCloseTo(2 + 0.35 - 0.5, 5);
        expect(zScale(fallback.beam)).toBeCloseTo(2 + 0.35 - 0.35, 5);
    });
});
