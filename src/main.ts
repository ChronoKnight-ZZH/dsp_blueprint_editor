import { createApp } from "vue";
import App from "./App.vue";
import i18n from "./i18n";
import { preloadItemRecipeIcons } from "./data/icons";

// 页面加载时就把物品 / 配方选择面板的图标拉进缓存，避免首次打开面板时逐个加载
void preloadItemRecipeIcons();

createApp(App).use(i18n).mount("#app");
