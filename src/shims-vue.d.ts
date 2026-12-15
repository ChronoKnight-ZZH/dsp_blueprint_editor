/* eslint-disable */
declare module "*.vue" {
    import type { DefineComponent } from "vue";
    const component: DefineComponent<{}, {}, any>;
    export default component;
}

declare module "*.md" {
    const content: string;
    export default content;
}

/** webpack `asset/resource` / `asset` 导入：模块默认导出产物 URL */
declare module "*.png" {
    const url: string;
    export default url;
}

declare function gtag(...args: any[]): void;
