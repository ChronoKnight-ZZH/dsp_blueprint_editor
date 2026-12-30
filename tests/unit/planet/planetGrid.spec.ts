import { Vector3 } from 'three';
import { createPlanetGrid, createPlanetGridLut, GRID_SURFACE_LIFT } from '@/planet/planetGrid';
import { PLANET_RADIUS } from '@/planet/planetConstants';

/**
 * 经纬网格 LUT 与单网格材质的回归。
 *
 * 真实画线依赖 WebGL（导数/着色器编译），这里只验证：
 *   - 纬度带表确实来自 `planetBands`（赤道 1000 经线、极区 20）；
 *   - 单网格只有一个 Mesh、透明/不写深度；
 *   - 颜色/太阳方向的 uniform 更新路径。
 */
describe('planetGrid · 单网格线条 LOD', () => {
    it('LUT：赤道 1000 经线、极区 20，纬向跨度为 500 格', () => {
        const lut = createPlanetGridLut(200);
        expect(lut.latitudeGridSpan).toBe(500);
        expect(lut.bandCount).toBe(12);

        expect(lut.bandEnds[0]).toBe(80);
        expect(lut.longitudeGridCounts[0]).toBe(1000);
        expect(lut.bandEnds[lut.bandCount - 1]).toBe(250);
        expect(lut.longitudeGridCounts[lut.bandCount - 1]).toBe(20);

        // 带上界严格递增、经线数随纬度递减
        for (let i = 1; i < lut.bandCount; i += 1) {
            expect(lut.bandEnds[i]).toBeGreaterThan(lut.bandEnds[i - 1]);
            expect(lut.longitudeGridCounts[i]).toBeLessThan(
                lut.longitudeGridCounts[i - 1]
            );
        }
    });

    it('单 Mesh：1 个 draw call 的透明网格，不写深度', () => {
        const grid = createPlanetGrid(PLANET_RADIUS, 8);
        try {
            expect(grid.mesh.geometry.parameters.radius).toBeCloseTo(
                PLANET_RADIUS + GRID_SURFACE_LIFT,
                9
            );
            // 必须低于传送带带面厚度（0.05），否则经纬线会盖到带面上
            expect(GRID_SURFACE_LIFT).toBeLessThan(0.05);
            expect(grid.mesh.renderOrder).toBe(-1);
            expect(grid.mesh.material.transparent).toBe(true);
            expect(grid.mesh.material.depthWrite).toBe(false);
            expect(grid.mesh.material.uniforms.uBandCount.value).toBeGreaterThan(
                0
            );
        } finally {
            grid.dispose();
        }
    });

    it('颜色与太阳方向写入 uniform', () => {
        const grid = createPlanetGrid(PLANET_RADIUS, 8);
        try {
            grid.setColor(0x50fa50);
            const color = grid.mesh.material.uniforms.uGridColor
                .value as unknown as { x: number; y: number; z: number; w: number };
            expect(color.y).toBeGreaterThan(color.x);
            expect(color.w).toBeCloseTo(0.8, 9);

            grid.setSunDirection(new Vector3(3, 0, 0));
            const sun = grid.mesh.material.uniforms.uSunDirection
                .value as Vector3;
            expect(sun.x).toBeCloseTo(1, 9);
            expect(sun.length()).toBeCloseTo(1, 9);
        } finally {
            grid.dispose();
        }
    });
});
