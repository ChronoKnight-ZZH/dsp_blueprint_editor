import { PerspectiveCamera } from 'three';
import { PlanetMapControls } from '@/planet/PlanetMapControls';
import {
    ROTATE_SPEED_DEFAULT,
    ROTATE_SPEED_MAX,
    ROTATE_SPEED_MIN,
    clampRotateSpeed,
    createDefaultBindings,
    findBindingConflict,
    normalizeBindings,
    resolveCameraAction,
    type InputBindings,
} from '@/render/inputBindings';
import { normalizeInputSettings } from '@/render/inputSettings';

const R = 200.2;
const DEG = Math.PI / 180;

/** 只需要一个够用的假 canvas：构造函数只用 style / clientHeight / 事件绑定 */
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
    controls.anchor.set(0, 0, 1);
    controls.viewDir.set(0, 1, 0);
    controls.tilt = 60 * DEG;
    controls.distance = 150;
    controls.update();
    return { camera, controls };
}

/** 按下某个鼠标键（button：0 左 / 1 中=按住滚轮 / 2 右） */
const press = (
    controls: PlanetMapControls,
    button: number,
    x = 100,
    y = 100,
    mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}
) =>
    controls.onMouseDown({
        button,
        clientX: x,
        clientY: y,
        ctrlKey: !!mods.ctrl,
        shiftKey: !!mods.shift,
        altKey: !!mods.alt,
    } as unknown as PointerEvent);

/** 拖到某个位置（超过 dragThreshold 才算拖拽）；阻尼下拖拽只入队，需要 update() 才会落到相机状态 */
const drag = (controls: PlanetMapControls, x: number, y: number) => {
    controls.onMouseMove({ clientX: x, clientY: y } as unknown as PointerEvent);
    controls.update();
};

const noMods = { ctrlKey: false, shiftKey: false, altKey: false };

describe('inputBindings（键鼠绑定纯数据层）', () => {
    it('默认：按住滚轮 = 拖动，右键 = 视角，左键不动作', () => {
        const bindings = createDefaultBindings();
        expect(resolveCameraAction(bindings, 1, noMods)).toBe('pan');
        expect(resolveCameraAction(bindings, 2, noMods)).toBe('rotate');
        expect(resolveCameraAction(bindings, 0, noMods)).toBeNull();
    });

    it('modifier = none 时按住任意修饰键都不触发（把组合键让给别人）', () => {
        const bindings = createDefaultBindings();
        expect(resolveCameraAction(bindings, 1, { ...noMods, shiftKey: true }))
            .toBeNull();
        expect(resolveCameraAction(bindings, 2, { ...noMods, ctrlKey: true }))
            .toBeNull();
    });

    it('指定修饰键时只要求该键按下', () => {
        const bindings = createDefaultBindings();
        bindings.rotate = { device: 'right', modifier: 'ctrl' };
        expect(resolveCameraAction(bindings, 2, noMods)).toBeNull();
        expect(resolveCameraAction(bindings, 2, { ...noMods, ctrlKey: true }))
            .toBe('rotate');
    });

    it('识别未绑定的按键（中键之外的 button 一律 null）', () => {
        const bindings = createDefaultBindings();
        expect(resolveCameraAction(bindings, 3, noMods)).toBeNull();
        expect(resolveCameraAction(bindings, 4, noMods)).toBeNull();
    });

    it('同一「按键 + 修饰键」绑两个动作算冲突，加修饰键后解除', () => {
        const conflict: InputBindings = {
            pan: { device: 'wheel', modifier: 'none' },
            rotate: { device: 'wheel', modifier: 'none' },
        };
        expect(findBindingConflict(conflict)).toBe(true);

        conflict.rotate.modifier = 'shift';
        expect(findBindingConflict(conflict)).toBe(false);

        // 同一按键、不同修饰键不算冲突
        conflict.pan.modifier = 'ctrl';
        expect(findBindingConflict(conflict)).toBe(false);
    });

    it('normalizeBindings 忽略坏数据并回落默认值', () => {
        const defaults = createDefaultBindings();
        expect(normalizeBindings(null)).toEqual(defaults);
        expect(normalizeBindings('nope')).toEqual(defaults);
        expect(
            normalizeBindings({
                pan: { device: 'keyboard', modifier: 'hyper' },
                rotate: { device: 'left' },
            })
        ).toEqual({
            // 非法 device/modifier → 回落该动作的默认值
            pan: defaults.pan,
            // modifier 缺失 → 回落默认（none）
            rotate: { device: 'left', modifier: 'none' },
        });
    });

    it('clampRotateSpeed 把灵敏度夹在 0.5 ~ 2.5', () => {
        expect(clampRotateSpeed(undefined)).toBe(ROTATE_SPEED_DEFAULT);
        expect(clampRotateSpeed('1.5')).toBe(ROTATE_SPEED_DEFAULT);
        expect(clampRotateSpeed(Number.NaN)).toBe(ROTATE_SPEED_DEFAULT);
        expect(clampRotateSpeed(0)).toBe(ROTATE_SPEED_MIN);
        expect(clampRotateSpeed(99)).toBe(ROTATE_SPEED_MAX);
        expect(clampRotateSpeed(1.8)).toBe(1.8);
    });

    it('normalizeInputSettings：按键走 normalizeBindings，灵敏度单独夹取', () => {
        expect(
            normalizeInputSettings({
                pan: { device: 'left', modifier: 'ctrl' },
                rotate: { device: 'right', modifier: 'none' },
                rotateSpeed: 99,
            })
        ).toEqual({
            bindings: {
                pan: { device: 'left', modifier: 'ctrl' },
                rotate: { device: 'right', modifier: 'none' },
            },
            rotateSpeed: ROTATE_SPEED_MAX,
        });

        // 老存档没有 rotateSpeed → 回落默认 1.0
        expect(normalizeInputSettings(createDefaultBindings()).rotateSpeed).toBe(
            ROTATE_SPEED_DEFAULT
        );
    });
});

