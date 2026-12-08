import { createApp } from "vue";
import App from "./App.vue";
import i18n from "./i18n";
// 工作台配色变量（标题栏 / 侧栏 / 状态栏）的单一来源
import "./styles/workbench.scss";

createApp(App).use(i18n).mount("#app");
