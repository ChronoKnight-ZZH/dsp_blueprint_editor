import { PerspectiveCamera, Scene, Vector2, Vector3 } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { createPlanetRenderPass } from '@/planet/planetRenderPass';

jest.mock('three/examples/jsm/postprocessing/EffectComposer.js', () => ({
    EffectComposer: jest.fn().mockImplementation(() => ({
        setPixelRatio: jest.fn(),
        setSize: jest.fn(),
        addPass: jest.fn(),
        render: jest.fn(),
        dispose: jest.fn(),
    })),
}));

jest.mock('three/examples/jsm/postprocessing/RenderPass.js', () => ({
    RenderPass: jest.fn(),
}));

jest.mock('three/examples/jsm/postprocessing/ShaderPass.js', () => ({
    ShaderPass: jest.fn().mockImplementation(() => ({
        dispose: jest.fn(),
    })),
}));

jest.mock('three/examples/jsm/postprocessing/UnrealBloomPass.js', () => ({
    UnrealBloomPass: jest.fn().mockImplementation(() => ({
        enabled: true,
        dispose: jest.fn(),
    })),
}));

/**
 * 阶段 1 的回归：统一屏幕管线的两条路径。
 *
 * 真实 RT/深度纹理需要 WebGL，Composer 使用 mock，这里只验证：
 *   - 缺离屏能力的 stub 会降级为直通 `renderer.render`；
 *   - 具备能力时按「RT → 大气 → Bloom → 输出」组织管线，并正确切换 render target。
 */
describe('planetRenderPass · 统一屏幕管线（阶段 1）', () => {
    it('没有离屏能力时直通 renderer.render', () => {
        const calls: unknown[] = [];
        const scene = new Scene();
        const camera = new PerspectiveCamera();
        const pass = createPlanetRenderPass({
            render(s, c) {
                calls.push(s, c);
            },
        });

        expect(pass.offscreen).toBe(false);
        pass.render(scene, camera);
        expect(calls).toEqual([scene, camera]);
        // 大气开关/太阳方向在直通路径上是空操作，但必须可调用
        expect(() => pass.setAtmosphereEnabled(false)).not.toThrow();
        expect(() => pass.setSunDirection(new Vector3(1, 0, 0))).not.toThrow();
        expect(() => pass.dispose()).not.toThrow();
    });

    it('离屏可用时：先渲染到 RT，再交给 EffectComposer', () => {
        const targets: (unknown | null)[] = [];
        let renders = 0;
        const pass = createPlanetRenderPass({
            capabilities: { isWebGL2: true, maxSamples: 4 },
            getDrawingBufferSize: (target: Vector2) => target.set(64, 64),
            setRenderTarget: (target) => {
                targets.push(target);
            },
            render() {
                renders += 1;
            },
        });

        expect(pass.offscreen).toBe(true);
        expect(UnrealBloomPass).toHaveBeenCalledWith(
            new Vector2(64, 64),
            0.65,
            0.85,
            0.72
        );
        const composer = (EffectComposer as unknown as jest.Mock).mock
            .results[0].value;

        pass.render(new Scene(), new PerspectiveCamera());

        expect(renders).toBe(1);
        expect(targets).toHaveLength(2);
        expect(targets[0]).not.toBeNull();
        expect(targets[1]).toBeNull();
        expect(composer.setPixelRatio).toHaveBeenCalledWith(1);
        expect(composer.setSize).toHaveBeenCalledWith(64, 64);
        expect(composer.addPass).toHaveBeenCalledTimes(3);
        expect(composer.render).toHaveBeenCalledTimes(1);
        expect(() => pass.setAtmosphereEnabled(true)).not.toThrow();
        expect(() => pass.setSunDirection(new Vector3(0, 0, 1))).not.toThrow();
        expect(() => pass.dispose()).not.toThrow();
        expect(composer.dispose).toHaveBeenCalledTimes(1);
    });
});
