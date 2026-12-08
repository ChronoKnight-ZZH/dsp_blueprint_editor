/**
 * 顶部菜单栏的数据结构。
 *
 * 菜单定义留在 App.vue（命令要读应用状态），`AppMenuBar` 只负责渲染与交互，
 * 这样菜单组件不依赖任何业务模块。
 */

export interface MenuItemDefinition {
    /** 对应 `AppMenuBar` 抛出的 command id；分隔线留空 */
    id?: string;
    label?: string;
    /** 显示在右侧的快捷键说明，仅作提示，实际绑定在 App.vue */
    shortcut?: string;
    disabled?: boolean;
    /** 复选项（如侧边栏显隐、当前语言） */
    checked?: boolean;
    separator?: boolean;
    /** 分组标题：只作说明，不可点击（如「语言」） */
    header?: boolean;
}

export interface MenuDefinition {
    id: string;
    label: string;
    items: MenuItemDefinition[];
}
