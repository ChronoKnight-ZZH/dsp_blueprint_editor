# DSP Blueprint Studio 页面 UI 技术分析报告

- 分析对象：
  - 侧边栏/蓝图信息页：`unpacked/app/.webpack/renderer/main_window/index.js` L27003–L27429（组件 `ph`，渲染段 L27198–L27429）
  - 文本图标插入与图标选择器：同文件 L26815–L26987（常量 `Zd`/`Jd`、组件 `Qd`）
  - 关联依赖：`Gd`（内联图标解析 L26584）、`Hd`/`Vd`（校验/差异 L26563–L26582）、`Kd`（内容可编辑编辑器 L26713–L26814）、`_d`（图标精灵 L25588）、`zd`（缩略图布局表 L26438）
- 分析方法：静态代码走查 + 调用关系还原，所有结论均给出对应行号
- 适用版本：0.1.3（Electron 43.4.0 / React 19.2.8 / Chromium 150）

***

## 目录

1. [代码结构与实现逻辑](#1-代码结构与实现逻辑)
2. [优点与可优化点](#2-优点与可优化点)
3. [潜在问题与风险](#3-潜在问题与风险)
4. [优化改进建议（含实现方案）](#4-优化改进建议含实现方案)
5. [功能验证标准与测试要点](#5-功能验证标准与测试要点)
6. [附录：状态与数据流速查](#6-附录状态与数据流速查)

***

## 1. 代码结构与实现逻辑

### 1.1 模块总览

```text
ph (页面容器 L27003)
├─ 表单状态     p / m.current（本地副本） + h（文档元数据合并值）
├─ 校验与差异   Hd(错误映射) / Vd(变更集)
├─ 数据源       manifest.signals（异步，L27064）
├─ 子模块
│  ├─ 身份字段（缩略图文字/布局/作者/版本）
│  ├─ ThumbnailEditor（5 个图标槽 + 说明文字）
│  ├─ CustomFieldsEditor（最多 20 项）
│  ├─ Inventory（包含设施聚合）
│  ├─ CodeShare（400ms 防抖预览 + 复制）
│  └─ Qd（图标选择器，Portal 到 body，L26827）
├─ 文本编辑器   Kd（contenteditable，L26713）→ 图标 token `\tag;`
└─ 内联图标     _d（CSS 精灵，L25588）+ Gd（token 解析，L26584）
```

### 1.2 侧边栏 `ph`：状态与数据流

**（1）表单状态**

- `h = {...document.metadata, ...document.metadataEdits}`（L27015–L27018），即“已提交元数据”。
- `p` 为本地编辑副本（L27019），`m.current` 与之同步（L27020），保证事件回调拿到最新值。
- 同步 effect：`m.current = h; setP(h); setPicker(undefined)`（L27060–L27061）。**任何外部 `h` 变化都会重置本地表单并关闭选择器**。
- 变更集 `Vd(h, p)`（L26563）只比较 7 个字段：`shortDesc/author/customVersion/description/layout/icons/customFields`（`Bd` L26561）。
- 错误集 `Hd(document.metadata, p)`（L26567）：仅校验发生变化的字段；长度上限 60/60/20/2000，属性名 40、属性值 60，最多 20 项；禁止 CR/LF/Tab，检测孤立 UTF-16 代理项。
- `R = 是否有错误`、`P = 是否有未提交修改`（L27053–L27054）。

**（2）编辑与提交**

| 函数                | 行号     | 行为                                                        |
| ----------------- | ------ | --------------------------------------------------------- |
| `L(patch, flush)` | L27108 | 合并到 `m.current` 并 `setP`；`flush=true` 时立即提交               |
| `D(model)`        | L27096 | 忙或存在校验错误则拒绝；`Vd(h, model)` 非空才 `onChange`；**无变更也返回 true** |
| `I(slot, iconId)` | L27117 | 复制 `icons` 数组后写入并立即提交                                     |
| `U(field, value)` | L27129 | 普通字段直接写；`field-N-name/value` 走 `customFields` 不可变更新       |
| `k(model, field)` | L27124 | 读取普通字段或 `field-N-name/value`                              |
| `flush()`         | L27101 | 供父组件调用：聚焦第一个错误字段并返回 null；否则提交差异                           |

提交时机：输入框失焦（在无选择器打开时）、按 Enter（单行）、点击缩略图槽/清除图标、新建/删除属性、父组件调用 `flush()`。输入过程中不提交，预览区显示「编辑中…」。

**（3）异步资源与预览**

- manifest 加载（L27064–L27075）：`AbortController` + `fetch(dspbptk-assets://game/manifest.json)`；校验 `version === 14` 且 `signals` 为数组；失败写入 `x` 并在页面下方显示错误。每次组件挂载都会请求一次。
- 派生索引：`E` = id→signal（L27026），`T` = tag→signal（L27027）。
- 预览（L27076–L27095）：400ms 防抖；payload `N = {blueprintText, stationEdits, metadataEdits}`（L27055）；用闭包 `e` 标记取消；成功后存 `{input, preview}`，失败存 `{input, error}`。
- 结果展示 `B`（L27198）：仅当 `w.input === N` 且无待提交修改（`!P`）才展示，避免旧结果覆盖新输入。

**（4）渲染结构（L27198–L27429）**

| 区块     | 关键实现                                                                                                                                                               |    |                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :- | :------------------------------ |
| 身份信息   | 缩略图文字、布局下拉（未知布局追加「原布局 N」）、作者、版本                                                                                                                                    |    |                                 |
| 缩略图编辑器 | 背景 `ui-blueprint-file-220px.png`；槽位来自 `zd[layout].slots`；绝对定位 `left = 50 + x - size/2`、`top = 55 - y - size/2`；点击打开选择器；右键/Delete 清除；无图标显示 `ui-icon-unselected.png` |    |                                 |
| 说明文字   | `shortDesc.slice(0, 40)` 经 `Gd` 解析为「文本 + 图标」混合节点，图标带名称提示                                                                                                           |    |                                 |
| 自定义属性  | `customFields === null` 显示「扩展属性格式无法解析，原文将完整保留」；否则逐项渲染，最多 20 项；新增后下一帧聚焦                                                                                             |    |                                 |
| 蓝图介绍   | 多行编辑器                                                                                                                                                              |    |                                 |
| 错误提示   | `role="alert"` 的 `bp-error`                                                                                                                                        |    |                                 |
| 包含设施   | 按 `itemId` 聚合建筑；地基（1131）把装修/无装修数量并入；0 个建筑显示「无设施」                                                                                                                   |    |                                 |
| 代码分享   | 状态文案：字节数 / 生成失败 / 编辑中… / 更新中…；复制按钮在 \`busy                                                                                                                         |    | 有校验错误` 时禁用；`<pre>\` 展示 256 字符片段 |
| 创建信息   | 游戏版本、创建时间（`timeTicks` 放在 title）                                                                                                                                    |    |                                 |
| 图标选择器  | `y` 存在时渲染 `Qd`，并 Portal 到 `document.body`                                                                                                                          |    |                                 |

### 1.3 图标选择器 `Qd`（L26815–L26987）

**（1）静态配置**

- `Zd`（L26815–L26824）：8 个分类 `signal/vein/item/building/recipe/tech/upgrade1/upgrade2`，各对应一个分类图标文件。
- `Jd = true`（L26825）：模块级“固定选择器”开关，默认开启；不随组件卸载重置。

**（2）布局与定位**

- 通过 `createPortal` 渲染到 `document.body`（L26855）。
- `useLayoutEffect`（L26830–L26846）：
  - 尺寸：缩略图模式 692×614，文本模式 412×388；
  - 用 `style.zoom = min(1, (innerWidth-16)/W, (innerHeight-16)/H)` 整体缩放；
  - 按锚点矩形计算 `left/top`，并夹在 8px 视口边距内；
  - `showPopover()` 打开原生 Popover；
  - 若原焦点是键盘可见按钮，则焦点移到当前分类按钮；
  - 监听 `resize` 重新定位；清理时把焦点还给原元素。
- 关闭：`onToggle` 的 `closed` 分支（L26861）、Escape（L26870）、选择完成（文本模式未固定或缩略图模式）。

**（3）数据与网格**

- `m`：当前分类下 `cell !== null`（文本模式还要求 `tag` 存在）的 signal 映射（L26852）。
- 固定 14 列 × 10 行 = 140 格；空位渲染 `<span>`。
- 每格按钮：`aria-label="{name} · {id}"`、`aria-pressed`、hover/focus 设置 tooltip（L26880–L26910）。
- 分组切换按钮使用 `aria-pressed`；分类按钮含图标与文字（缩略图模式）。

**（4）键盘与提示**

- 方向键步长：左右 ±1、上下 ±14（L26890–L26905）；循环查找下一个带 `data-cell` 的按钮。
- Tooltip：显示图标、名称、`\tag;`（文本模式）或 id；位置按 `cell % 14`、`cell < 112` 计算（L26912–L26925）。

**（5）两种模式**

| 模式    | 判定             | 行为                                         |
| ----- | -------------- | ------------------------------------------ |
| 缩略图模式 | `"slot" in y`  | 选择后写 `icons[slot]`，立即提交并关闭                 |
| 文本模式  | `"field" in y` | 仅在“固定”状态下连续插入；调用编辑器 `insert("\\tag;")`，不关闭 |

### 1.4 文本编辑器 `Kd` 与 token 协议

- 输入内容以纯文本保存，图标以 `\tag;` 形式内联；`\tag-;` 表示“图标 + 名称”（`Gd` L26588–L26592）。
- 渲染：`Yd(text, icons)` 将 token 转为带 `data-icon-tag` 的图标节点；未知 tag 保留原文。
- 序列化：`jd` 把 DOM 转成文本片段（含换行、图标 tag）（L26598–L26641），`Wd` 拼接。
- 输入拦截（L26754–L26768）：`beforeinput` 检测以 `;` 结尾的输入，若匹配 `\tag;` 且 tag 存在，则阻止默认输入并整体插入图标节点。
- 粘贴/拖放：粘贴按纯文本走 `insert()`（L26800），拖放禁用（L26803）。
- 复制/剪切：用 `Wd` 的文本切片写入 `text/plain`（L26769–L26775）。
- 组合输入：`compositionstart/end` 期间跳过外部值同步（L26748–L26753、L26792–L26797）。
- 快捷键：Escape 在无选择器时回滚并失焦；Enter 单行或 Ctrl+Enter 失焦，多行普通 Enter 插入换行（L26804–L26812）。
- 无障碍：`role="textbox"`、`aria-multiline`、`aria-readonly`、`aria-invalid`、`aria-describedby` 指向字段错误。

### 1.5 关键调用关系

```text
用户输入
 ├─ Kd.onInput → Wd(DOM) → U(field, text) → L(patch) → setP（仅本地）
 ├─ Kd.onBlur → D() → Hd 校验 → Vd 差异 → onChange → 父级更新 metadataEdits
 └─ beforeinput → 匹配 \tag; → insert() → execCommand("insertHTML")

插入图标按钮
 └─ setY({field, anchor}) → Qd
      ├─ 选择 → Kd.insert("\\tag;")（文本模式）
      └─ 固定/关闭 → 焦点恢复

缩略图槽
 └─ setY({slot, anchor}) → Qd → 选择 → I(slot, id) → L(..., true) → D → onChange

父级文档变化
 └─ h 变化 → effect → setP(h) + 关闭选择器
```

***

## 2. 优点与可优化点

### 2.1 优点

| 维度   | 具体表现                                                                          |
| ---- | ----------------------------------------------------------------------------- |
| 结构   | 页面、字段编辑器、选择器、图标解析、校验各自独立；`Gd/Hd/Vd/Kd` 可单测                                    |
| 状态管理 | 本地副本 + 显式提交，避免每次按键走 IPC；`m.current` 规避闭包过期                                    |
| 异步   | manifest 使用 `AbortController`；预览 400ms 防抖 + 过期结果丢弃                            |
| 校验   | 集中式 `Hd`，覆盖长度、换行、孤立代理项、属性数量；错误带 `aria-describedby`                            |
| 无障碍  | 完整 label、`role="textbox"/"alert"/"dialog"/"tooltip"`、`aria-pressed`、键盘导航、焦点恢复 |
| 交互细节 | 插入按钮 `onMouseDown preventDefault` 保留选区；粘贴/复制转纯文本；选择器点击外部关闭                    |
| 视觉复用 | 图标精灵 `_d` + 布局表 `zd`，缩略图与游戏内一致；未知图标有占位                                        |
| 空态处理 | manifest 失败提示、无设施提示、自定义属性不可解析提示                                               |

### 2.2 可优化点

**性能**

| 编号 | 现状                                | 影响                     | 依据            |
| -- | --------------------------------- | ---------------------- | ------------- |
| P1 | 每次按键 `setP` 触发整个 `ph` 重渲染         | 字段多、建筑多时输入延迟           | L27108–L27115 |
| P2 | manifest 每次挂载重新 fetch             | 切换页签重复加载 702 条 signals | L27064–L27075 |
| P3 | 预览请求无法真正中止，只忽略结果                  | 快速编辑会排队多个编码任务          | L27076–L27095 |
| P4 | `B` 依赖对象引用比较，父级重建对象即触发新预览         | 无意义重算                  | L27198        |
| P5 | 140 格全量渲染、每次分类切换重建                | 单次开销可接受，但无虚拟化/搜索       | L26879–L26910 |
| P6 | 选择器定位仅监听 `resize`，使用 `zoom` 逐次写样式 | 滚动/缩放时布局抖动             | L26830–L26846 |

**可维护性**

| 编号 | 现状                                                                 | 建议                                                                   |
| -- | ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| M1 | `ph` 单组件约 426 行，含 6 个功能区                                           | 拆分 `IdentityFields/ThumbnailEditor/CustomFields/Inventory/CodeShare` |
| M2 | 单字母状态与函数名（`p/m/L/D/I/U/O/z`）                                       | 语义化命名                                                                |
| M3 | 魔法数字：50/55/220、40/60/20/2000、20、140、14、26/46、412/692/388/614、8、400 | 抽常量/配置                                                               |
| M4 | `var V` 在 return 之后声明，JSX 内赋值                                      | 改为 `const caption = ...` 提前计算                                        |
| M5 | `Jd` 模块级可变全局                                                       | 改为 Context + localStorage                                            |
| M6 | 布局表 `zd` 手写硬编码                                                     | 迁移为 JSON/配置，或由资源清单驱动                                                 |
| M7 | `\tag;` 与 `\tag-;` 协议无注释/文档                                        | 在类型与常量中显式声明                                                          |

**用户体验**

| 编号 | 现状                        | 影响                  |
| -- | ------------------------- | ------------------- |
| U1 | 修改只在失焦/Enter/显式 flush 时提交 | 用户误以为已保存；预览停在「编辑中…」 |
| U2 | 外部文档变化会覆盖未提交字段并关闭选择器      | 可能丢失输入（见 R1）        |
| U3 | 缩略图清除仅右键/Delete           | 触屏与鼠标用户不易发现         |
| U4 | 选择器不跟随滚动                  | 面板与按钮脱节             |
| U5 | 「展示所有的图标」是硬编码勾选、不可操作的伪复选框 | 键盘/读屏困惑             |
| U6 | 140 图标无搜索，仅 8 个分类         | 702 个图标查找效率低        |
| U7 | `shortDesc` 截断 40 字符无省略号  | 显示突兀                |
| U8 | 复制按钮禁用只给 `title`，无可见原因    | 用户不知道为何不能复制         |
| U9 | 分类图标/占位图无 `onError` 兜底    | 资源缺失时出现破图           |

***

## 3. 潜在问题与风险

### 3.1 数据一致性与边界场景

| 编号 | 风险                                                                              | 代码依据          | 严重度     |
| -- | ------------------------------------------------------------------------------- | ------------- | ------- |
| R1 | **外部更新覆盖未提交编辑**：`h` 变化即 `setP(h)` 并关闭选择器；若用户正在输入时发生替换物流塔、撤销、父级刷新，未 flush 的内容被丢弃 | L27060–L27061 | 高       |
| R2 | `D()` 在无差异时也返回 true，`flush()` 返回 `{}` 而非 `null`，与“无变更”语义不符                      | L27096–L27106 | 低       |
| R3 | 校验只针对变化字段；文档原有非法值不会报错                                                           | L26567–L26582 | 低（设计取舍） |
| R4 | 长度按 UTF-16 code unit 计算，emoji 可能占 2 个额度，但提示未说明                                  | L27071        | 低       |
| R5 | `B` 的引用比较：父级只要重建 `metadataEdits` 对象就重新预览；反之内容相同但引用相同则不会刷新                       | L27055、L27198 | 中       |
| R6 | 预览期间用户继续编辑，旧请求仍在 Worker 中执行；主进程的“预览取代”会重启 Worker，可能造成卡顿                         | L27076–L27095 | 中       |
| R7 | `manifest` 加载失败仅提示文字，无重试按钮；错误状态持续到重新挂载                                          | L27064–L27075 | 中       |
| R8 | 选择器打开后父级更新导致 `y` 被清空，用户操作被打断                                                    | L27061        | 中       |

### 3.2 交互与输入边界

| 编号  | 风险                                                                                     | 代码依据                      | 严重度 |
| --- | -------------------------------------------------------------------------------------- | ------------------------- | --- |
| I1  | 键盘导航依赖 `e.target.dataset.cell`；若事件目标不是按钮本身（如子元素获得焦点/未来改造）则失效                           | L26890–L26905             | 中   |
| I2  | 左右键跨行：第 14 列按 → 跳到下一行第 1 列；第 1 列按 ← 跳到上一行末列，与二维网格直觉不符                                  | L26890–L26905             | 低   |
| I3  | 每次输入都通过 `Wd` 全量遍历并序列化 contenteditable DOM，长文本/多图标时按键开销随内容线性增长                          | L26790、L26598–L26645      | 低   |
| I4  | 文本模式插入依赖 `S.current.get(field)`；编辑器已卸载时静默失败，用户以为已插入                                    | L27422–27426              | 中   |
| I5  | 粘贴/输入 token 仅识别 `;` 结尾的 `insertText`；输入法组合输入期间不转换，组合结束后也仅按纯文本提交                        | L26754–26768、L26792–26797 | 中   |
| I6  | `document.execCommand("insertHTML"/"delete")` 已废弃，未来 Chromium 可能移除；返回 false 时不会走手动插入回退 | L26736、L26774             | 中   |
| I7  | 缩略图槽的右键清除依赖浏览器对 disabled 按钮的事件策略，Chrome 会抑制部分鼠标事件                                      | L27260–27275（槽按钮）         | 低   |
| I8  | 选择器 `zoom` 缩放在非 Chromium 内核兼容性不足；且以固定 692×614 估算，内容变化会溢出                               | L26832–26845              | 中   |
| I9  | 选择器只在 `resize` 时重定位；页面滚动后与锚点错位                                                         | L26830–26846              | 中   |
| I10 | `Jd` 为全局固定开关，跨实例共享且会话结束即丢失                                                             | L26825、L26867             | 低   |

### 3.3 兼容性

| 编号 | 依赖                                              | 风险                                       | 依据                   |
| -- | ----------------------------------------------- | ---------------------------------------- | -------------------- |
| C1 | Popover API（`showPopover`/`popover`/`onToggle`） | 旧内核或 React <19 不支持时布局 effect 抛错，整个选择器不可用 | L26847、L26855、L26861 |
| C2 | CSS `zoom`                                      | 非 Chromium 行为差异，可能引起点击坐标偏移               | L26837               |
| C3 | `document.execCommand`                          | 已废弃                                      | L26736、L26774        |
| C4 | `Range.comparePoint`、`Selection` 坐标映射           | 复杂 DOM 下选区映射误差                           | L26598–L26663        |
| C5 | 资源 scheme `dspbptk-assets://`                   | 移植到浏览器需替换为 HTTP 路径，并配置 CORS/CSP          | L27066、L27257        |

### 3.4 内存与资源

| 编号 | 风险                                                            | 说明            |
| -- | ------------------------------------------------------------- | ------------- |
| E1 | manifest 每次挂载重复请求，旧请求已 abort，无泄漏但浪费带宽                         | L27064        |
| E2 | `S.current` 持有编辑器句柄，卸载时逐个置空，未整体 `clear()`；影响极小                | L27024、L27157 |
| E3 | 选择器 `resize` 监听有清理；Portal 随组件卸载移除；无显式 `hidePopover`，依赖 DOM 移除 | L26844–26849  |
| E4 | `requestAnimationFrame` 聚焦新属性时未保存句柄，卸载后回调仍执行一次（有可选链保护）        | L27290–27295  |
| E5 | 702 条 signals 常驻内存，属必要数据                                      | L27021        |

***

## 4. 优化改进建议（含实现方案）

### 4.1 状态与提交策略（对应 R1、U1）

**方案：引入“脏字段”模型 + 自动保存**

```tsx
const dirtyRef = useRef(new Set<string>());
const [saving, setSaving] = useState(false);

// 外部文档变化：只同步未编辑字段
useEffect(() => {
  setForm(prev => {
    if (dirtyRef.current.size === 0) return { ...document.metadata, ...document.metadataEdits };
    const next = { ...prev };
    for (const key of Object.keys(prev)) {
      if (!dirtyRef.current.has(key)) next[key] = mergedMeta[key];
    }
    return next;
  });
}, [mergedMeta]);

// 输入：标记脏 + 600ms 自动提交
function updateField(key, value) {
  dirtyRef.current.add(key);
  setForm(f => ({ ...f, [key]: value }));
  scheduleCommit();
}
```

要点：

1. 外部同步时保留脏字段，避免覆盖（R1）。
2. 自动保存 600ms + 失焦立即提交；页面显示「已保存 / 未保存」状态（U1）。
3. 提交成功后清空对应脏标记；失败保留并提示。

### 4.2 组件拆分与常量收敛（对应 M1–M4）

```tsx
<BlueprintIdentityFields form={form} errors={errors} disabled={busy} onChange={updateField} />
<ThumbnailEditor
  layout={form.layout}
  icons={form.icons}
  slots={THUMBNAIL_LAYOUTS[form.layout]?.slots ?? []}
  caption={form.shortDesc.slice(0, CAPTION_LIMIT)}
  signalsById={signalsById}
  onPick={openSlotPicker}
  onClear={clearSlot}
/>
<CustomFieldsEditor fields={form.customFields} errors={errors} onChange={updateField} />
<InventorySummary buildings={scene.buildings} reformSummary={reformSummary} signalsById={signalsById} />
<CodeSharePanel status={previewStatus} preview={preview} disabled={busy || hasErrors} onCopy={onCopy} />
```

```ts
export const FORM_LIMITS = {
  shortDesc: 60, author: 60, customVersion: 20, description: 2000,
  fieldName: 40, fieldValue: 60, maxFields: 20, caption: 40
} as const;

export const THUMBNAIL = {
  width: 220, anchorX: 50, anchorY: 55, previewDelayMs: 400
} as const;

export const ICON_GRID = {
  columns: 14, rows: 10, cellText: 26, cellThumb: 46,
  panelText: { w: 412, h: 388 }, panelThumb: { w: 692, h: 614 }, viewportMargin: 8
} as const;
```

### 4.3 manifest 缓存与重试（对应 P2、R7）

```ts
let manifestPromise: Promise<GameManifest> | null = null;

export function loadManifest(baseUrl: string): Promise<GameManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch(`${baseUrl}manifest.json`)
      .then(res => {
        if (!res.ok) throw new Error("无法载入内置图标");
        return res.json();
      })
      .then(json => {
        if (json.version !== 14 || !Array.isArray(json.signals)) {
          throw new Error("内置图标资源版本不兼容");
        }
        return json;
      })
      .catch(err => { manifestPromise = null; throw err; }); // 允许重试
  }
  return manifestPromise;
}
```

配合页面级「重试」按钮与 `AbortController`（仅卸载时取消 UI 等待，不取消共享请求）。

### 4.4 预览去抖与请求治理（对应 P3、P4、R6）

```tsx
const payloadKey = useMemo(
  () => JSON.stringify({ text: document.blueprintText, station: document.stationEdits, meta: document.metadataEdits }),
  [document.blueprintText, document.stationEdits, document.metadataEdits]
);

useEffect(() => {
  if (!bridge || !previewEnabled) return;
  if (payloadKey === lastPreviewedKey.current) return;
  const timer = setTimeout(async () => {
    const requestKey = payloadKey;
    try {
      const preview = await bridge.previewBlueprintCode(payload);
      if (requestKey === payloadKeyRef.current) {
        lastPreviewedKey.current = requestKey;
        setPreview({ key: requestKey, preview });
      }
    } catch (e) { /* 仅当前 key 生效 */ }
  }, 300);
  return () => clearTimeout(timer);
}, [payloadKey, bridge, previewEnabled]);
```

要点：

1. 用内容键替代对象引用（P4）。
2. 300ms 防抖 + 内容去重，减少 Worker 重启（R6）。
3. 暴露「正在生成…」的 `aria-live` 状态（U1）。

### 4.5 选择器定位与兼容（对应 P6、I8、I9、C1、C2、C3）

**优先使用 CSS Anchor Positioning，回退到 scroll 感知定位：**

```tsx
useLayoutEffect(() => {
  const el = ref.current;
  const update = () => {
    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const scale = Math.min(1, (vw - 16) / panelW, (vh - 16) / panelH);
    el.style.setProperty("--picker-scale", String(scale));
    const left = clamp(r.left - panelW * scale - 8, 8, vw - panelW * scale - 8);
    const top = clamp(r.top, 8, vh - panelH * scale - 8);
    el.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
    el.style.transformOrigin = "0 0";
  };
  update();
  window.addEventListener("resize", update);
  window.addEventListener("scroll", update, true);
  const ro = new ResizeObserver(update);
  ro.observe(document.documentElement);
  return () => {
    window.removeEventListener("resize", update);
    window.removeEventListener("scroll", update, true);
    ro.disconnect();
  };
}, [anchor]);
```

- 用 `transform: scale()` 替代 `zoom`（C2），并避免 `style.left/top` 与缩放耦合。
- 能力检测 `typeof el.showPopover === "function"`；不支持时降级为绝对定位 + 手动点击外部关闭（C1）。
- 关闭时显式 `hidePopover()`（若支持），避免依赖 DOM 移除。

### 4.6 富文本插入改造（对应 I5、I6、C3）

用 `Range` 替换 `execCommand`：

```ts
function insertNodes(editor: HTMLElement, nodes: Node[]) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const frag = document.createDocumentFragment();
  nodes.forEach(n => frag.appendChild(n));
  const last = frag.lastChild!;
  range.insertNode(frag);
  const caret = document.createRange();
  caret.setStartAfter(last);
  caret.collapse(true);
  sel.removeAllRanges();
  sel.addRange(caret);
}
```

并补充：

1. `compositionend` 后再执行一次 token 检测（I5）。
2. 复制/剪切改为读取内部文本模型 `Wd()`，不依赖选区文本（现有实现已如此，可保留）。
3. 为 `insert()` 失败提供回退：直接拼接文本并提示（I4）。

### 4.7 缩略图交互增强（对应 U3、U9）

- 悬停/聚焦时显示明确的「清除」按钮（`aria-label="清除缩略图图标 N"`），保留右键/Delete 快捷键。
- 图标 `<img>` 增加 `onError` 回退到未选中图，并给 `loading="lazy"`、`decoding="async"`。
- 说明文字超长时追加 `…`，并提供 `title` 显示全文（U7）。

### 4.8 选择器体验（对应 U5、U6、I1、I2）

- 将伪复选框改为静态说明文本，移除 `role="checkbox"`/`tabIndex`（U5）。
- 增加搜索框：按 `name`/`id`/`tag` 过滤当前分类；输入 150ms 防抖（U6）。
- 键盘导航改用最近按钮：

```tsx
const button = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-cell]");
const cell = Number(button?.dataset.cell);
```

- 左右移动到行首/行尾时停留，而不是跨行（I2）。
- 分类切换后把焦点移到第一个可用格，避免焦点停留在隐藏节点（现有只在打开时聚焦分类按钮）。

### 4.9 可访问性补强（对应 U8、U5）

- 预览状态容器加 `aria-live="polite"`；错误 `role="alert"` 已有。
- 复制按钮禁用时提供 `aria-describedby` 指向可见原因（U8）。
- 为选择器增加 `aria-modal="false"` 语义说明与「点击外部关闭」提示；`role="dialog"` 已有。

***

## 5. 功能验证标准与测试要点

### 5.1 单元测试

| 对象        | 用例                                                    | 期望                              |
| --------- | ----------------------------------------------------- | ------------------------------- |
| `Gd`      | 普通文本、`\item;`、`\item-;`、未知 tag、相邻 tag、空字符串、非法反斜杠      | 分段正确；未知 tag 保留原文；includeName 正确 |
| `Hd`      | 60/60/20/2000/40/60 边界；含 CR/LF/Tab；孤立代理项；21 个属性；未变更字段 | 仅变更字段报错；错误文案准确                  |
| `Vd`      | 无变更、单字段变更、数组顺序变化、customFields 增删                      | 差异集合正确                          |
| `zd`      | 所有布局的 slots 数量与坐标                                     | 与设计稿一致，槽位数 ≤ 5                  |
| `Kd` 坐标映射 | 文本+图标混合、跨节点选区、空选区                                     | `start/end` 偏移与 `Wd` 一致         |

### 5.2 组件测试

| 编号  | 场景          | 通过标准                            |
| --- | ----------- | ------------------------------- |
| T1  | 输入后失焦       | `onChange` 收到正确差异，预览在 400ms 后更新 |
| T2  | 输入后 Escape  | 字段恢复为已提交值，不触发 `onChange`        |
| T3  | 超长/含换行      | 行内错误显示，`flush()` 拒绝并聚焦首个错误      |
| T4  | 新建属性 20 项   | 第 21 次点击被禁用，提示「最多 20 项属性」       |
| T5  | 删除属性        | 对应 `field-N-*` 编辑值同步移除          |
| T6  | 缩略图选择/清除    | `icons` 正确更新，布局槽位不越界            |
| T7  | 文本图标插入      | 光标位置插入 `\tag;`，编辑器展示图标节点        |
| T8  | 粘贴含 tag 文本  | 转为图标节点而非字面量                     |
| T9  | 选择器分类切换     | 只显示该分类且 `cell` 非空的图标            |
| T10 | 键盘导航        | 方向键在 14×10 网格内移动，Escape 关闭并恢复焦点 |
| T11 | 固定模式        | 文本模式连续插入；缩略图模式选择即关闭             |
| T12 | manifest 失败 | 显示错误、插入按钮禁用、页面不崩溃               |
| T13 | busy 状态     | 整个 fieldset 禁用，复制按钮禁用           |
| T14 | 外部文档更新      | **验证未提交输入是否保留**（当前实现会丢失，修复后应保留） |
| T15 | 滚动/缩放窗口     | 选择器始终贴住锚点且不超出视口                 |

### 5.3 端到端与回归

1. 导入包含 5 个缩略图图标、20 项属性、多行介绍的蓝图 → 修改 → 导出 → 重新导入，字段完全一致。
2. 预览防抖：连续输入 10 个字符，只应产生 1 次预览请求（400ms 后）。
3. 过期结果：快速修改后立即回退，界面不得闪现旧片段。
4. 校验联动：存在错误时复制按钮禁用；修复后可复制。
5. 包含设施：建筑数与图标数一致；地基数量等于 `decorated + undecorated`。
6. 无障碍：仅键盘完成「编辑 → 插入图标 → 选择 → 保存」全流程；axe 扫描无严重项。

### 5.4 兼容性与性能

| 项    | 方法                                          | 标准                           |
| ---- | ------------------------------------------- | ---------------------------- |
| 浏览器  | Chromium 150 / Chrome 最新 / Firefox / Safari | 选择器可打开；无 `showPopover` 时降级可用 |
| 缩放   | 100%/150%/200%，窗口 320×240 至 4K              | 选择器不溢出、不遮挡锚点                 |
| 输入延迟 | React Profiler 记录按键到绘制                      | 1 万建筑场景下 < 50ms              |
| 重渲染  | Profiler 统计每次按键的组件渲染次数                      | 仅表单区渲染，列表/预览不重复计算            |
| 内存   | 反复打开/关闭选择器 100 次                            | 监听器数量稳定，无持续增长                |
| 资源   | 切换页签 10 次                                   | 修复后 manifest 仅请求 1 次         |

***

## 6. 附录：状态与数据流速查

| 符号                 | 行号                       | 含义                          |                  |
| ------------------ | ------------------------ | --------------------------- | :--------------- |
| `h`                | L27015                   | 已提交元数据合并值                   |                  |
| `p` / `m.current`  | L27019–L27020            | 本地表单副本                      |                  |
| `g` / `E` / `T`    | L27021–L27027            | signals 列表 / id 索引 / tag 索引 |                  |
| `S`                | L27024                   | 字段名 → `Kd` 句柄               |                  |
| `y`                | L27023                   | 选择器状态 \`{slot               | field, anchor}\` |
| `w` / `N`          | L27025 / L27055          | 预览结果 / 预览 payload           |                  |
| `A`                | L27028                   | 设施聚合（含地基 1131）              |                  |
| `C` / `R` / `P`    | L27052–L27054            | 错误映射 / 有无错误 / 有无待提交         |                  |
| `F`                | L27190                   | 当前布局的缩略图槽位                  |                  |
| `B`                | L27198                   | 可展示的预览结果                    |                  |
| `zd`               | L26438                   | 缩略图布局槽位表                    |                  |
| `Gd`               | L26584                   | token → 文本/图标节点             |                  |
| `Hd` / `Vd`        | L26567 / L26563          | 校验 / 差异                     |                  |
| `Kd`               | L26713                   | contenteditable 编辑器         |                  |
| `Qd` / `Zd` / `Jd` | L26827 / L26815 / L26825 | 图标选择器 / 分类 / 固定开关           |                  |
| `_d`               | L25588                   | 图标精灵渲染                      |                  |

***

输入：渲染层 bundle 的侧边栏与图标选择器代码段；输出：本报告（Markdown，含逐行依据与可落地改造方案）；费用：本地静态分析，无外部 API（约 16k tokens 量级）；可行性：所有结论均对应具体行号，优化方案均为可在现有 React 结构中直接落地的改造。
