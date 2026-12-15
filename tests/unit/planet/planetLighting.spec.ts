import { BasicShadowMap, DirectionalLight, Matrix4, PCFShadowMap, Vector3 } from 'three';
import {
    SUN_INTENSITY,
    applySunFrame,
    configureRendererShadow,
    createSunFrame,
    defaultShadowExtent,
    defaultSunFrame,
    fitShadowExtent,
    markShadowDirty,
    meanSurfaceDirectionFromMatrices,
    shadowBoundsFromSelectBoxes,
    sunDirectionOf,
} from '@/planet/planetLighting';

const R = 200.2;

/**
 * 阶段 A 的回归：固定太阳的强度/方向基、蓝图中点方向、以及“renderer stub 无
 * shadowMap 时不崩”。真实阴影需要 WebGL，留给后续阶段的人工冒烟。
 */
describe('固定太阳 planetLighting（阶段 A）', () => {
    it('太阳强度为 π', () => {
        expect(SUN_INTENSITY).toBeCloseTo(Math.PI, 12);
    });

    it('局部基正交，pivot 落在球面上', () => {
        const frame = createSunFrame(new Vector3(1, 0, 0), R);
        expect(frame.pivot.distanceTo(new Vector3(R, 0, 0))).toBeLessThan(1e-9);
        expect(frame.radial.dot(frame.north)).toBeCloseTo(0, 12);
        expect(frame.radial.dot(frame.tangent)).toBeCloseTo(0, 12);
        expect(frame.north.dot(frame.tangent)).toBeCloseTo(0, 12);
    });

    it('极区方向回退 ±Z，不产生 NaN', () => {
        const northPole = createSunFrame(new Vector3(0, 1, 0), R);
        const southPole = createSunFrame(new Vector3(0, -1, 0), R);
        for (const frame of [northPole, southPole]) {
            for (const v of [frame.radial, frame.north, frame.tangent]) {
                expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
            }
            expect(vLength(frame.north)).toBeCloseTo(1, 12);
            expect(frame.north.dot(frame.radial)).toBeCloseTo(0, 12);
        }
    });

    it('零向量方向回退默认 +Z 区域', () => {
        const frame = createSunFrame(new Vector3(0, 0, 0), R);
        expect(frame.radial.distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-9);
    });

    it('太阳位置由 radial/north/tangent 三项偏移决定，target 在蓝图中心', () => {
        const light = new DirectionalLight(0xffffff, SUN_INTENSITY);
        const frame = defaultSunFrame(R);
        applySunFrame(light, frame, R);

        expect(light.target.position.distanceTo(frame.pivot)).toBeLessThan(1e-9);

        const dir = light.position
            .clone()
            .sub(light.target.position)
            .normalize();
        expect(dir.dot(frame.radial)).toBeGreaterThan(0.6);
        expect(dir.dot(frame.north)).toBeGreaterThan(0);
        expect(dir.dot(frame.tangent)).toBeGreaterThan(0);
    });

    it('shadow 相机参数：2048²、按 extent 对称、远平面按星球半径', () => {
        const light = new DirectionalLight();
        applySunFrame(light, defaultSunFrame(R), R, 123);

        const camera = light.shadow.camera;
        expect(light.shadow.mapSize.x).toBe(2048);
        expect(light.shadow.mapSize.y).toBe(2048);
        expect(camera.left).toBe(-123);
        expect(camera.right).toBe(123);
        expect(camera.top).toBe(123);
        expect(camera.bottom).toBe(-123);
        expect(camera.far).toBeCloseTo(8 * R, 9);
    });

    it('sunDirectionOf 取“位置 − target”，与 applySunFrame 写入的方向一致', () => {
        const light = new DirectionalLight(0xffffff, SUN_INTENSITY);
        applySunFrame(light, defaultSunFrame(R), R);

        const dir = sunDirectionOf(light);
        expect(vLength(dir)).toBeCloseTo(1, 12);
        expect(dir.dot(new Vector3(1.4, 1.8, 2.6).normalize())).toBeCloseTo(
            1,
            9
        );
    });

    it('蓝图中心方向：跳过球心退化矩阵，按单位向量求和', () => {
        const near = new Matrix4().makeTranslation(0, 0, R);
        const side = new Matrix4().makeTranslation(R * 0.2, 0, R);
        const hidden = new Matrix4().makeScale(1e-6, 1e-6, 1e-6);

        const dir = meanSurfaceDirectionFromMatrices([near, side, hidden]);
        expect(dir).not.toBeNull();
        expect(dir!.length()).toBeCloseTo(1, 12);
        expect(dir!.z).toBeGreaterThan(0.9);
    });

    it('没有可用建筑 / 对跖分布时返回 null（调用方回退默认）', () => {
        const hidden = new Matrix4().makeScale(1e-6, 1e-6, 1e-6);
        expect(meanSurfaceDirectionFromMatrices([])).toBeNull();
        expect(meanSurfaceDirectionFromMatrices([hidden])).toBeNull();

        const a = new Matrix4().makeTranslation(0, 0, R);
        const b = new Matrix4().makeTranslation(0, 0, -R);
        expect(meanSurfaceDirectionFromMatrices([a, b])).toBeNull();
    });

    it('renderer stub 没有 shadowMap 时安全跳过；有则开启 PCF 并按需更新', () => {
        expect(() => configureRendererShadow({})).not.toThrow();

        const shadowMap = {
            enabled: false,
            type: BasicShadowMap,
            autoUpdate: true,
            needsUpdate: false,
        };
        configureRendererShadow({ shadowMap });
        expect(shadowMap.enabled).toBe(true);
        expect(shadowMap.type).toBe(PCFShadowMap);
        expect(shadowMap.autoUpdate).toBe(false);
        expect(shadowMap.needsUpdate).toBe(true);

        // three 在每次 shadow pass 后会把 needsUpdate 复位；变化时再标记一次
        shadowMap.needsUpdate = false;
        markShadowDirty({ shadowMap });
        expect(shadowMap.needsUpdate).toBe(true);
    });

    it('只有 enabled/type 的旧 stub 也能配置（可选字段缺省时跳过）', () => {
        const minimal = { enabled: false, type: BasicShadowMap };
        expect(() => configureRendererShadow({ shadowMap: minimal })).not.toThrow();
        expect(minimal.enabled).toBe(true);
    });

    it('阴影范围：空蓝图回退默认，单建筑按 +8 与 20% 余量外扩', () => {
        const frame = createSunFrame(new Vector3(0, 0, 1), R);

        expect(fitShadowExtent([], frame.pivot, R)).toBe(defaultShadowExtent(R));

        // pivot 上的单位建筑：reach=1 → fitRadius=max(8,9)=9 → extent=max(20,10.8)=20
        expect(
            fitShadowExtent(
                [{ center: frame.pivot.clone(), radius: 1 }],
                frame.pivot,
                R
            )
        ).toBe(20);

        // 距 pivot 100、半径 10：reach=110 → fitRadius=118 → extent=141.6
        const far = frame.pivot.clone().add(new Vector3(100, 0, 0));
        expect(
            fitShadowExtent([{ center: far, radius: 10 }], frame.pivot, R)
        ).toBeCloseTo(1.2 * 118, 9);
    });

    it('选择盒提取：跳过球心占位与零缩放', () => {
        const near = new Matrix4().makeTranslation(0, 0, R);
        const hidden = new Matrix4().makeScale(1e-6, 1e-6, 1e-6);
        const atCenter = new Matrix4();

        const bounds = shadowBoundsFromSelectBoxes(
            [near, hidden, atCenter],
            R
        );
        expect(bounds).toHaveLength(1);
        expect(bounds[0].center.z).toBeCloseTo(R, 9);
        expect(bounds[0].radius).toBeCloseTo(Math.sqrt(3) / 2, 9);
    });
});

function vLength(v: Vector3): number {
    return Math.hypot(v.x, v.y, v.z);
}
