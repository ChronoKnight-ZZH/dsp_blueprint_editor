import {
    validateAtmosphereManifest,
    type AtmosphereManifest,
} from '@/planet/atmosphereManifest';
import {
    GAME_ATMOSPHERE_HEIGHT_RATIO,
    GAME_ATMOSPHERE_MANIFEST,
    SUPPORTED_MANIFEST_VERSION,
    assertSupportedManifestVersion,
} from '@/planet/gameManifest';

/** 深拷贝真实 manifest，再按用例破坏单个字段 */
function brokenManifest(
    mutate: (manifest: AtmosphereManifest) => void
): AtmosphereManifest {
    const copy: AtmosphereManifest = {
        floats: { ...GAME_ATMOSPHERE_MANIFEST.floats },
        colors: { ...GAME_ATMOSPHERE_MANIFEST.colors },
    };
    mutate(copy);
    return copy;
}

/**
 * 大气 manifest 契约：参数完整性必须在创建 GPU 资源之前校验
 * （与游戏 `new Ku(...)` 的构造期检查一致），缺项/非法半径不能用默认值顶替。
 *
 * 为什么不在这里跑 `createPlanetRenderPass`：它依赖 `three/addons` 的 ESM
 * postprocessing 栈，Jest 默认不转译 node_modules，构造路径本身也只能在
 * 浏览器/WebGL 里验证（见 `yarn serve` 的冒烟结果）。这里覆盖纯数据部分。
 */
describe('planetRenderPass · 大气 manifest 校验', () => {
    it('真实 manifest 通过校验，且与游戏 v14 的大气厚度同源', () => {
        expect(() =>
            validateAtmosphereManifest(GAME_ATMOSPHERE_MANIFEST)
        ).not.toThrow();

        expect(SUPPORTED_MANIFEST_VERSION).toBe(14);
        // (270 − 200) / 200：AtmospherePass 与外圈天光共用这一个比例
        expect(GAME_ATMOSPHERE_HEIGHT_RATIO).toBeCloseTo(0.35, 9);
    });

    it('版本不是 14 时拒绝解析（字段布局可能已变）', () => {
        expect(() => assertSupportedManifestVersion(14)).not.toThrow();
        expect(() => assertSupportedManifestVersion(13)).toThrow(/版本/);
    });

    it('缺少 float 参数时抛错', () => {
        const manifest = brokenManifest((m) => {
            delete (m.floats as Partial<Record<string, number>>)._AtmoDensity;
        });
        expect(() => validateAtmosphereManifest(manifest)).toThrow(
            /_AtmoDensity/
        );
    });

    it('float 参数非有限值时抛错', () => {
        const manifest = brokenManifest((m) => {
            m.floats._SkyAtmosPower = Number.NaN;
        });
        expect(() => validateAtmosphereManifest(manifest)).toThrow(
            /_SkyAtmosPower/
        );
    });

    it('vec4 参数长度或数值非法时抛错', () => {
        const shortColor = brokenManifest((m) => {
            m.colors._Color4 = [1, 1, 1];
        });
        expect(() => validateAtmosphereManifest(shortColor)).toThrow(/_Color4/);

        const nanSky = brokenManifest((m) => {
            m.colors._Sky1 = [0, Number.POSITIVE_INFINITY, 0, 1];
        });
        expect(() => validateAtmosphereManifest(nanSky)).toThrow(/_Sky1/);
    });

    it('_PlanetRadius 非法（外半径不大于地面半径）时抛错', () => {
        const manifest = brokenManifest((m) => {
            m.colors._PlanetRadius = [200, 200, 200, 0];
        });
        expect(() => validateAtmosphereManifest(manifest)).toThrow(
            /_PlanetRadius/
        );
    });

    it('完全缺少 manifest 时给出可读错误', () => {
        expect(() =>
            validateAtmosphereManifest(
                undefined as unknown as AtmosphereManifest
            )
        ).toThrow(/缺少大气 manifest/);
    });
});
