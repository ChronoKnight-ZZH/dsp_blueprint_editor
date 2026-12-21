import { createApp } from "vue";
import i18n from "./i18n";
import { readLayoutMode } from "./editor/layoutMode";
import { preloadItemRecipeIcons } from "./data/icons";
// 工作台配色变量（标题栏 / 侧栏 / 状态栏）的单一来源
import "./styles/workbench.scss";
import "./styles/game-fonts.scss";

// 页面加载时就把物品 / 配方选择面板的图标拉进缓存，避免首次打开面板时逐个加载
void preloadItemRecipeIcons();

/**
 * 按 localStorage 的布局开关分流挂载。
 *
 * 两套 App 的 `<style>` 都是全局样式（旧布局还额外带 body / .sidebar 等），
 * 同时加载会互相覆盖，所以两个入口都走动态导入：只会加载被选中那套的
 * 模板与样式，旧版壳同时因此单独分包，新版用户不会为它付首屏流量。
 */
async function bootstrap() {
    if (readLayoutMode() === "legacy") {
        const { default: AppLegacy } = await import(
            /* webpackChunkName: "app-legacy" */ "./legacy/AppLegacy.vue"
        );
        createApp(AppLegacy).use(i18n).mount("#app");
        return;
    }
    const { default: App } = await import(
        /* webpackChunkName: "app-workbench" */ "./App.vue"
    );
    createApp(App).use(i18n).mount("#app");
}

void bootstrap();
