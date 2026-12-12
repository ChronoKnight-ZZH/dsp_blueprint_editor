import {
    BoxGeometry,
    Box3,
    Group,
    Matrix4,
    Mesh,
    MeshStandardMaterial,
} from 'three';
import { GlbModelInstances } from '@/models/glbInstances';
import type { LoadedGlbModel } from '@/models/glbLoader';

/**
 * 阶段 C 的模型侧回归：GLB 子网格的投影策略。
 *
 * 真实投影需要 WebGL（Jest 只有 jsdom），这里只验证挂在 `InstancedMesh`
 * 上的标志与 shadow pass 门控；画面效果靠人工冒烟。
 */
function fakeModel(
    material: Mesh['material'],
    geometry?: Mesh['geometry']
): LoadedGlbModel {
    const scene = new Group();
    scene.add(new Mesh(geometry ?? new BoxGeometry(1, 1, 1), material));
    return {
        name: 'test-model',
        url: '',
        scene,
        bbox: new Box3(),
    };
}

function build(material: Mesh['material'], geometry?: Mesh['geometry']) {
    return new GlbModelInstances(
        fakeModel(material, geometry),
        new Matrix4(),
        [new Matrix4()]
    ).meshes[0];
}

describe('GlbModelInstances · 阴影标志（阶段 C）', () => {
    it('不透明材质：投影 + 接收，无需分组门控', () => {
        const mesh = build(new MeshStandardMaterial());
        expect(mesh.castShadow).toBe(true);
        expect(mesh.receiveShadow).toBe(true);
        // 未安装分组门控（Object3D 原型上虽有空的 onBeforeShadow，但不是自有属性）
        expect(
            Object.prototype.hasOwnProperty.call(mesh, 'onBeforeShadow')
        ).toBe(false);
    });

    it('纯半透明材质：只接收，不投影', () => {
        const mesh = build(new MeshStandardMaterial({ transparent: true }));
        expect(mesh.castShadow).toBe(false);
        expect(mesh.receiveShadow).toBe(true);
    });

    it('alphaTest 镂空：保留投影（深度材质会复制 map/alphaTest）', () => {
        const mesh = build(
            new MeshStandardMaterial({ transparent: true, alphaTest: 0.5 })
        );
        expect(mesh.castShadow).toBe(true);
    });

    it('混合材质：按 materialIndex 关闭透明槽的深度写入，并在之后恢复', () => {
        const geometry = new BoxGeometry(1, 1, 1);
        geometry.clearGroups();
        geometry.addGroup(0, 12, 0);
        geometry.addGroup(12, 12, 1);

        const mesh = build(
            [
                new MeshStandardMaterial(),
                new MeshStandardMaterial({ transparent: true }),
            ],
            geometry
        );
        expect(mesh.castShadow).toBe(true);
        expect(
            Object.prototype.hasOwnProperty.call(mesh, 'onBeforeShadow')
        ).toBe(true);

        const depth = { depthWrite: true, colorWrite: true };
        const before = mesh.onBeforeShadow as unknown as (
            ...args: unknown[]
        ) => void;
        const after = mesh.onAfterShadow as unknown as (
            ...args: unknown[]
        ) => void;

        // three 0.160 运行时参数：... geometry, depthMaterial, group
        before(null, null, null, null, null, depth, { materialIndex: 0 });
        expect(depth.depthWrite).toBe(true);
        expect(depth.colorWrite).toBe(true);

        before(null, null, null, null, null, depth, { materialIndex: 1 });
        expect(depth.depthWrite).toBe(false);
        expect(depth.colorWrite).toBe(false);

        after(null, null, null, null, null, depth, null);
        expect(depth.depthWrite).toBe(true);
        expect(depth.colorWrite).toBe(true);
    });
});
