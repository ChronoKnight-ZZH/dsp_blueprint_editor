import { Vector3 } from 'three';
import { computeBlueprintFocus } from '@/planet/focus';

const R = 200.2;
const DEG = Math.PI / 180;

/** 纬度 0、给定经度（弧度）处的球面点 */
const onEquator = (lon: number, radius = R) =>
    new Vector3(Math.sin(lon), 0, Math.cos(lon)).multiplyScalar(radius);

const options = {
    planetRadius: R,
    fov: 50 * DEG,
    aspect: 16 / 9,
};

describe('computeBlueprintFocus（整份蓝图取景）', () => {
    it('单个建筑：中心落在球面点上，距离取单点默认值', () => {
        const focus = computeBlueprintFocus(
            [{ center: new Vector3(0, 0, R) }],
            options
        );

        expect(focus).not.toBeNull();
        expect(focus!.point.distanceTo(new Vector3(0, 0, R))).toBeLessThan(1e-9);
        expect(focus!.distance).toBeCloseTo(R * 0.5, 9);
    });

    it('跨经度接缝的建筑群：中心不会被拉到球心或对面', () => {
        const points = [-5, 0, 5].map((deg) => ({
            center: onEquator(deg * DEG),
        }));
        const focus = computeBlueprintFocus(points, options);

        expect(focus).not.toBeNull();
        // 三个点关于 +Z 对称：中心就是 +Z 方向
        expect(focus!.point.angleTo(new Vector3(0, 0, 1))).toBeLessThan(1e-9);
        expect(focus!.point.length()).toBeCloseTo(R, 6);
    });

    it('分布接近对跖时没有有意义的中心，返回 null', () => {
        const focus = computeBlueprintFocus(
            [
                { center: new Vector3(0, 0, R) },
                { center: new Vector3(0, 0, -R) },
            ],
            options
        );
        expect(focus).toBeNull();
    });

    it('球心占位盒（未知模型）被跳过；全是占位盒时返回 null', () => {
        const focus = computeBlueprintFocus(
            [
                { center: new Vector3(0, 0, 0) },
                { center: new Vector3(0, 0, R) },
            ],
            options
        );
        expect(focus).not.toBeNull();
        expect(focus!.point.angleTo(new Vector3(0, 0, 1))).toBeLessThan(1e-9);

        expect(
            computeBlueprintFocus([{ center: new Vector3(0, 0, 0) }], options)
        ).toBeNull();
        expect(computeBlueprintFocus([], options)).toBeNull();
    });

    it('范围越大镜头拉得越远，且小蓝图有最近距离下限', () => {
        const narrow = computeBlueprintFocus(
            [-2, 2].map((deg) => ({ center: onEquator(deg * DEG) })),
            options
        );
        const wide = computeBlueprintFocus(
            [-20, 20].map((deg) => ({ center: onEquator(deg * DEG) })),
            options
        );

        expect(narrow).not.toBeNull();
        expect(wide).not.toBeNull();
        expect(narrow!.distance).toBeCloseTo(R * 0.5, 9);
        expect(wide!.distance).toBeGreaterThan(narrow!.distance);
    });

    it('取景距离受 minDistance / maxDistance 夹取', () => {
        const wide = [-40, 40].map((deg) => ({ center: onEquator(deg * DEG) }));
        const focus = computeBlueprintFocus(wide, {
            ...options,
            minDistance: 10,
            maxDistance: 150,
        });
        expect(focus!.distance).toBe(150);
    });

    it('建筑外扩半径会把取景范围计入', () => {
        const base = computeBlueprintFocus(
            [{ center: new Vector3(0, 0, R) }],
            options
        );
        const sized = computeBlueprintFocus(
            [{ center: new Vector3(0, 0, R), extent: 60 }],
            options
        );

        expect(base).not.toBeNull();
        expect(sized).not.toBeNull();
        expect(sized!.distance).toBeGreaterThan(base!.distance);
    });
});
