/**
 * 构建期**全局开关表** —— 编辑器构建与发布库构建共用这一份配置。
 *
 * 目前包含两组开关，注入方式相同：两个构建脚本各自把对应字段编译成
 * `DefinePlugin` 常量（见 `vue.config.js` 与 `scripts/lib-build/build.js`），
 * 单测由 `jest.config.js` 注入同一份值。
 * ------------------------------------------------------------------
 * 改完必须重新构建对应产物才生效：
 * - web：`yarn build` / `yarn serve` —— 编辑器 + PWA（含「离线模型包」入口）
 * - lib：`yarn build:lib`         —— `dist-lib/` 发布产物
 */

module.exports = {
    /**
     * 本地持久化：默认**开启**。
     * 建筑模型资源保存
     */
    localPersistence: {
        web: true,
        lib: false,
    },
    /**
     * 货物外观：Web 端与发布库都默认**开启**。
     * 传送带起点有 `iconId` 且材质表命中时，货物按物品配色 / 材质 / 图标渲染；
     * 未命中或关闭开关时回退默认外观。
     *
     * 关闭时**同时关闭**堆叠与两侧箭头（货物退化为单层、无侧边箭头），
     * 对应 `PLAIN_CARGO_APPEARANCE`（见 `src/Animation/cargo-config.ts`）。
     */
    cargoAppearance: {
        web: true,
        lib: true,
    },
    /**
     * 黑白主题 / 大气层总开关。
     *
     * - web：`true` 开启 Manifest 大气与 skyGradient 边缘光；
     *   `false` 关闭 Manifest 大气与 skyGradient 边缘光，切换真实大气与程序化云层。
     * - lib：`true` 开启 Manifest 大气与 skyGradient 边缘光，并允许黑白主题；
     *   `false` 关闭全部大气层 / 云层等效果，只保留 `editor` 主题。
     *
     * 改完必须重新构建对应产物才生效。
     */
    monochromeThemes: {
        web: false,
        lib: true,
    },
};
