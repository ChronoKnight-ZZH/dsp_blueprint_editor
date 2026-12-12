# DSP Blueprint Studio Editor 技术分析报告

- 分析对象：`DSP Blueprint Studio Editor 0.1.3`（win32-x64 发行版）
- 分析日期：2026-12-07
- 分析方式：静态解包 + 产物逆向（未修改任何原始文件）
- 报告范围：技术栈与构建体系、发行包结构、资源体系、核心业务逻辑、IPC 通信协议、文档数据契约

---

## 目录

1. [结论摘要](#1-结论摘要)
2. [技术栈与构建打包体系](#2-技术栈与构建打包体系)
3. [发行包结构与解包结果](#3-发行包结构与解包结果)
4. [资源体系：模型为什么不在 app.asar 中](#4-资源体系模型为什么不在-appasar-中)
5. [运行时架构与核心业务逻辑](#5-运行时架构与核心业务逻辑)
6. [IPC 通信协议](#6-ipc-通信协议)
7. [文档数据契约（schema v12）](#7-文档数据契约schema-v12)
8. [错误码与诊断码](#8-错误码与诊断码)
9. [安全设计](#9-安全设计)
10. [可验证性与校验信息](#10-可验证性与校验信息)
11. [限制与可行性](#11-限制与可行性)

---

## 1. 结论摘要

| 维度 | 结论 |
|---|---|
| 项目类型 | Electron 桌面应用（win32-x64 便携发行目录），非源码工程 |
| Electron | 43.4.0 |
| Chromium / Node.js | 150.0.7871.224 / 24.18.1 |
| 主语言 | TypeScript 5.9.3 → JavaScript（webpack 打包，无 sourcemap） |
| 渲染层 | React 19.2.8 + three.js 0.185.1 |
| 计算内核 | Python 3.11 字节码（.pyc），PyInstaller onefile 冻结为独立 exe |
| 构建系统 | Electron Forge 7.11.2 + plugin-webpack |
| 打包形态 | `app.asar`（含 integrity 块）+ `resources/game` 外部资源 + Worker exe |
| 通信 | Electron IPC（6 通道）+ 自定义 JSONL-RPC（stdin/stdout） |
| 数字签名 | 无（Electron 主程序与 Worker 均未签名） |

---

## 2. 技术栈与构建打包体系

### 2.1 运行时版本

| 组件 | 版本 | 证据 |
|---|---|---|
| Electron | 43.4.0 | 根目录 `version` 文件、主程序内嵌 `Electron/43.4.0` |
| Chromium | 150.0.7871.224 | 主程序内嵌 `Chrome/150.0.7871.224` |
| Node.js | 24.18.1 | 主程序内嵌 `v24.18.1` |
| CPython（Worker） | 3.11 | PyInstaller cookie `pyver=311`、`python311.dll` |

### 2.2 依赖声明（来自打包内 `package.json`）

**运行依赖**

| 包 | 版本 | 用途 |
|---|---|---|
| electron-squirrel-startup | 1.0.1 | Squirrel 安装/卸载快捷方式处理 |
| react | 19.2.8 | UI 框架 |
| react-dom | 19.2.8 | DOM 渲染 |
| three | 0.185.1 | WebGL 三维预览 |

**开发/构建依赖**

| 包 | 版本 | 用途 |
|---|---|---|
| @electron-forge/cli | 7.11.2 | 构建编排 |
| @electron-forge/plugin-webpack | 7.11.2 | 主进程/渲染进程打包 |
| @electron-forge/maker-squirrel | 7.11.2 | Windows 安装包 |
| @electron-forge/plugin-fuses | 7.11.2 + @electron/fuses 1.8.0 | Electron 熔断加固 |
| webpack / webpack-cli | 5.105.4 / 7.0.2 | 模块打包 |
| ts-loader | 9.5.4 | TypeScript 编译 |
| typescript | 5.9.3 | 类型检查与编译 |
| css-loader / style-loader | 7.1.2 / 4.0.0 | CSS 注入 |
| vitest | 4.1.10 | 单元测试 |
| ts-node | 10.9.2 | 构建脚本执行 |

> 注：`devDependencies` 中的 `node: 22.23.2` 为 npm 上名为 `node` 的包，不是运行时 Node 版本；实际运行时 Node 为 Electron 43 内嵌的 24.18.1。

### 2.3 构建脚本（`package.json` scripts）

| 脚本 | 内容 |
|---|---|
| `start` | `node scripts/studio.mjs start full` |
| `package` / `make` | `node scripts/studio.mjs package|make editor` |
| `worker:build` | `node scripts/studio.mjs worker editor` |
| `assets:extract` | `uv run --python cpython@3.13 scripts/extract-game-assets.py` |
| `typecheck` | `tsc --noEmit` |
| `test` / `test:gpu` | `vitest run` / 自定义 GPU 渲染测试 |
| `smoke:packaged` | `node scripts/smoke-editor.mjs` |
| `verify:packaged` | `npm run package && npm run smoke:packaged` |

构建链示意：

```text
TypeScript 5.9.3 ──ts-loader──> webpack 5.105.4 ──> .webpack/main
                                                   .webpack/renderer/main_window
                                                        │
Electron Forge 7.11.2 ── plugin-webpack / plugin-fuses ─┤
                                                        ├─> @electron/packager：app.asar + integrity
                                                        └─> maker-squirrel：Setup.exe（本目录未附带）

Python 3.11 源码 ──PyInstaller onefile──> dspbptk-studio-worker.exe
游戏资源 ──extract-game-assets.py──> resources/game（630 文件 / 约 245 MB）
```

---

## 3. 发行包结构与解包结果

### 3.1 根目录

根目录只包含 Electron 运行时文件，无 `package.json`、`forge.config.js`、`tsconfig.json`、`webpack.config.js` 等源码/构建配置：

```text
DSP Blueprint Studio Editor.exe
version                      -> 43.4.0
chrome_100_percent.pak / chrome_200_percent.pak
resources.pak
icudtl.dat
snapshot_blob.bin / v8_context_snapshot.bin
ffmpeg.dll / libEGL.dll / libGLESv2.dll
d3dcompiler_47.dll / dxcompiler.dll / dxil.dll
vk_swiftshader.dll / vk_swiftshader_icd.json / vulkan-1.dll
LICENSE / LICENSES.chromium.html
locales/
resources/
  ├─ app.asar                 (1,072,358 B)
  ├─ dspbptk-studio-worker.exe(8,324,576 B)
  └─ game/                    (630 文件, 约 245 MB)
```

### 3.2 `app.asar` 内容

共 **6 个文件 / 5 个目录**，无 `unpacked` 条目，带 asar integrity 块：

```text
package.json                                    2,057 B
.webpack/main/index.js                         49,120 B
.webpack/renderer/main_window/index.html          346 B
.webpack/renderer/main_window/index.js      1,017,305 B
.webpack/renderer/main_window/index.js.LICENSE.txt 1,303 B
.webpack/renderer/main_window/preload.js          563 B
```

### 3.3 已完成的解包

| 目标 | 方法 | 产物 |
|---|---|---|
| `app.asar` | `npx --yes @electron/asar extract` | `unpacked/app/` |
| `dspbptk-studio-worker.exe` | pyinstxtractor-ng 2026.7.3（依赖 pycryptodome、xdis） | `unpacked/dspbptk-studio-worker.exe_extracted/` |

Worker 解包结果：CArchive 73 个文件、PYZ 134 个模块，入口 `worker_editor.pyc`。

复现命令：

```powershell
# 1) asar
npx --yes @electron/asar extract .\resources\app.asar .\unpacked\app

# 2) PyInstaller onefile
py -3.12 -m pip install --target "$env:TEMP\pyinstlibs" pycryptodome xdis
# 从 PyPI 下载 pyinstxtractor-ng wheel 并解压后运行
$env:PYTHONPATH="$env:TEMP\pyinstlibs"
py -3.12 .\pyinstxtractor_ng.py ..\resources\dspbptk-studio-worker.exe
```

---

## 4. 资源体系：模型为什么不在 app.asar 中

`resources/game` 是 Electron Forge 的 `extraResource`，打包时被放在 asar 之外。因此只解包 `app.asar` 不会得到模型，这是设计使然。

### 4.1 资源清单

| 类别 | 数量 | 说明 |
|---|---|---|
| `texture-*.png` | 400 | 建筑/物品贴图 |
| `mesh-*.bin` | 126 | 自研二进制网格 |
| `cube-*.png` | 66 | 反射探针立方图 |
| `ui-window-border/content*.png` | 5 | 原生 UI 九宫格切片 |
| `ui-*.png` | 2 | 图标/装饰 |
| `ui-*.ttf` | 6 | SAIRAL 等游戏字体 |
| `manifest.json` | 1 | 资源清单 |

`manifest.json`（`version: 14`）主要分区：

| 字段 | 规模 |
|---|---|
| `models` | 69 |
| `materials` | 213 |
| `environment` | 12 个键 |
| `recipeIcons` | 7 个键 |
| `itemPicker` | 173 项 |
| `nativeUI` | 36 个键 |
| `signals` | 702 项 |
| `beltEnds` | 2 个键 |

模型条目示例：

```json
{"name":"Entities/Prefabs/splitter-a","rendererType":0,"castShadow":1,
 "lods":[{"mesh":"mesh-136112.bin","materials":["976","971"]}],
 "lodDistances":[5000.0]}
```

### 4.2 加载链路

```text
renderer fetch("dspbptk-assets://game/manifest.json")
  → main: protocol.handle("dspbptk-assets")
  → host 必须为 "game"，禁止 query/hash
  → 文件名白名单正则
  → 读 resources/game/<file>
  → manifest ≤ 2 MiB，其他资源 ≤ 64 MiB
  → 返回 Access-Control-Allow-Origin: * / Cache-Control: no-store
```

白名单（主进程）：

```regex
^(?:manifest\.json|recipe-icons\.png|ui-[a-z0-9-]+\.png|
   ui-(?:sairasb|sairab|sairar|sairal|fzcdxjw|fzzdxjw|reejih)\.ttf|
   mesh-\d+(?:-(?:powered|charge|discharge))?\.bin|
   texture-\d+\.png|cube-\d+-[0-5]-\d+\.png)$
```

异常处理：host 不符/路径不合法 → 404；文件过大 → 413；读取期间文件变化 → 409。

### 4.3 `mesh-*.bin` 格式（渲染端解析）

```text
int32   vertexCount
int32   （跳过，未使用）
int32   submeshCount
int32[] 每个子网格的索引数量
uint8[7] 通道开关：position, normal, tangent, gameColor, uv, uv1, uv2, uv3
float32[] 逐通道顶点数据（按开关顺序）
for each submesh:
    uint32[] 三角形索引
```

解析时对 position/normal/tangent 的 X 分量取反，以适配 three.js 坐标系；每个子网格通过 `BufferGeometry.addGroup` 绑定对应材质。

---

## 5. 运行时架构与核心业务逻辑

### 5.1 三层结构

| 层 | 文件 | 职责 |
|---|---|---|
| 主进程 | `.webpack/main/index.js`（49 KB，压缩） | 窗口、自定义协议、CSP、IPC 路由、文件对话框、Worker 管理、返回数据强校验 |
| 预加载 | `.webpack/renderer/main_window/preload.js` | `contextBridge` 暴露 6 个 API |
| 渲染层 | `.webpack/renderer/main_window/index.js`（约 1 MB，28k 行） | React + three.js 单页应用 |

### 5.2 渲染层业务组件

| 组件/区域 | 职责 |
|---|---|
| `UIBlueprintInspector` | 缩略图文字、图标布局、5 个图标槽、作者、版本、介绍、最多 20 项自定义属性、包含设施 |
| 3D 视口 | 全部建筑/仅物流过滤、配方图标开关、建造网格开关、适应视图(F)、帮助(?) |
| 建筑坐标面板 | 选中建筑的名称、索引、坐标等 |
| `UIStationWindow` | 物流塔槽位、供需、运输机/船设置 |
| `UIItemPicker` / `UISignalPicker` / `UISignalTagPicker` | 物品/信号图标选择，插入为 `\tag;` 内联图标 token |
| 文本编辑器 | contenteditable，支持内联图标占位、行内错误提示 |

### 5.3 状态模型

```text
document {
  blueprintText, scene, metadata, designLat, reformSummary,
  metadataEdits, stationEdits, stationEdits[buildingIndex] -> 槽位/供需设置
}
operation { state: idle | running }
history   { undo: Document[], redo: [] }
selectedBuildingIndex
notice / error / diagnostics
```

- `metadataEdits`：本地覆盖层，未提交前不重算几何。
- `stationEdits`：按建筑索引的稀疏 Map，仅在替换/导出/复制时下发给 Worker。
- undo/redo：快照式历史栈。

### 5.4 核心业务流程

```text
① 启动
   注册 dspbptk-studio:// 与 dspbptk-assets://
   创建 BrowserWindow(1560×960, min 720×540, 背景 #101114)
   loadURL("dspbptk-studio://app/index.html")，注入 CSP

② 导入
   对话框：默认目录 Documents\Dyson Sphere Program\Blueprint
   文件编码：UTF-8 BOM / UTF-16LE BOM / UTF-16BE / UTF-8
   文件上限 256 MiB（268,435,458 B）
   → main.importBlueprint
   → worker.request("decode", {blueprintText, designLat?})
   → 严格校验 Document → 返回渲染层

③ 三维预览
   manifest → models/materials/textures/mesh 加载
   constructionBodies（OBB 15 float/体、Sphere 4 float/体）→ 碰撞与高亮
   rangeProfiles/rangeInstances → 范围显示
   diagnostics → 提示条；选中建筑 → 坐标面板

④ 编辑
   元数据表单 / 物流塔设置 → 只更新本地 document（带 undo）
   代码预览：400 ms 防抖 → encodeDocument → 前 256 字符 + 字节数

⑤ 物流塔替换
   replaceStation({selectedBuildingIndex, targetItemId: 2103|2104, keepSlotIndices?})
   → Worker 读取槽位、改写建筑、清理星际供需
   → 返回新的 Document

⑥ 导出 / 复制
   导出：encodeDocument → 保存对话框 → 写 UTF-8 .txt
   复制：encodeDocument → 写系统剪贴板

⑦ 取消
   cancelCurrent → 清空活动请求 → 结束并重启 Worker 进程
```

### 5.5 并发与缓存规则

- 同一时刻只允许 **1 个文档级任务**（导入/替换/导出/复制）。
- 预览属于 advisory 任务：新旧预览互相取代，文档任务出现时预览被取代并重启 Worker。
- `encodeDocument` 结果以 `(blueprintText, JSON([stationEdits, metadataEdits]))` 为键缓存。
- 文档任务被取消后，所有后续结果通过 `assertCurrent` 丢弃（`Blueprint task cancelled`）。

### 5.6 蓝图编解码（Worker 内部）

`dspbptk_fyyy.codec` 实现与游戏一致的二进制序列化，外层为容错文本包装：

```text
"BLUEPRINT:" + base64(gzip(binary))
binary = header + areas + buildings + reform rects
支持版本：v0 / v100 / v101
校验：MD5（md5f）
错误族：BlueprintError
  ├─ HeaderError
  ├─ SignatureError
  ├─ CorruptDataError
  ├─ TropicCrossingError
  └─ InvalidLatitudeError
```

Worker 业务包结构：

```text
document_service.py   DocumentService：decode / replaceStation / encodeDocument
protocol.py           JSONL 帧解析与错误封装
scene_geometry.py     几何 DTO 序列化
dspbptk_fyyy/
  ├─ codec.py         蓝图文本/二进制编解码
  ├─ model.py         Area / Building / Blueprint 数据模型
  ├─ editing/         metadata、station 编辑
  ├─ geometry/        areas、world_geometry、paste_geometry、physx、range_geometry 等
  ├─ items.py / game_ids.py / md5f.py / io.py
  └─ geometry/data/*.tsv  槽位与碰撞体目录
```

---

## 6. IPC 通信协议

### 6.1 渲染进程 ⇄ 主进程（Electron IPC）

预加载脚本通过 `contextBridge.exposeInMainWorld("blueprintStudio", Object.freeze(api))` 暴露以下方法：

| 通道 | 方法 | 请求体 | 响应 |
|---|---|---|---|
| `studio:import-blueprint` | `importBlueprint(input)` | `{ blueprintText?: string, designLat?: number }` | `Document \| null` |
| `studio:replace-station` | `replaceStation(input)` | `{ blueprintText, selectedBuildingIndex, targetItemId, stationEdits?, designLat?, keepSlotIndices? }` | `Document` |
| `studio:export-blueprint` | `exportBlueprint(input)` | `{ blueprintText, stationEdits?, metadataEdits?, suggestedName? }` | `{ path: string } \| null` |
| `studio:preview-blueprint-code` | `previewBlueprintCode(input)` | `{ blueprintText, stationEdits?, metadataEdits? }` | `{ snippet: string, byteLength: number }` |
| `studio:copy-blueprint` | `copyBlueprint(input)` | `{ blueprintText, stationEdits?, metadataEdits? }` | `null` |
| `studio:cancel-current` | `cancelCurrent()` | 无 | `null` |

主进程侧校验要点：

| 参数 | 规则 |
|---|---|
| `blueprintText` | 必须为非空字符串，长度 ≤ 134,217,728（128 MiB） |
| `designLat` | 若存在，必须为有限数字 |
| `selectedBuildingIndex` | 整数且 ≥ 0 |
| `targetItemId` | 仅允许 `2103` 或 `2104` |
| `keepSlotIndices` | 仅 `targetItemId === 2103` 时允许；必须是 4 个互异整数，范围 0..4 |
| `stationEdits` | 若存在，必须是对象 |
| `metadataEdits` | 若存在，必须是对象 |
| `suggestedName` | 字符串，去除非法字符，自动补 `.txt` |

返回校验：

- `importBlueprint` / `replaceStation` 的结果必须通过 Document schema v12 全量校验（见第 7 节），多余字段直接报错。
- `exportBlueprint` 返回 `{ path }` 或 `null`（用户取消）。
- 所有异常以 Promise reject 形式回传渲染层。

### 6.2 主进程 ⇄ Python Worker（JSONL-RPC）

**传输**：`child_process.spawn`，`stdin/stdout` 管道，`readline` 逐行读取，UTF-8，一行一个 JSON。

**启动命令**

| 场景 | 命令 |
|---|---|
| 打包态 | `resources/dspbptk-studio-worker.exe`，`cwd = resourcesPath` |
| 开发态 | 项目 `.venv/Scripts/python.exe worker/worker_editor.py`，`cwd = 项目根` |

环境变量追加：`PYTHONPATH`（原值 + 资源目录）、`PYTHONUTF8=1`、`PYTHONUNBUFFERED=1`。

**帧格式**

```jsonc
// 请求
{"id":"<uuid-v4>","method":"decode","params":{"blueprintText":"BLUEPRINT:...","designLat":0}}

// 成功（键必须恰好为 id + result）
{"id":"<uuid-v4>","result":{ /* Document */ }}

// 失败（键必须恰好为 id + error，error 仅允许 code/message/data）
{"id":"<uuid-v4>","error":{"code":"invalid_blueprint","message":"blueprint contains no areas"}}
```

主进程对响应做严格校验：

- 顶层必须是对象且 `id` 为字符串；
- 成功响应键集合必须恰好是 `{id, result}`；
- 错误响应键集合必须恰好是 `{id, error}`，`error` 仅含 `code`/`message`/`data`，且 `code`、`message` 为字符串；
- 解析失败或格式不符 → 判定 Worker 故障，重新拉起并拒绝所有挂起请求。

**方法表**

| method | params | result |
|---|---|---|
| `decode` | `blueprintText`（必填非空）、`designLat`（可选） | `Document` |
| `replaceStation` | `blueprintText`、`selectedBuildingIndex`、`targetItemId`、`stationEdits?`、`designLat?`、`keepSlotIndices?` | `Document` |
| `encodeDocument` | `blueprintText`、`stationEdits`、`metadataEdits` | `{ blueprintText }` |

Worker 侧对 `decode` 的额外参数会报 `unknown decode parameters: ...`；未知方法返回 `method_not_found`（消息 `unknown method <name>`）。

**生命周期**

| 行为 | 实现 |
|---|---|
| 启动 | 首次请求懒启动 |
| 挂起表 | `pending: Map<id, {resolve, reject}>` |
| 取消 | `restart()`：杀掉子进程、拒绝挂起请求、下次请求重新启动 |
| 退出/错误 | `WorkerStoppedError`，并发出 `fault` 事件 |
| stderr | 逐行转发到主进程日志 `[blueprint-worker] ...` |
| 超时 | 无 RPC 级超时 |

### 6.3 自定义协议

| scheme | 用途 | 权限 |
|---|---|---|
| `dspbptk-studio://app/index.html` | 加载 UI（`index.html`、`main_window/index.js`） | standard / secure / supportFetchAPI |
| `dspbptk-assets://game/<file>` | 加载游戏模型与贴图 | standard / secure / supportFetchAPI / corsEnabled |

UI 协议仅允许两个路径：`index.html`、`main_window/index.js`（实际映射为 `index.js`）。

### 6.4 数据流总览

```text
┌──────────────────────────── Renderer (sandbox, contextIsolation) ───────────────────────────┐
│ React UI ── window.blueprintStudio ──┐                                                      │
└──────────────────────────────────────┼──────────────────────────────────────────────────────┘
                                       │ ipcRenderer.invoke → 6 channels（senderFrame 严格校验）
┌──────────────────────────────────────▼──────────────────────────────────────────────────────┐
│ Main Process                                                                                 │
│  ├─ 文件对话框 / 剪贴板                                                                       │
│  ├─ Document schema v12 校验                                                                  │
│  └─ JSONL-RPC 客户端（pending Map / 重启取消）                                                 │
└──────────────────────────────────────┬──────────────────────────────────────────────────────┘
                                       │ spawn + stdin/stdout, one JSON per line
┌──────────────────────────────────────▼──────────────────────────────────────────────────────┐
│ Python 3.11 Worker (PyInstaller)                                                              │
│  protocol.run → DocumentService.dispatch → dspbptk_fyyy.codec / editing / geometry            │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 7. 文档数据契约（schema v12）

主进程对 Worker 返回执行**白名单式**校验：必填字段缺失、出现未声明字段、类型不符、索引越界都会抛出
`Blueprint worker returned invalid schema: ...`。

### 7.1 Document 顶层

| 字段 | 类型 | 约束 |
|---|---|---|
| `blueprintText` | string | 非空 |
| `designLat` | number \| null | 有限数 |
| `metadata` | object | 见 7.2 |
| `reformSummary` | object | `decorated`、`undecorated` 为非负整数 |
| `scene` | object | 见 7.3 |

### 7.2 metadata

| 字段 | 类型 | 约束 |
|---|---|---|
| `shortDesc` | string | 缩略图文字 |
| `author` | string | 作者 |
| `customVersion` | string | 版本 |
| `description` | string | 介绍 |
| `layout` | integer | 图标布局 |
| `icons` | number[5] | 恰好 5 个图标 ID |
| `customFields` | array \| null | 元素 `{name: string, value: string}`，UI 上限 20 项 |
| `externalFields` | string | 扩展属性原文 |
| `timeTicks` | string | 匹配 `^(0|[1-9]\d{0,18})$`，且 ≤ 3155378975999999999 |
| `gameVersion` | string | 游戏版本 |
| `creationTime` | string | 创建时间 |

### 7.3 scene

| 字段 | 说明 |
|---|---|
| `schemaVersion` | 必须等于 `12` |
| `source` | 来源字符串 |
| `coordinateSystem` | 星球坐标系参数 |
| `areas` | 区域阶梯 |
| `buildings` | 建筑列表 |
| `geometry` | 碰撞/范围几何 |
| `diagnostics` | 诊断列表 |
| `stationSpacingBlockers` | 建筑索引数组 |

**coordinateSystem**

| 字段 | 约束 |
|---|---|
| `equatorGridsPerCircle` | 有限数且 > 0 |
| `latitudeGridSouthPole` / `latitudeGridNorthPole` | 有限数，北 > 南 |
| `planetRadiusMetres` | 有限数且 > 0 |
| `altitudeGridMetres` | 有限数且 > 0 |
| `altitudeShiftMetres` | 有限数 |
| `longitudeGridBands` | 1..16 项，每项 `{minAbsLatitude, maxAbsLatitude, longitudeGridsPerCircle}`，`0 ≤ min < max`，每圈网格数 > 0 |

**areas**

| 字段 | 约束 |
|---|---|
| `index` | 整数，且必须等于数组下标 |
| `absoluteStartLat` / `absoluteEndLat` | 有限数 |

**buildings**

必填：

| 字段 | 类型/约束 |
|---|---|
| `index` | 整数，等于数组下标 |
| `itemId` | 整数 |
| `modelIndex` | 非负整数 |
| `stackInput` | boolean |
| `powerCovered` | boolean \| null |
| `itemName` | string |
| `areaIndex` | 整数，引用合法区域 |
| `kind` | `belt` / `sorter` / `power` / `logistics` / `building` |
| `position` | number[3] |
| `rotation` | number[3] |
| `worldPositionMetres` | number[3] |
| `worldRotation` | number[4] |
| `bandLongitudeGrid` | 有限数 |
| `longitudeGridsPerCircle` | 整数 ≥ 1 |
| `connections` | `{output: int, input: int}`，引用合法建筑 |
| `recipeId` | 整数 |
| `filterId` | 整数 |

可选：

| 字段 | 约束 |
|---|---|
| `secondaryPosition` / `secondaryWorldPositionMetres` / `secondaryWorldRotation` / `sorterEndpointTypes` | 必须同时出现或同时缺失；`sorterEndpointTypes` 为 `[0|1, 0|1]` |
| `productId` | 非负整数 |
| `exchangerMode` | -1 / 0 / 1 |
| `station` | 仅 `itemId` 为物流塔（2103/2104）时允许 |

**station**

| 字段 | 约束 |
|---|---|
| `slots` | 数量：`itemId === 2104 ? 5 : 4` |
| `slots[].itemId` / `slots[].max` | 非负整数 |
| `slots[].localMode` / `remoteMode` | 0 / 1 / 2 |
| `slots[].keepMode` | 0..3 |
| `chargePowerMW` / `droneRangeDegrees` / `vesselRangeLY` / `warpDistanceAU` | 有限数 |
| `droneLoad` / `vesselLoad` / `pilerCount` | 非负整数 |
| `includeCollectors` / `warperRequired` / `droneAutoReplenish` / `shipAutoReplenish` | boolean |

**geometry**

```text
constructionBodies {
  buildingCounts: int[2 × buildingCount]   // [OBB 数, Sphere 数] 成对
  obbData:        float[15 × OBB 数]       // 中心3 + 旋转4 + 半尺寸3? 按 15 个一组，后 3 个必须 > 0
  sphereData:     float[4 × Sphere 数]     // 中心3 + 半径
}
rangeProfiles:  [...]
rangeInstances: [{buildingIndex, profileIndex, centerMetres[3], worldRotation[4]}]
```

**diagnostics**

```text
[{code: 非空 string, message: string}]
```

### 7.4 编辑覆盖层

`stationEdits`（随 `replaceStation` / `encodeDocument` 下发）：

```json
{
  "<buildingIndex>": {
    "chargePowerMW": 0, "droneRangeDegrees": 0, "vesselRangeLY": 0, "warpDistanceAU": 0,
    "droneLoad": 0, "vesselLoad": 0, "pilerCount": 0,
    "includeCollectors": false, "warperRequired": false,
    "droneAutoReplenish": false, "shipAutoReplenish": false,
    "slots": [{"itemId":0,"localMode":0,"remoteMode":0,"max":0,"keepMode":0}]
  }
}
```

- 键必须是十进制建筑索引字符串；不存在的索引报 `Station building index does not exist`。
- 若设置与原值相同，渲染层会从 Map 中删除该键。

`metadataEdits`：与 `metadata` 同构的局部覆盖（`shortDesc`、`author`、`customVersion`、`description`、`layout`、`icons`、`customFields` 等）。

---

## 8. 错误码与诊断码

### 8.1 协议/服务错误（`error.code`）

| 码 | 触发场景 |
|---|---|
| `parse_error` | 输入行不是合法 JSON |
| `invalid_request` | 请求不是 JSON 对象、`id` 为空、`method` 为空 |
| `invalid_params` | `params` 不是对象 |
| `method_not_found` | 未知方法 |
| `invalid_blueprint` | 蓝图解析失败、无区域等 |
| `invalid_placement` | 建筑放置/经纬度非法 |
| `edit_rejected` | 文档编辑字段非法 |
| `decode_failed` | 解码失败 |
| `reform-preview-unsupported` | 预览不支持地基改造矩形 |
| `construction-geometry-missing-buildings` | 缺少部分建筑的构造几何 |
| `construction-geometry-unavailable` | 构造几何整体不可用 |
| `internal_error` | 未预期异常 |

### 8.2 诊断码（`scene.diagnostics[].code`）

| 码 | 含义 |
|---|---|
| `decode-warning` | 解码告警 |
| `area-latitude-fallback` | 区域阶梯欠约束，预览回退到最近合法纬度 |
| `area-latitude-context` | 使用给定主区域纬度 |
| `design-lat-defaulted` | 单区域蓝图无设计锚点，预览假定纬度 0 |
| `design-lat-no-machine` | 单区域蓝图无设计锚点说明 |
| `construction-geometry-unavailable` | 构造几何不可用 |

---

## 9. 安全设计

| 措施 | 实现 |
|---|---|
| 进程隔离 | `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false` |
| 预加载白名单 | 仅暴露 6 个 invoke 方法，`Object.freeze` |
| IPC 来源校验 | `senderFrame.url` 与 `dspbptk-studio://app/index.html` 的 protocol/host/pathname 完全一致 |
| 导航防护 | `will-navigate` 拒绝、`setWindowOpenHandler` 返回 deny、禁止 `webview` |
| CSP | `default-src 'self'`；`img-src/font-src` 追加 `dspbptk-assets:`；禁用 object/frame/base-uri |
| 资源白名单 | 协议层与渲染层双重文件名正则 |
| 尺寸限制 | 蓝图文本 128 MiB、文件 256 MiB、manifest 2 MiB、其他资源 64 MiB |
| 开发工具 | 打包后 `devTools: false` |
| 数据校验 | 主进程对 Worker 输出做全量 schema 校验，拒绝未知字段 |

---

## 10. 可验证性与校验信息

### 10.1 SHA-256

| 文件 | SHA-256 |
|---|---|
| `resources/app.asar` | `32F0F497365AC5FA7504C2506FEEFFB641576AEB6C39411213555A01F118434A` |
| `resources/dspbptk-studio-worker.exe` | `E1999146B16E66E4D3F9E55A75325C7CB969A80D69E4480222319E7EC12988ED` |
| `DSP Blueprint Studio Editor.exe` | `06BB5492A3425986C07B1D1689B0A587B104DB794DA5ED82896EE2C04CE9CAD2` |

两个 exe 均未签名（`Get-AuthenticodeSignature` → `NotSigned`）。

### 10.2 关键证据位置

| 内容 | 位置 |
|---|---|
| 主进程 IPC/Worker/校验 | `unpacked/app/.webpack/main/index.js` |
| 渲染层桥接 | `unpacked/app/.webpack/renderer/main_window/preload.js` |
| 渲染层业务代码 | `unpacked/app/.webpack/renderer/main_window/index.js` |
| Worker 协议 | `unpacked/dspbptk-studio-worker.exe_extracted/PYZ.pyz_extracted/protocol.pyc` |
| Worker 服务 | `unpacked/dspbptk-studio-worker.exe_extracted/PYZ.pyz_extracted/document_service.pyc` |
| 蓝图编解码 | `unpacked/dspbptk-studio-worker.exe_extracted/PYZ.pyz_extracted/dspbptk_fyyy/codec.pyc` |
| 资源清单 | `resources/game/manifest.json` |

### 10.3 快速复核命令

```powershell
# 查看 IPC 通道
Select-String -Path .\unpacked\app\.webpack\main\index.js -Pattern "studio:[a-z-]+" -AllMatches

# 查看 Worker 方法
Select-String -Path .\unpacked\app\.webpack\main\index.js -Pattern "request\(" -AllMatches

# 解析 asar 头
node -e "const fs=require('fs');const b=fs.readFileSync('./resources/app.asar');const hs=b.readUInt32LE(12);const h=JSON.parse(b.slice(16,16+hs).toString().replace(/\0+$/,''));console.log(Object.keys(h.files))"

# 统计资源
Get-ChildItem .\resources\game -File | Group-Object Extension | Select-Object Name,Count
```

---

## 11. 限制与可行性

| 项 | 结论 |
|---|---|
| TypeScript 源码还原 | 不可行；无 sourcemap，仅有压缩后的 JS，但可读性足够进行行为分析 |
| Python 源码还原 | 部分可行；3.11 字节码可用 xdis 反汇编读取常量、名称与控制流，完整反编译质量有限 |
| 修改后重打包 | 技术上可行；asar 无加密，仅有 integrity 块，需同步更新完整性信息 |
| 模型/贴图提取 | 直接可用（`resources/game` 已是明文 PNG/BIN/TTF/JSON） |
| 协议复用 | 可行；JSONL-RPC 结构简单，可按第 6 节格式独立实现客户端 |
| 合规提示 | 应用未签名，二次分发前应评估版权与许可（资源来源于游戏资产） |

---

## 附录：方法调用速查

```text
importBlueprint({blueprintText?, designLat?})        -> Document | null
replaceStation({blueprintText, stationEdits?, designLat?,
                selectedBuildingIndex, targetItemId,
                keepSlotIndices?})                   -> Document
exportBlueprint({blueprintText, stationEdits?,
                 metadataEdits?, suggestedName?})    -> {path} | null
previewBlueprintCode({blueprintText, stationEdits?,
                      metadataEdits?})               -> {snippet, byteLength}
copyBlueprint({blueprintText, stationEdits?,
               metadataEdits?})                      -> null
cancelCurrent()                                     -> null
```

---

输入：解包产物（`unpacked/app`、`unpacked/dspbptk-studio-worker.exe_extracted`）与 `resources/game`；输出：本报告（Markdown）；费用：纯本地静态分析，无外部 API 调用（约 12k tokens 量级）；可行性：已完成，结论均可按第 10 节命令复现。