describe('PlanetMapControls 按绑定分发鼠标动作', () => {
    it('默认绑定：按住滚轮拖动平移锚点', () => {
        const { controls } = createControls();
        controls.bindings = createDefaultBindings();
        const tiltBefore = controls.tilt;
        const before = controls.anchor.clone();

        press(controls, 1);
        drag(controls, 100, 140);

        expect(controls.anchor.distanceTo(before)).toBeGreaterThan(1e-4);
        // 平移不改俯仰
        expect(controls.tilt).toBeCloseTo(tiltBefore, 9);
    });

    it('默认绑定：左键拖动不参与相机操作（留给点选 / 放置）', () => {
        const { controls } = createControls();
        controls.bindings = createDefaultBindings();
        const before = controls.anchor.clone();
        const tiltBefore = controls.tilt;

        press(controls, 0);
        drag(controls, 60, 160);

        expect(controls.anchor.distanceToSquared(before)).toBeLessThan(1e-12);
        expect(controls.tilt).toBeCloseTo(tiltBefore, 9);
    });

    it('默认绑定：右键拖动改视角，锚点不动', () => {
        const { controls } = createControls();
        controls.bindings = createDefaultBindings();
        const before = controls.anchor.clone();

        press(controls, 2);
        drag(controls, 160, 140);

        expect(controls.tilt).not.toBeCloseTo(60 * DEG, 6);
        expect(controls.anchor.distanceToSquared(before)).toBeLessThan(1e-12);
    });

    it('改成「左键 = 拖动、按住滚轮 = 视角」后按键职责跟着换', () => {
        const { controls } = createControls();
        controls.bindings = {
            pan: { device: 'left', modifier: 'none' },
            rotate: { device: 'wheel', modifier: 'none' },
        };

        // 左键竖直拖 = 平移：锚点动、俯仰不动
        const anchorBefore = controls.anchor.clone();
        const tiltBefore = controls.tilt;
        press(controls, 0);
        drag(controls, 100, 140);
        expect(controls.anchor.distanceTo(anchorBefore)).toBeGreaterThan(1e-4);
        expect(controls.tilt).toBeCloseTo(tiltBefore, 9);

        // 按住滚轮水平拖 = 改方位：viewDir 动、俯仰不动
        const viewBefore = controls.viewDir.clone();
        press(controls, 1);
        drag(controls, 160, 100);
        expect(controls.viewDir.distanceTo(viewBefore)).toBeGreaterThan(1e-4);
        expect(controls.tilt).toBeCloseTo(tiltBefore, 9);
    });

    it('带修饰键的绑定：不按修饰键时该键不动作', () => {
        const { controls } = createControls();
        controls.bindings = {
            pan: { device: 'wheel', modifier: 'none' },
            rotate: { device: 'right', modifier: 'shift' },
        };
        const before = controls.anchor.clone();
        const tiltBefore = controls.tilt;

        press(controls, 2);
        drag(controls, 160, 140);
        expect(controls.anchor.distanceToSquared(before)).toBeLessThan(1e-12);
        expect(controls.tilt).toBeCloseTo(tiltBefore, 9);

        press(controls, 2, 100, 100, { shift: true });
        drag(controls, 160, 140);
        expect(controls.tilt).not.toBeCloseTo(tiltBefore, 6);
    });

    it('不注入 bindings 时沿用 mouseButtons 默认映射（库侧行为不变）', () => {
        const { controls } = createControls();
        expect(controls.bindings).toBeNull();
        const before = controls.anchor.clone();

        press(controls, 0);
        drag(controls, 100, 140);

        // 默认 mouseButtons.LEFT = PAN：左键仍然平移
        expect(controls.anchor.distanceTo(before)).toBeGreaterThan(1e-4);
    });

    it('rotateSpeed 按比例放大转角（同一段拖拽）', () => {
        // 拖 40px 在 1.0× 下只有约 2.2°，夹取边界远够不着，可以直接比倍数
        const dragPx = 40;

        const tiltDelta = (rotateSpeed: number) => {
            const { controls } = createControls();
            controls.bindings = createDefaultBindings();
            controls.rotateSpeed = rotateSpeed;
            const before = controls.tilt;
            press(controls, 2);
            drag(controls, 100, 100 + dragPx);
            return controls.tilt - before;
        };

        const slow = tiltDelta(1.0);
        const fast = tiltDelta(2.5);
        expect(slow).toBeGreaterThan(0);
        expect(fast).toBeCloseTo(slow * 2.5, 9);
    });
});
