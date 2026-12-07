import { PerspectiveCamera, Vector3 } from 'three';
import { PlanetMapControls } from '@/planet/PlanetMapControls';

const R = 200.2;
const DEG = Math.PI / 180;

/** 单测里只需要一个够用的假 canvas：构造函数只用 style / clientHeight / 事件绑定 */
function fakeDomElement(clientHeight = 900) {
    return {
        style: {} as CSSStyleDeclaration,
        clientHeight,
        addEventListener() { /* noop */ },
        removeEventListener() { /* noop */ },
        setPointerCapture() { /* noop */ },
        releasePointerCapture() { /* noop */ },
    } as unknown as HTMLElement;
}

function createControls() {
    const camera = new PerspectiveCamera(50, 16 / 9, 0.5, 3000);
    const controls = new PlanetMapControls(camera, fakeDomElement());
    controls.planetRadius = R;
    controls.minDistance = 3;
    controls.maxDistance = 1200;
    controls.minHeight = 1.5;
    controls.minTilt = 0;
    controls.maxTilt = 85 * DEG;
    return { camera, controls };
}

const anchor = (v: Vector3, x: number, y: number, z: number) => v.set(x, y, z).normalize();

describe('PlanetMapControls（星球地图相机）', () => {
    it('锚点在球面上：相机高度 = R + minHeight + sin(tilt)·距离，切向偏移 = cos(tilt)·距离', () => {
        const { camera, controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 85 * DEG;
        controls.distance = 150;

        controls.update();

        const radial = camera.position.dot(controls.anchor);
        const tangential = camera.position.dot(controls.viewDir);
        expect(radial).toBeCloseTo(R + 1.5 + 150 * Math.sin(85 * DEG), 6);
        expect(tangential).toBeCloseTo(150 * Math.cos(85 * DEG), 6);
    });

    it('永远看向球面上的锚点（不是球心）', () => {
        const { camera, controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 60 * DEG;
        controls.distance = 150;
        controls.update();

        const target = controls.anchor.clone().multiplyScalar(R);
        const expected = target.sub(camera.position).normalize();
        const dir = camera.getWorldDirection(new Vector3());
        expect(dir.angleTo(expected)).toBeLessThan(1e-6);
    });

    it('相机 up 取当地法线（不再是世界 +Y）', () => {
        const { camera, controls } = createControls();
        // 挑一个不在极点上、也不在赤道上的锚点
        anchor(controls.anchor, 0.5, 0.5, 0.7);
        controls.viewDir.set(1, -1, 0);
        controls.tilt = 30 * DEG;
        controls.distance = 80;
        controls.update();

        expect(camera.up.angleTo(controls.anchor)).toBeLessThan(1e-6);
        // 视线的「上」被 rol 出去后仍是法线方向的主导分量
        const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        expect(up.dot(controls.anchor)).toBeGreaterThan(0);
    });

    it('压到平视时距离被地平线收住，但抬回仰角能复原缩放级别', () => {
        const { controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 85 * DEG;
        controls.distance = 150;
        controls.update();
        expect(controls.effectiveDistance).toBeCloseTo(150, 6);

        controls.setTilt(0);
        // 离地 1.5 处的地平线 ≈ R·acos(R/(R+1.5)) ≈ 24.5
        expect(controls.effectiveDistance).toBeGreaterThan(20);
        expect(controls.effectiveDistance).toBeLessThan(30);
        // 用户设定的距离没有被改写
        expect(controls.distance).toBeCloseTo(150, 6);

        controls.setTilt(85 * DEG);
        expect(controls.effectiveDistance).toBeCloseTo(150, 6);
    });

    it('平视拉远时自动抬高仰角（避免视线穿进球体）', () => {
        const { controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.setTilt(0);
        controls.setDistance(600);

        expect(controls.tilt).toBeGreaterThan(0);
        // 抬到刚好可见之后，设定的距离能真正生效
        expect(controls.effectiveDistance).toBeCloseTo(600, 3);
    });

    it('平移：锚点始终在单位球面上，绕球心转过接近「位移 / R」的角度', () => {
        const { controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 85 * DEG;
        controls.distance = 150;
        controls.update();

        const before = controls.anchor.clone();
        controls.pan(120, 0);
        controls.update();

        expect(controls.anchor.length()).toBeCloseTo(1, 9);
        // 目标点处的地面尺度：2·151.5·tan(25°)/900 ≈ 0.157 世界单位/像素
        const angle = before.angleTo(controls.anchor);
        expect(angle).toBeGreaterThan(0.08);
        expect(angle).toBeLessThan(0.11);
        // 平移后水平朝向仍应该落在切平面里
        expect(controls.viewDir.dot(controls.anchor)).toBeCloseTo(0, 9);
    });

    it('旋转：水平只改方位、竖直只改仰角', () => {
        const { controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 45 * DEG;
        controls.distance = 150;

        const anchorBefore = controls.anchor.clone();
        const tiltBefore = controls.tilt;

        controls.rotate(200, 0);
        expect(controls.anchor.angleTo(anchorBefore)).toBeLessThan(1e-9);
        expect(controls.tilt).toBeCloseTo(tiltBefore, 9);
        expect(controls.viewDir.dot(controls.anchor)).toBeCloseTo(0, 9);

        controls.rotate(0, 200);
        expect(controls.tilt).toBeGreaterThan(tiltBefore);
        expect(controls.tilt).toBeCloseTo(tiltBefore + 200 * (50 * DEG) / 900, 9);
    });

    it('仰角夹在 [minTilt, maxTilt]', () => {
        const { controls } = createControls();
        controls.setTilt(-1);
        expect(controls.tilt).toBe(0);
        controls.setTilt(2);
        expect(controls.tilt).toBeCloseTo(85 * DEG, 9);
    });

    it('中键不承担任何操作（缩放只走滚轮）', () => {
        const { controls } = createControls();
        // -1 表示「没有绑定动作」，按下时状态机落到 NONE
        expect(controls.mouseButtons.MIDDLE as unknown as number).toBe(-1);
        expect(controls.mouseButtons.LEFT).not.toBe(-1);
        expect(controls.mouseButtons.RIGHT).not.toBe(-1);
    });

    it('WASD 是平移：W 让视野上移、A 让视野左移（锚点朝屏幕对应方向走）', () => {
        const press = (controls: ReturnType<typeof createControls>['controls'], code: string) => {
            (controls as unknown as { handleKeyDown(e: KeyboardEvent): void })
                .handleKeyDown({ code, preventDefault() { /* noop */ } } as KeyboardEvent);
            controls.updateTimeDelta(0.25);
        };

        // W：位移应该落在屏幕上方向（相机局部 Y，不是 anchor 法线本身）
        {
            const { camera, controls } = createControls();
            anchor(controls.anchor, 0, 0, 1);
            controls.viewDir.set(0, 1, 0);
            controls.tilt = 60 * DEG;
            controls.distance = 150;
            controls.update();

            const before = controls.anchor.clone();
            const screenUp = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
            press(controls, 'KeyW');

            const moved = controls.anchor.clone().sub(before);
            expect(moved.length()).toBeGreaterThan(0);
            expect(moved.dot(screenUp)).toBeGreaterThan(0);
        }

        // A：位移应该落在屏幕左方向（即 −right）
        {
            const { camera, controls } = createControls();
            anchor(controls.anchor, 0, 0, 1);
            controls.viewDir.set(0, 1, 0);
            controls.tilt = 60 * DEG;
            controls.distance = 150;
            controls.update();

            const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
            const before = controls.anchor.clone();
            press(controls, 'KeyA');

            const moved = controls.anchor.clone().sub(before);
            expect(moved.length()).toBeGreaterThan(0);
            expect(moved.dot(right)).toBeLessThan(0);
        }
    });

    it('Q/E 是左右转向：只改方位、不改仰角，Q 与 E 方向相反', () => {
        const press = (
            controls: ReturnType<typeof createControls>['controls'],
            code: string
        ) =>
            (controls as unknown as { handleKeyDown(e: KeyboardEvent): void })
                .handleKeyDown({ code, preventDefault() { /* noop */ } } as KeyboardEvent);

        const turn = (code: string) => {
            const { controls } = createControls();
            anchor(controls.anchor, 0, 0, 1);
            controls.viewDir.set(0, 1, 0);
            controls.tilt = 45 * DEG;
            controls.distance = 150;
            controls.update();

            const before = controls.viewDir.clone();
            const anchorBefore = controls.anchor.clone();
            press(controls, code);
            controls.updateTimeDelta(0.5);
            const after = controls.viewDir.clone();

            return {
                controls,
                before,
                after,
                anchorBefore,
                // 绕 anchor 的有符号转角：叉积在法线上的投影
                signed: new Vector3()
                    .crossVectors(before, after)
                    .dot(controls.anchor),
                delta: before.angleTo(after),
            };
        };

        const q = turn('KeyQ');
        const e = turn('KeyE');

        for (const r of [q, e]) {
            // 转向只改方位：仰角与锚点都不动
            expect(r.controls.tilt).toBeCloseTo(45 * DEG, 9);
            expect(r.controls.anchor.angleTo(r.anchorBefore)).toBeLessThan(1e-9);
            expect(r.controls.viewDir.dot(r.controls.anchor)).toBeCloseTo(0, 9);
        }

        // Q 向左（正向方位）、E 向右，速率相同：60°/s × 0.5s = 30°
        expect(q.signed).toBeGreaterThan(0);
        expect(e.signed).toBeLessThan(0);
        expect(q.delta).toBeCloseTo(e.delta, 9);
        expect(q.delta).toBeCloseTo(30 * DEG, 6);

        // 松开按键后不再继续转
        const frozen = q.controls.viewDir.clone();
        (q.controls as unknown as { handleKeyUp(e: KeyboardEvent): void })
            .handleKeyUp({ code: 'KeyQ' } as KeyboardEvent);
        q.controls.updateTimeDelta(0.5);
        expect(q.controls.viewDir.angleTo(frozen)).toBeLessThan(1e-9);
    });

    it('reset() 回到 setHome() 给的入场姿态', () => {
        const { camera, controls } = createControls();
        const home = new Vector3(1, 0, 0);
        const dir = new Vector3(0, 0, 1);
        controls.setHome(home, dir, 85 * DEG, 240);

        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.setTilt(0);
        controls.setDistance(10);
        controls.update();

        controls.reset();
        expect(controls.anchor.angleTo(home)).toBeLessThan(1e-9);
        expect(controls.tilt).toBeCloseTo(85 * DEG, 9);
        expect(controls.distance).toBeCloseTo(240, 9);
        expect(camera.position.dot(controls.anchor))
            .toBeCloseTo(R + 1.5 + 240 * Math.sin(85 * DEG), 6);
    });

    it('N 键带动画复位：动画期间禁用控件，结束后回到距球心 2R 的 +Z 俯瞰', () => {
        const { camera, controls } = createControls();

        anchor(controls.anchor, 0.5, 0.5, 0.7);
        controls.viewDir.set(1, 0, 0);
        controls.setTilt(0);
        controls.setDistance(10);
        controls.update();

        const startPosition = camera.position.clone();
        const startAnchor = controls.anchor.clone();

        (controls as unknown as { handleKeyDown(e: KeyboardEvent): void })
            .handleKeyDown({ code: 'KeyN', preventDefault() { /* noop */ } } as KeyboardEvent);

        // 接管瞬间：相机不动、参数不动，controls 已禁用
        expect(controls.enabled).toBe(false);
        expect(camera.position.distanceTo(startPosition)).toBeCloseTo(0, 9);
        expect(controls.anchor.angleTo(startAnchor)).toBeLessThan(1e-9);

        // 拖拽在动画期间不生效
        controls.onMouseMove({ clientX: 300, clientY: 300 } as unknown as PointerEvent);
        controls.update();
        expect(controls.anchor.angleTo(startAnchor)).toBeLessThan(1e-9);

        const step = 1 / 60;
        const frames = Math.ceil(controls.resetAnimationDuration / step) + 1;
        for (let i = 0; i < frames; i++) {
            controls.updateTimeDelta(step);
            controls.update();
        }

        // 动画结束：控制权交还，终点与 reset(2R) 一致
        expect(controls.enabled).toBe(true);
        expect(controls.anchor.angleTo(new Vector3(0, 0, 1))).toBeLessThan(1e-6);
        expect(controls.tilt).toBeCloseTo(85 * DEG, 9);
        expect(camera.position.length()).toBeCloseTo(2 * R, 4);
        expect(camera.up.angleTo(controls.anchor)).toBeLessThan(1e-6);
    });
});

describe('阻尼（enableDamping）', () => {
    const pointer = (x: number, y: number) =>
        ({ clientX: x, clientY: y, pageX: x, pageY: y } as unknown as PointerEvent);

    /** 四个参数统一摆到「远离夹取边界」的初始状态 */
    function setup() {
        const { camera, controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 45 * DEG;
        controls.distance = 150;
        controls.update();
        return { camera, controls };
    }

    it('拖拽只入队：一帧只应用一部分，继续 update 后收敛到一次性旋转的结果', () => {
        const a = setup();
        const b = setup();
        const viewBefore = b.controls.viewDir.clone();

        // b：一次性应用 100px 水平 + 50px 垂直
        b.controls.rotate(100, 50);

        // a：同一段拖拽走事件 → 只入队
        a.controls.handleMouseDownRotate(pointer(300, 300));
        a.controls.handleMouseMoveRotate(pointer(400, 350));

        const fullAngle = viewBefore.angleTo(b.controls.viewDir);
        a.controls.update();
        const firstFrame = viewBefore.angleTo(a.controls.viewDir);
        expect(firstFrame).toBeGreaterThan(0);
        // 60fps / dampingFactor 0.08 下第一帧只吃掉约 8%
        expect(firstFrame).toBeLessThan(fullAngle * 0.5);

        for (let i = 0; i < 400; i++) a.controls.update();

        // 待应用量在 DAMPING_EPS（1e-5）处清零，收敛误差上限就是它
        expect(a.controls.viewDir.angleTo(b.controls.viewDir)).toBeLessThan(1e-4);
        expect(a.controls.tilt).toBeCloseTo(b.controls.tilt, 4);
    });

    it('关闭阻尼时一次 update 全量生效', () => {
        const { controls } = setup();
        controls.enableDamping = false;

        const before = controls.tilt;
        controls.handleMouseDownRotate(pointer(100, 100));
        controls.handleMouseMoveRotate(pointer(100, 300));
        controls.update();

        // 竖直 200px：k = fov / 画布高度
        expect(controls.tilt - before).toBeCloseTo((200 * 50 * DEG) / 900, 9);
    });

    it('滚轮缩放走阻尼：入队不立即改距离，最终收敛到目标值', () => {
        const { controls } = setup();
        controls.tilt = 85 * DEG;
        controls.update();

        const before = controls.distance;
        const target = before / Math.pow(controls.wheelDollyBase, 100);

        controls.handleMouseWheel({ deltaY: 100 } as WheelEvent);
        expect(controls.distance).toBeCloseTo(before, 9);

        controls.update();
        expect(controls.distance).toBeGreaterThan(before);
        expect(controls.distance).toBeLessThan(target);

        for (let i = 0; i < 400; i++) controls.update();
        // 视距残余 ≤ e^1e-5，用相对误差断言（绝对误差随缩放级别变化）
        expect(Math.abs(controls.distance - target) / target).toBeLessThan(1e-4);
    });

    it('clearDamping 丢掉残余：reset / 聚焦之后不会继续漂', () => {
        const { camera, controls } = setup();

        controls.handleMouseDownRotate(pointer(300, 300));
        controls.handleMouseMoveRotate(pointer(400, 300));
        controls.update();

        controls.clearDamping();
        const view = controls.viewDir.clone();
        const position = camera.position.clone();
        for (let i = 0; i < 120; i++) controls.update();

        expect(controls.viewDir.angleTo(view)).toBeLessThan(1e-9);
        expect(camera.position.distanceTo(position)).toBeLessThan(1e-9);
    });
});

describe('复位动画（N 键）', () => {
    const pressN = (controls: ReturnType<typeof createControls>['controls']) =>
        (controls as unknown as { handleKeyDown(e: KeyboardEvent): void })
            .handleKeyDown({ code: 'KeyN', preventDefault() { /* noop */ } } as KeyboardEvent);

    it('相机沿球面弧线回位，大角度复位不会从星球内部穿过去', () => {
        const { camera, controls } = createControls();
        // 起点：星球背面贴地，终点是 +Z 的 2R 俯瞰 —— 两点近似对跖
        anchor(controls.anchor, 0, 0, -1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 0;
        controls.distance = 5;
        controls.update();
        expect(camera.position.length()).toBeGreaterThan(R);

        pressN(controls);
        expect(controls.enabled).toBe(false);

        const step = 1 / 60;
        const frames = Math.ceil(controls.resetAnimationDuration / step) + 2;
        let minRadius = Infinity;
        for (let i = 0; i < frames; i++) {
            controls.updateTimeDelta(step);
            controls.update();
            minRadius = Math.min(minRadius, camera.position.length());
        }

        // 弧线插值保证全程在球外；直线插值会掉到球心附近
        expect(minRadius).toBeGreaterThan(R);
        expect(controls.enabled).toBe(true);
        expect(camera.position.length()).toBeCloseTo(2 * R, 4);
    });

    it('动画中途 reset() 立即接管：取消动画、恢复 controls', () => {
        const { camera, controls } = createControls();
        anchor(controls.anchor, 0.5, 0.5, 0.7);
        controls.viewDir.set(1, 0, 0);
        controls.tilt = 30 * DEG;
        controls.distance = 60;
        controls.update();

        pressN(controls);
        expect(controls.enabled).toBe(false);

        // 走几帧后再瞬移复位
        controls.updateTimeDelta(1 / 60);
        controls.update();
        controls.updateTimeDelta(1 / 60);
        controls.update();

        controls.reset(2 * controls.planetRadius);
        expect(controls.enabled).toBe(true);
        expect(controls.anchor.angleTo(new Vector3(0, 0, 1))).toBeLessThan(1e-9);

        // 取消后不应再有残余动画
        const settled = camera.position.clone();
        controls.updateTimeDelta(1 / 60);
        controls.update();
        expect(camera.position.distanceTo(settled)).toBeLessThan(1e-9);
    });

    it('resetAnimationDuration = 0 时退回瞬移（供宿主关掉动画）', () => {
        const { camera, controls } = createControls();
        anchor(controls.anchor, 0.5, 0.5, 0.7);
        controls.viewDir.set(1, 0, 0);
        controls.tilt = 30 * DEG;
        controls.distance = 60;
        controls.update();

        controls.resetAnimationDuration = 0;
        pressN(controls);

        expect(controls.enabled).toBe(true);
        expect(camera.position.length()).toBeCloseTo(2 * R, 4);
    });
});

describe('任意姿态过渡（animateToPose / 聚焦动画）', () => {
    /** 按 60fps 推进动画，返回全程相机到球心的最小距离 */
    function runFrames(
        controls: ReturnType<typeof createControls>['controls'],
        camera: ReturnType<typeof createControls>['camera'],
        frames: number
    ) {
        let minRadius = Infinity;
        for (let i = 0; i < frames; i++) {
            controls.updateTimeDelta(1 / 60);
            controls.update();
            minRadius = Math.min(minRadius, camera.position.length());
        }
        return minRadius;
    }

    it('focusSpherePointAnimated 平滑到达与瞬移版本相同的姿态', () => {
        const target = new Vector3(R, 0, 0);

        // 同一目标用瞬移版本先算出终态，动画结束后逐项对齐
        const instant = createControls().controls;
        anchor(instant.anchor, 0, 0, 1);
        instant.viewDir.set(0, 1, 0);
        instant.tilt = 30 * DEG;
        instant.distance = 60;
        instant.update();
        instant.focusSpherePoint(target, 120);

        const { camera, controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 30 * DEG;
        controls.distance = 60;
        controls.update();

        const startAnchor = controls.anchor.clone();
        controls.focusSpherePointAnimated(target, 120);

        // 接管瞬间：静止在原位、controls 已禁用
        expect(controls.enabled).toBe(false);
        expect(controls.anchor.angleTo(startAnchor)).toBeLessThan(1e-9);

        const frames = Math.ceil(controls.resetAnimationDuration / (1 / 60)) + 2;
        const minRadius = runFrames(controls, camera, frames);

        // 全程在球外（弧线而不是穿球直线）
        expect(minRadius).toBeGreaterThan(R);
        expect(controls.enabled).toBe(true);
        expect(controls.anchor.angleTo(instant.anchor)).toBeLessThan(1e-6);
        expect(controls.tilt).toBeCloseTo(instant.tilt, 9);
        expect(controls.distance).toBeCloseTo(instant.distance, 9);
        expect(controls.viewDir.angleTo(instant.viewDir)).toBeLessThan(1e-6);
    });

    it('animateToPose 可过渡到任意给定姿态', () => {
        const { camera, controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 85 * DEG;
        controls.distance = 150;
        controls.update();

        // 目标在极区：同时验证 viewDir 的切平面正交化不会在终点跳变
        const targetAnchor = new Vector3(0, 1, 0);
        const targetViewDir = new Vector3(0, 0, 1);
        controls.animateToPose(
            {
                anchor: targetAnchor.clone(),
                viewDir: targetViewDir.clone(),
                tilt: 40 * DEG,
                distance: 80,
            },
            0.25
        );

        const frames = Math.ceil(0.25 / (1 / 60)) + 2;
        runFrames(controls, camera, frames);

        expect(controls.enabled).toBe(true);
        expect(controls.anchor.angleTo(targetAnchor)).toBeLessThan(1e-6);
        expect(controls.viewDir.angleTo(targetViewDir)).toBeLessThan(1e-6);
        expect(controls.tilt).toBeCloseTo(40 * DEG, 9);
        expect(controls.distance).toBeCloseTo(80, 6);
    });

    it('动画时长 <= 0 时直接落位（供宿主关掉过渡）', () => {
        const { camera, controls } = createControls();
        anchor(controls.anchor, 0, 0, 1);
        controls.viewDir.set(0, 1, 0);
        controls.tilt = 30 * DEG;
        controls.distance = 60;
        controls.update();

        controls.focusSpherePointAnimated(new Vector3(R, 0, 0), 120, 0);

        expect(controls.enabled).toBe(true);
        expect(controls.anchor.angleTo(new Vector3(1, 0, 0))).toBeLessThan(1e-9);
        expect(camera.position.length()).toBeGreaterThan(R);
    });
});
