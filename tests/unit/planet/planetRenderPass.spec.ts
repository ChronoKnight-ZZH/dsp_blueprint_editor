import { PerspectiveCamera, Scene, Vector2 } from 'three';
import { createPlanetRenderPass } from '@/planet/planetRenderPass';

/**
 * 阶段 1 的回归：统一屏幕管线的两条路径。
 *
 * 真实 RT/深度纹理需要 WebGL，这里只验证：
 *   - 缺离屏能力的 stub 会降级为直通 `renderer.render`；
 *   - 具备能力时按「RT → 全屏 Pass」两次渲染，并正确切换 render target。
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
        expect(() => pass.dispose()).not.toThrow();
    });

    it('离屏可用时：先渲染到 RT，再渲染全屏 Pass', () => {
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
        pass.render(new Scene(), new PerspectiveCamera());

        expect(renders).toBe(2);
        expect(targets).toHaveLength(2);
        expect(targets[0]).not.toBeNull();
        expect(targets[1]).toBeNull();
        expect(() => pass.dispose()).not.toThrow();
    });
});
