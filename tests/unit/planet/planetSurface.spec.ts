import { MeshStandardMaterial } from 'three';
import {
    PLANET_SURFACE_MAX_SIZE,
    PLANET_SURFACE_REPEAT,
    applyPlanetSurfaceTexture,
} from '@/planet/planetSurface';
import { assetResolver } from '@lib/asset-resolver';

/**
 * 地表贴图接入的轻量回归（不触网）：
 *   - `url: null` / 空串必须完全不动材质（纯色回退）；
 *   - 运行时资产解析器给出固定文件名，保证「替换部署目录里的图片即可换图」。
 *
 * 真实加载/降采样需要 Image/Canvas 解码，交给浏览器人工验收。
 */
describe('planetSurface · 地表贴图接入', () => {
    it('url=null 不加载，保留纯色材质', () => {
        const material = new MeshStandardMaterial();
        const handle = applyPlanetSurfaceTexture(material, { url: null });
        expect(material.map).toBeNull();
        expect(() => handle.dispose()).not.toThrow();
    });

    it('空串同样视为不加载', () => {
        const material = new MeshStandardMaterial();
        const handle = applyPlanetSurfaceTexture(material, { url: '' });
        expect(material.map).toBeNull();
        handle.dispose();
    });

    it('运行时解析器返回固定文件名 img/texture-3522.png', () => {
        const url = assetResolver.planetSurfaceUrl();
        expect(url).not.toBeNull();
        expect(url!.replace(/\\/g, '/')).toMatch(/img\/texture-3522\.png$/);
    });

    it('默认参数：1024 上限、200×100 重复', () => {
        expect(PLANET_SURFACE_MAX_SIZE).toBe(1024);
        expect(PLANET_SURFACE_REPEAT).toEqual([200, 100]);
    });
});
