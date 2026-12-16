import type { ThemeColors, ThemeName } from "../types";

declare const __DSP_MONOCHROME_THEMES_ENABLED__: boolean | null | undefined;

/**
 * lib 黑白主题（`dark` / `light` / `auto`）的构建期开关。
 *
 * 来源是 `config/persistence.config.js` 的 `monochromeThemes.lib`（单测取 `web`）。
 * 未注入常量时默认开启；关闭后只保留 `editor` 主题。
 */
export function isMonochromeThemeEnabled(): boolean {
    return typeof __DSP_MONOCHROME_THEMES_ENABLED__ === "undefined" ||
        __DSP_MONOCHROME_THEMES_ENABLED__ === null
        ? true
        : __DSP_MONOCHROME_THEMES_ENABLED__ === true;
}

/** 归一化主题名：黑白主题开关关闭时，所有非 `editor` 主题都回退到 `editor`。 */
export function normalizeThemeName(theme: ThemeName): ThemeName {
    if (!isMonochromeThemeEnabled() && theme !== "editor") return "editor";
    return theme;
}

/**
 * 主题色板与解析（dark / light 对齐 v1 的 `Pu` / `resolveTheme`）。
 *
 * dark / light 色值直接从 v1 打包产物读出（`灰灰-简单版本/dsp-blueprint-editor.js` @ 688101），
 * 因此两版切换主题后的观感一致；`editor` 则是把编辑器当前场景观感搬进 lib。
 */
export const THEME_PALETTE: Record<"dark" | "light" | "editor", ThemeColors> = {
    // 复刻编辑器当前观感：星球/网格取自 editor 未套主题时的材质默认色，
    // 背景纯黑由天光/星空（createSkyGradient）覆盖，文字沿用 editor 的默认白字深灰描边。
    editor: {
        sceneBackground: 0x000000,
        // 基色白色：最终观感由地表贴图决定，主题色只作为 tint
        planet: 0xffffff,
        grid: 0xf0f0f0,
        textFill: "#ffffff",
        textStroke: "#44444488",
    },
    dark: {
        sceneBackground: 0x0d1117,
        planet: 0x1c2128,
        grid: 0x6e7681,
        textFill: "#000000ff",
        textStroke: "#ffffff88",
    },
    light: {
        sceneBackground: 0xd8dee4,
        planet: 0xc8d0d8,
        grid: 0xffffff,
        textFill: "#1a1a1a",
        textStroke: "#ffffffaa",
    },
};

/**
 * 把主题名解析成具体色值。
 *
 * `'auto'` 跟随系统 `prefers-color-scheme: light`（与 v1 同一判定）；
 * 无 `window`（SSR / 单测 node 环境）时回落到 dark。返回值是副本，调用方可自由修改。
 */
export function resolveTheme(theme: ThemeName): ThemeColors {
    theme = normalizeThemeName(theme);
    if (theme === "auto") {
        const prefersLight =
            typeof window !== "undefined" &&
            typeof window.matchMedia === "function" &&
            window.matchMedia("(prefers-color-scheme: light)").matches;
        return { ...THEME_PALETTE[prefersLight ? "light" : "dark"] };
    }
    return { ...THEME_PALETTE[theme] };
}
