import {
    AlwaysStencilFunc,
    BoxGeometry,
    EqualStencilFunc,
    Group,
    KeepStencilOp,
    Mesh,
    MeshBasicMaterial,
    ReplaceStencilOp,
} from "three";
import {
    BUILDING_RENDER_ORDER,
    SORTER_RENDER_ORDER,
    markBuildingOccluder,
    markSorterOccluded,
} from "@/render/occlusionPriority";

describe("建筑与分拣器遮挡优先级", () => {
    it("建筑先画、写 stencil；分拣器后画、只测试不写", () => {
        const geometry = new BoxGeometry(1, 1, 1);
        const buildingMaterial = new MeshBasicMaterial();
        const sorterMaterial = new MeshBasicMaterial();
        const building = new Group();
        const buildingMesh = new Mesh(geometry, buildingMaterial);
        building.add(buildingMesh);
        const sorter = new Group();
        const sorterMesh = new Mesh(geometry, [sorterMaterial]);
        sorter.add(sorterMesh);

        markBuildingOccluder(building);
        markSorterOccluded(sorter);

        expect(buildingMesh.renderOrder).toBe(BUILDING_RENDER_ORDER);
        expect(buildingMaterial.stencilWrite).toBe(true);
        expect(buildingMaterial.stencilFunc).toBe(AlwaysStencilFunc);
        expect(buildingMaterial.stencilRef).toBe(1);
        expect(buildingMaterial.stencilZPass).toBe(ReplaceStencilOp);
        expect(buildingMaterial.stencilWriteMask).toBe(0xff);

        expect(sorterMesh.renderOrder).toBe(SORTER_RENDER_ORDER);
        expect(sorterMaterial.stencilWrite).toBe(true);
        expect(sorterMaterial.stencilFunc).toBe(EqualStencilFunc);
        expect(sorterMaterial.stencilRef).toBe(0);
        expect(sorterMaterial.stencilWriteMask).toBe(0);
        expect(sorterMaterial.stencilZPass).toBe(KeepStencilOp);
        expect(sorterMaterial.stencilZFail).toBe(KeepStencilOp);
        expect(sorterMaterial.stencilFail).toBe(KeepStencilOp);

        expect(BUILDING_RENDER_ORDER).toBeLessThan(SORTER_RENDER_ORDER);
        expect(SORTER_RENDER_ORDER).toBeLessThan(9);

        geometry.dispose();
        buildingMaterial.dispose();
        sorterMaterial.dispose();
    });
});
