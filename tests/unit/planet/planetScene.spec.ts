import { Mesh, SphereGeometry, Vector3 } from 'three';
import { createPlanetScene } from '@/planet/planetScene';
import { PLANET_RADIUS } from '@/planet/planetConstants';

/**
 * 星球场景的固定太阳 / 阴影 / 释放回归。
 *
 * 只验证 three 对象上的标志与纯数学结果；真实投影需要 WebGL，靠人工冒烟。
 */
function create() {
    return createPlanetScene(PLANET_RADIUS, 8);
}

function planetMesh(parts: ReturnType<typeof create>): Mesh {
    const mesh = parts.root.children.find(
        (o): o is Mesh => o instanceof Mesh && o.geometry instanceof SphereGeometry
    );
    if (mesh === undefined) throw new Error("planet mesh not found");
    return mesh;
}

describe('createPlanetScene · 固定太阳与阴影（阶段 A/C/E）', () => {
    it('太阳为 π 强度、开启投影并配置 2048² shadow map', () => {
        const parts = create();
        try {
            expect(parts.dirLight.intensity).toBeCloseTo(Math.PI, 12);
            expect(parts.dirLight.castShadow).toBe(true);
            expect(parts.dirLight.shadow.mapSize.x).toBe(2048);
            expect(parts.dirLight.shadow.mapSize.y).toBe(2048);
            expect(parts.dirLight.position.length()).toBeGreaterThan(PLANET_RADIUS);
        } finally {
            parts.dispose();
        }
    });

    it('星球球面接收阴影，太阳 target 在场景图内', () => {
        const parts = create();
        try {
            expect(planetMesh(parts).receiveShadow).toBe(true);
            // 球面深度后推，避免贴近地表的经纬网格 z-fight
            const sphereMaterial = planetMesh(parts).material as {
                polygonOffset: boolean;
                polygonOffsetFactor: number;
                polygonOffsetUnits: number;
            };
            expect(sphereMaterial.polygonOffset).toBe(true);
            expect(sphereMaterial.polygonOffsetFactor).toBeGreaterThan(0);
            expect(sphereMaterial.polygonOffsetUnits).toBeGreaterThan(0);
            // target 必须挂在 root 下，否则 matrixWorld 不随场景更新
            expect(parts.dirLight.target.parent).toBe(parts.root);
        } finally {
            parts.dispose();
        }
    });

    it('setSunDirection 是幂等的；setShadowBounds 只改覆盖范围，不旋转太阳', () => {
        const parts = create();
        try {
            parts.setSunDirection(null);
            const first = parts.dirLight.position.clone();
            parts.setSunDirection(null);
            expect(parts.dirLight.position.distanceTo(first)).toBeLessThan(1e-9);
            expect(parts.dirLight.shadow.camera.right).toBeCloseTo(
                Math.max(20, 1.2 * PLANET_RADIUS),
                9
            );

            parts.setSunDirection(new Vector3(1, 0, 0));
            const beforeBounds = parts.dirLight.position.clone();
            const pivot = new Vector3(PLANET_RADIUS, 0, 0);
            parts.setShadowBounds([
                { center: pivot.clone().add(new Vector3(100, 0, 0)), radius: 10 },
            ]);

            // 太阳位置不动，只有正交半宽按 reach+8、×1.2 放大
            expect(parts.dirLight.position.distanceTo(beforeBounds)).toBeLessThan(
                1e-9
            );
            expect(parts.dirLight.shadow.camera.right).toBeCloseTo(
                1.2 * (100 + 10 + 8),
                9
            );
        } finally {
            parts.dispose();
        }
    });

    it('dispose 可重复调用（含 shadow 资源）', () => {
        const parts = create();
        expect(() => parts.dispose()).not.toThrow();
        expect(() => parts.dispose()).not.toThrow();
    });
});
