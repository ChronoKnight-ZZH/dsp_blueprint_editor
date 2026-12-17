import {
    resolvePlanetEffectsConfig,
} from "@/planet/planetEffectsConfig";

describe("planetEffectsConfig · 构建期统一开关映射", () => {
    it("true：web / lib 都启用 Manifest 大气与 skyGradient 边缘光", () => {
        const web = resolvePlanetEffectsConfig(true, "web");
        expect(web).toEqual({
            manifestAtmosphere: true,
            realisticPlanet: false,
            skyRim: true,
            skyAtmosphere: true,
        });
        expect(resolvePlanetEffectsConfig(true, "lib")).toEqual(web);
    });

    it("false：web 关闭 Manifest 与边缘光，切换真实大气与程序化云层", () => {
        expect(resolvePlanetEffectsConfig(false, "web")).toEqual({
            manifestAtmosphere: false,
            realisticPlanet: true,
            skyRim: false,
            skyAtmosphere: true,
        });
    });

    it("false：lib 关闭全部大气层 / 云层 / skyGradient 大气效果", () => {
        expect(resolvePlanetEffectsConfig(false, "lib")).toEqual({
            manifestAtmosphere: false,
            realisticPlanet: false,
            skyRim: false,
            skyAtmosphere: false,
        });
    });
});
