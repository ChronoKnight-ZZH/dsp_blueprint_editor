# 《蓝图工具箱》renderer `index.js` 代码结构与功能分析报告

> 分析对象：`unpacked/app/.webpack/renderer/main_window/index.js`
> 所属应用：**DSP Blueprint Studio**（`dspbptk-blueprint-studio`）v0.1.3
> 分析日期：2026-12-07
> 说明：该文件是 Electron 渲染进程经 **webpack 5 打包** 后的产物（约 1.27 MB、28,093 行、96 个 webpack 模块），局部变量与函数名已被压缩为单字母，但对象属性名、字符串常量、注释、CSS 类名与模块 ID 均保留，可据此还原系统结构与功能。

---

## 1. 文件定位与应用身份

| 项目 | 内容 | 证据 |
|---|---|---|
| 应用名 | DSP Blueprint Studio（产品名），npm 包名 `dspbptk-blueprint-studio` | [package.json](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/package.json#L2-L4) |
| 版本 | 0.1.3 | 同上 |
| 描述 | "DSP blueprint preview and editing studio"（戴森球计划蓝图预览与编辑工作室） | [package.json#L5](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/package.json#L5) |
| 目标游戏 | Dyson Sphere Program（戴森球计划） | 主进程字符串 `Dyson Sphere Program`；窗口标题 `DSP Blueprint Studio Editor` |
| 界面语言 | 简体中文（`lang="zh-CN"`，标题「蓝图工具箱」） | [index.html](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.html#L2-L7) |
| 挂载点 | `<div id="root">`，由 React 接管 | [index.html#L11](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.html#L11) |

**技术栈**（来自 [package.json](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/package.json#L30-L56) 与 [index.js.LICENSE.txt](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js.LICENSE.txt)）：

- **Electron 43.4.0**（桌面壳，主/渲染/preload 三进程）
- **React 19.2.8 + react-dom 19.2.8**（UI 层，`createRoot` + Hooks + `useReducer`）
- **Three.js 0.185.1**（3D 星球与建筑渲染，含 `WebGLRenderer` / `OrbitControls`）
- **TypeScript 5.9**（源码语言，编译后打包）
- **webpack 5.105**（打包，产物含 CSS-in-JS 的 style-loader 注入）
- 测试：**vitest 4**；打包分发：**Electron Forge 7**（Squirrel 安装器）

---

## 2. 文件内部结构

### 2.1 打包产物形态

文件是标准 webpack IIFE 产物：

- 开头是 webpack runtime（`var e = { 模块ID(导出){...} };` 的模块表 + `__webpack_require__` 机制），见 [index.js#L9305-L9326](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L9305-L9326)。
- 共约 **96 个模块**（模块 ID 去重后计数），ID 范围 `03 ~ 8192`。
- 模块组成大致为：React / ReactDOM / scheduler 运行时、**Three.js 引擎源码**（占比最大，含 WebGLProgram、材质、几何体、OrbitControls 等，位于约 16,000–24,500 行）、以及应用自身业务代码。

### 2.2 应用自身业务代码的组织（按功能区）

通过保留的字符串、类名与行号，可还原出业务代码的主要分区：

| 行号区间（约） | 内容 |
|---|---|
| 1 – 9,300 | 部分样式注入与早期模块 |
| 9,330 – 9,485 | **场景数据规整函数** `f(e.scene, ...)` 与辅助函数（向量/四元数解包 `u`/`d`、碰撞体构造） |
| 9,486 – 9,600+ | **全局状态 reducer** `g(state, action)` 与初始状态 `m`（history/operation/document） |
| ~24,700 | **Three.js 渲染循环**（`requestAnimationFrame` 驱动） |
| 25,200 – 26,000 | **3D 视图覆盖层 UI**：视图显示工具栏、物流塔内部设置开关、供电预览 |
| 25,360 – 25,430 | **导入蓝图**对话框（粘贴字符串 / 打开文件、放置纬度） |
| 25,438 – 25,600 | **顶部工具栏**：打开、粘贴、撤销、重做、侧栏、导出、显示过滤、适配视图、帮助 |
| 25,640 – 26,200 | **物流塔设置面板**（槽位、仓储/供应/需求、锁定库存、本地/星际、运输机船、充电功率）与**物流塔替换**面板 |
| 26,200 – 27,100 | 物品选择器 / 信号选择器（分拣器过滤器）等复刻游戏 UI 的弹窗 |
| 27,080 | 蓝图代码预览调用 |
| 27,670 – 27,700 | **React 根组件挂载** `createRoot(root).render(<StrictMode><App/>)` |
| 27,755 – 27,822 | **导出 / 复制 / 取消 / 选择建筑** 的回调与统一任务调度 |
| 27,923 | **替换车站** IPC 调用 |

---

## 3. 整体架构（进程与数据流）

应用采用 Electron 经典三进程 + 外置 Worker 的结构：

```
┌───────────────────────────────────────────────────────────┐
│  渲染进程 (renderer/main_window)  —— 本文件 index.js      │
│  React 19 UI + Three.js 3D 视图 + useReducer 状态         │
│  window.blueprintStudio.*  ← contextBridge 注入           │
└───────────────┬───────────────────────────┬───────────────┘
                │ IPC invoke                │ 自定义协议 fetch
                ▼                           ▼
┌───────────────────────────┐   ┌──────────────────────────┐
│  主进程 (main/index.js)   │   │ 资源协议 dspbptk-assets:// │
│  - IPC handler (6 通道)   │   │ 游戏 3D 模型/贴图/材质    │
│  - 自定义协议注册         │   └──────────────────────────┘
│  - 调度 Blueprint Worker  │
└───────────┬───────────────┘
            │ child_process spawn + stdin/stdout JSON-RPC
            ▼
┌───────────────────────────────────────────────────────────┐
│  Blueprint Worker（Python 子进程）                         │
│  dspbptk-studio-worker.exe（开发态 worker_editor.py）      │
│  蓝图字符串 解析 / 编码 / 校验 / 车站替换                   │
└───────────────────────────────────────────────────────────┘
```

### 3.1 渲染 ↔ 主进程的 IPC 契约（preload）

[preload.js](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/preload.js) 通过 `contextBridge.exposeInMainWorld` 冻结暴露 `window.blueprintStudio`，共 6 个方法（全部走 `ipcRenderer.invoke`）：

| 暴露方法 | IPC 通道 | 用途 |
|---|---|---|
| `importBlueprint(arg)` | `studio:import-blueprint` | 导入/解析蓝图（粘贴字符串或打开文件） |
| `replaceStation(arg)` | `studio:replace-station` | 替换物流塔（行星内↔星际，保留指定槽位） |
| `exportBlueprint(arg)` | `studio:export-blueprint` | 导出蓝图到文件 |
| `previewBlueprintCode(arg)` | `studio:preview-blueprint-code` | 预览生成的蓝图代码字符串 |
| `copyBlueprint(arg)` | `studio:copy-blueprint` | 复制蓝图代码到剪贴板 |
| `cancelCurrent()` | `studio:cancel-current` | 取消当前进行中的蓝图任务 |

安全配置（主进程）：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、`webSecurity: true`，渲染层无法直接访问 Node。

### 3.2 主进程 → Python Worker（JSON-RPC over stdio）

主进程并不自己解析蓝图，而是 **spawn 一个独立子进程**（生产态为 `dspbptk-studio-worker.exe`，开发态为 `worker_editor.py`），通过 `node:child_process` + `node:readline` 实现 **JSON-RPC**：

- 请求：主进程向子进程 stdin 写入 `{id, method, params}`（`id` 由 `node:crypto.randomUUID` 生成）。
- 响应：从子进程 stdout 逐行读取 `{id, result}` 或 `{id, error:{code,message,data}}`，stderr 转发为事件。
- 生命周期：`worker.launch` / `worker.restart` / `worker.dispose`；任务互斥（"A blueprint task is already running"）；可取消（"Blueprint task cancelled"）；应用退出时回收（"Blueprint Studio is closing"）。

已确认的 worker 方法：**`encodeDocument`**（导出编码，入参 `{blueprintText, stationEdits, metadataEdits}`）。导入、替换、预览、校验等同样走该 RPC 通道（方法名在压缩产物中以变量传递，未直接字面量化）。

> 这种"重计算下沉到 Python 子进程"的设计，避免蓝图编解码阻塞 Electron 主进程与 UI，且可复用 dspbptk 项目既有的 Python 蓝图解析库。

### 3.3 自定义资源协议 `dspbptk-assets://`

主进程注册了特权自定义协议 `dspbptk-assets`（`standard + secure + supportFetchAPI + corsEnabled`），渲染端通过 `fetch("dspbptk-assets://...")` 加载：

- 游戏 3D 模型（`manifest.json`、LOD、材质组、姿态 `powered/charge/discharge`）
- 游戏贴图、星球环境（反射贴图 mip 链、调色表、星空）
- 物品/配方图标图集（2000×2000 配方图集）
- 字体（DSP 系列字体 `font/ttf`）

加载时做严格校验：模型版本必须为 14、材质字段必须齐全、反射贴图尺寸必须满足 `width === height²` 等，否则抛出"内置模型资源缺失/版本不兼容"等中文错误。

---

## 4. 核心数据模型

通过主进程的 schema 校验字符串与渲染端的场景规整函数 [index.js#L9468-L9484](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L9468-L9484)，可还原出两层模型：**Document（文档）** 与 **Scene（场景）**。

### 4.1 Document（文档 / 编辑会话）

```
document: {
  blueprintText,      // 原始蓝图字符串（导入时的源）
  scene,              // 解析后的场景对象（见下）
  designLat,          // 放置纬度上下文（可选，单位：纬度格）
  metadata,           // 蓝图元数据（作者/描述/图标/布局/自定义字段）
  metadataEdits,      // 元数据编辑增量（未导出的修改）
  stationEdits,       // 物流站编辑增量
  reformSummary       // 改造摘要（替换车站等操作的结果说明）
}
```

### 4.2 Scene（场景 / 蓝图几何与建筑）

```
scene: {
  schemaVersion,
  source,
  coordinateSystem,
  areas: [...],              // 区域列表
  buildings: [Building],     // 建筑列表（核心）
  connections: [             // 建筑间连接（分拣器/带子等）
    { from, to }
  ],
  stationSpacingBlockers,    // 车站间距阻挡检查结果
  rangeProfiles,             // 供电/物流距离配置
  rangeInstances,            // 距离覆盖实例
  diagnostics: [Diagnostic], // 诊断/校验结果
  geometry: {                // 建造碰撞几何
    constructionBodies: [
      { shape:"obb", centerMetres, axes, halfSizeMetres },
      { shape:"sphere", centerMetres, radiusMetres }
    ],
    obbData, boundaryIndices, boundaryPositions, ...
  },
  summary: { buildingCount, connectionCount, areaCount }
}
```

### 4.3 Building（单个建筑）字段 [index.js#L9420-L9446](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L9420-L9446)

| 字段 | 含义 |
|---|---|
| `index` | 建筑在蓝图中的序号 |
| `itemId` | 物品/建筑 ID（如 2103 行星内物流站、2104 星际物流站、5001 运输机、5002 运输船、1131、1210 等） |
| `itemName` | 物品名称 |
| `modelIndex` | 模型索引 |
| `areaIndex` | 所属区域 |
| `kind` | 建筑类别 |
| `position` / `worldPositionMetres` | 局部坐标 / 世界坐标（米） |
| `rotation` / `worldRotation` | 旋转（四元数 x,y,z,w） |
| `secondaryPosition` / `secondaryWorldPositionMetres` / `secondaryWorldRotation` | 第二端点（分拣器、带子等双端建筑） |
| `recipeId` / `productId` | 配方 / 产物（制造机） |
| `filterId` | 分拣器过滤器 |
| `exchangerMode` | 换热器模式 |
| `stackInput` | 堆叠输入 |
| `powerCovered` | 是否在供电覆盖内 |
| `sorterEndpointTypes` | 分拣器端点类型 |
| `connections` | 该建筑的输入/输出连接 |
| `station` | 若是物流站，携带物流站配置子对象 |
| `constructionBodies` | 建造碰撞体（用于碰撞/间距诊断） |
| `bandLongitudeGrid` / `longitudeGridsPerCircle` | 纬度带与经度网格（星球定位） |

### 4.4 Station（物流站配置）

从 [index.js#L25644-L26012](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L25644-L26012) 与主进程 schema 字符串还原：

- `slots[]`：物流站槽位数组，每个含 `itemId`、`localMode`（本地供需）、`remoteMode`（星际供需）、`keepMode`（库存锁定）、`max`（容量上限）
- 供需模式常量：`["仓储","供应","需求"]`
- 锁定库存：`["不锁定库存","沙盒：锁定满仓","沙盒：锁定半仓","沙盒：锁定空仓"]`
- `droneAutoReplenish`（自动补充运输机）、`droneLoad`、`droneRangeDegrees`
- `chargePowerMW`（最大充电功率）
- 替换校验：`keepSlotIndices` 必须是 0..4 中四个不同槽位

### 4.5 Metadata（蓝图元数据）

主进程 schema 校验揭示：`author`、`description`、`creationTime`、`gameVersion`、`icons`（必须 5 个 ID）、`layout`（整数）、`customFields`/`externalFields`（自定义字段，支持增删 `bp-add-property`/`bp-remove-property`）。

---

## 5. 核心功能清单（带代码证据）

### 5.1 蓝图导入

- 入口：顶部工具栏「打开」(Ctrl+O) / 「粘贴蓝图」，或欢迎对话框
- 支持两种来源：**粘贴游戏内复制的蓝图字符串**，或**选择 .txt 蓝图文件**
- 可选「放置纬度上下文」（`designLat`），用于多区域蓝图的主区域定位
- 确认后调用 `window.blueprintStudio.importBlueprint(...)` → IPC → worker 解析
- 导入会**替换当前文档并清空撤销记录**，UI 明确提示先导出保留 [index.js#L25388](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L25388)

### 5.2 3D 星球预览（Three.js）

- 基于 **WebGL2**（Three.js r185 已不支持 WebGL1），渲染循环由 `requestAnimationFrame` 驱动 [index.js#L16283](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L16283)
- 使用 **OrbitControls** 实现旋转/平移/缩放（含 zoom-to-cursor）[index.js#L22400-L22440](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L22400-L22440)
- 渲染内容：星球曲面（含大气材质、反射贴图、调色表 `_PlanetRadius`）、星空背景、建造网格、建筑模型（从游戏资源加载，含 LOD、姿态切换、阴影）、传送带端头、物流距离/供电覆盖可视化
- 建筑上方绘制 **2D 标签层**（canvas）：物品名、配方图标、供电状态、物流站仓储条、运输机/船计数等 [index.js#L25150-L25161](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L25150-L25161)
- 容错：WebGL 上下文丢失/创建失败时显示中文提示，引导检查显卡驱动后重试 [index.js#L24484-L24485](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L24484-L24485)、[#L24825](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L24825)

### 5.3 视图显示控制（3D 覆盖层工具栏）

[index.js#L25228-L25310](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L25228-L25310)：

| 开关 | 功能 |
|---|---|
| 塔内 | 显示物流塔物品、锁定库存预览、本地/星际供需模式 |
| 供电 | 按覆盖范围显示通电状态（预览断电/恢复） |
| 范围 | 显示/隐藏供电节点（显示 N 个供电节点） |
| 配方 | 显示/隐藏建筑配方图标 |
| 网格 | 显示/隐藏建造网格 |
| 仅物流/全部建筑 | 显示过滤（`displayFilter`：`all` / `belts-sorters`） |

另有「适应当前视图 (F)」、「视图操作帮助 (?)」、建筑计数显示（"N 个建筑"，已隐藏建筑数）。

### 5.4 蓝图检查器（Inspector）编辑

CSS 类名 `bp-*` 揭示检查器为多 Tab 面板 [index.js#L25438 起](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L25438)：

- **身份区**（`bp-identity`）：名称、描述等 24 个原生字段的编辑（注释 "native 24-unit fields"）
- **元数据 Tab**：`bp-author`（作者）、`bp-description`（描述）、`bp-creation`（创建时间）、`bp-code`（蓝图代码）、`bp-layout`（布局）、`bp-foundations`（地基）、`bp-inventory`（库存）、`bp-thumbnail`（缩略图）
- **自定义属性**（`bp-property` / `bp-property-name`）：可新增/删除自定义字段（`bp-add-property` / `bp-remove-property`）
- 检查器通过 `k.current?.flush()` 把编辑增量收集为 `metadataEdits`，在导出/复制时提交 [index.js#L27769-L27774](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27769-L27774)

### 5.5 物流站设置与替换（核心特色功能）

**物流站设置面板**（选中物流站建筑时弹出，复刻游戏内 `UIStationWindow` 678/814px 高）：
- 逐槽位配置：物品选择（物品目录 `catalog`）、清空重置、本地模式、星际模式、容量上限滑块、库存锁定
- 运输机/运输船自动补充、最大充电功率（MW）、能量预览
- 沙盒库存锁定模式（满/半/空仓）

**物流塔替换**（`replace-station`）[index.js#L26102-L26166](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L26102-L26166)：
- 在行星内物流站(2103)与星际物流站(2104)之间互换
- **保留四格**机制：勾选 4 个槽位保留物品配置，其余槽位与星际供需被清除；皮带连接保留；专用翘曲器出口清空
- 未选满 4 格时按钮禁用，提示"请选择四个槽位后替换"
- 还有"使用科技上限"开关（`pilerCount` 堆叠器数量：0 表示按科技上限，否则 4）
- 调用 `window.blueprintStudio.replaceStation({...})`，worker 执行后通过 `reformSummary` 返回改造摘要

### 5.6 蓝图代码预览 / 导出 / 复制

- **预览**：`previewBlueprintCode` → 生成蓝图代码字符串展示（不写文件）[index.js#L27080](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27080)
- **导出**：`exportBlueprint({blueprintText, stationEdits, metadataEdits, suggestedName})` → 主进程弹保存对话框写文件 → 成功提示"已导出当前蓝图到 {path}" [index.js#L27766-L27783](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27766-L27783)
- **复制**：`copyBlueprint({blueprintText, stationEdits, metadataEdits})` → 写入剪贴板 → "已复制当前蓝图代码" [index.js#L27784-L27800](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27784-L27800)
- 三者提交的编辑载荷结构一致，均为 `{blueprintText, stationEdits, metadataEdits}`

### 5.7 撤销 / 重做（历史栈）

状态 reducer 维护 `history.undo` / `history.redo` 双栈 [index.js#L9486-L9494](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L9486-L9494)：

- `commit-document`：提交编辑时把旧 document 压入 undo，清空 redo [index.js#L9514-L9525](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L9514-L9525)
- `edit-metadata`：元数据编辑同样入栈（与原始 metadata 对比，无变化则不入栈）[index.js#L9526-L9539](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L9526-L9539)
- `replace-document`：导入新蓝图时清空全部历史
- 快捷键 Ctrl+Z 撤销、Ctrl+Y / Ctrl+Shift+Z 重做 [index.js#L25484-L25495](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L25484-L25495)

### 5.8 任务调度与取消

统一调度器 `pe(kind, fn, onSuccess)` 包装所有耗时 IPC（`open`/`export`/`copy`/`station-replace`）：
- 派发 `operation` 状态 `idle → running`（含 `kind`），防止并发任务
- 出错派发 `operation-failed`，提示"蓝图任务失败"
- 运行中可调用 `cancelCurrent()` 取消（派发 `cancel` → worker 中断），失败提示"无法取消任务"，成功提示"任务已取消" [index.js#L27801-L27815](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27801-L27815)

### 5.9 诊断与校验

- `scene.diagnostics` 携带诊断数组，已知诊断码如 **`construction-geometry-unavailable`**（建造几何不可用，命中时 3D 会降级显示）[index.js#L9341](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L9341)
- Three.js shader 编译诊断：`runnable` / `programLog` / 顶点/片元着色器日志 [index.js#L19057-L19068](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L19057-L19068)（这是 Three.js 自带）
- 主进程对 worker 返回的 schema 做严格校验（`document.scene.*` 各字段类型与必填），并校验资源完整性（模型版本 14、材质字段、反射贴图尺寸等），错误均为中文可读信息

### 5.10 建筑选择与拾取

- 3D 点击建筑后派发 `select` action，更新 `selectedBuildingIndex`，联动检查器面板 [index.js#L27816-L27822](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27816-L27822)
- 支持按 `index:itemId` 标识建筑（列表与 3D 双向定位）

---

## 6. UI / 交互细节

### 6.1 布局
- 单页应用，根组件 `App` 用一个 `useReducer` + 十余个 `useState`/`useRef` 管理全部 UI 状态 [index.js#L27670-L27699](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27670-L27699)
- 顶部工具栏（打开/粘贴/撤销/重做/侧栏/导出/过滤/适配/帮助）+ 中央 3D 视图 + 右侧检查器侧栏 + 各种模态弹窗
- 整体深色主题（背景 `#101212`，DSP 系列字体），复刻游戏视觉风格

### 6.2 复刻游戏内 UI
通过像素级 CSS 复刻戴森球计划的游戏界面：
- `UIStationWindow` / `.station-window`：物流站窗口（2104 星际站高 814px，行星内 678px）
- `UIItemPicker` / `.item-picker`（692×522）：物品选择器
- `UISignalTagPicker`（412×388）/ `UISignalPicker`（692×614）：信号/过滤器选择器
- 使用 `data:image/png;base64` 内联的游戏切图与字体图标

### 6.3 键盘快捷键
| 按键 | 功能 |
|---|---|
| Ctrl+O | 打开蓝图文件 |
| Ctrl+E | （编辑相关，绑定存在） |
| Ctrl+Z | 撤销 |
| Ctrl+Y / Ctrl+Shift+Z | 重做 |
| F | 适应当前视图 |
| ? | 视图操作帮助 |
| Delete / Backspace | 删除相关 |
| Escape | 关闭弹窗/取消 |
| F1–F9 | 功能键绑定（保留） |

> 快捷键在输入框聚焦或模态弹窗打开时会被抑制，避免误触 [index.js#L27824-L27829](file:///d:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L27824-L27829)

---

## 7. 安全与工程化

- **进程隔离**：`contextIsolation + sandbox + nodeIntegration:false`，渲染层仅能通过 `window.blueprintStudio` 6 个白名单方法与主进程通信
- **CSP**：主进程设置 `Content-Security-Policy` 响应头
- **资源协议**：`dspbptk-assets://` 设为 secure + CORS，仅用于加载本地游戏资源
- **安装分发**：集成 `electron-squirrel-startup`，处理 `--squirrel-install/updated/uninstall/obsolete`（创建/移除快捷方式）
- **可测试性**：项目脚本含 `vitest` 单元测试、`smoke:packaged` 冒烟测试、`test:gpu` GPU 渲染测试、`typecheck`（tsc --noEmit）

---

## 8. 总结

`index.js` 是 **DSP Blueprint Studio** 桌面应用的渲染进程主 bundle，承担了除"蓝图字符串编解码"之外的全部前端职责：

1. **3D 可视化**：用 Three.js 在星球曲面上还原蓝图建筑、带子、物流网络与供电覆盖，配合从游戏资源加载的原版模型/贴图/材质。
2. **蓝图编辑**：支持导入（字符串/文件）、元数据与自定义字段编辑、物流站逐槽位配置、行星内↔星际物流塔互换（保留四格）。
3. **完整编辑闭环**：撤销/重做历史栈、任务调度与取消、蓝图代码预览、导出到文件、复制到剪贴板。
4. **诊断校验**：场景诊断（如建造几何缺失）、WebGL/shader 容错、资源完整性校验。
5. **架构解耦**：重计算下沉到独立 Python Worker（JSON-RPC over stdio），UI 与编解码完全解耦，主进程仅做 IPC 转发与资源协议托管。

> 注：由于分析对象是 webpack 压缩产物，局部变量名已丢失，以上结论全部基于保留的**属性名、字符串常量、CSS 类名、注释与行号**还原；功能边界与数据流均可在对应行号处复核。若需精确到函数级的逻辑，建议获取未打包的 TypeScript 源码（仓库 `dspbptk-fyyy`）。
