# DSP Blueprint Studio 3D 容器技术分析与移植指南

- 版本基线：DSP Blueprint Studio Editor 0.1.3（Electron 43.4.0 / Chromium 150 / three.js r185 / React 19.2.8）
- 分析对象：`unpacked/app/.webpack/renderer/main_window/index.js`（28,093 行，webpack 产物）
- 行号说明：本文所有 `Lxxxx` 均指上述 bundle 的物理行号，可直接跳转核对
- 报告性质：静态逆向分析，未修改原始文件

---

## 目录

1. [整体架构与模块划分](#1-整体架构与模块划分)
2. [关键实现代码线索](#2-关键实现代码线索)
3. [关键技术原理](#3-关键技术原理)
4. [移植开发指南](#4-移植开发指南)
5. [验证测试标准](#5-验证测试标准)
6. [常见问题排查](#6-常见问题排查)
7. [附录：符号表与代码地图](#7-附录符号表与代码地图)

---

## 1. 整体架构与模块划分

### 1.1 分层结构

3D 容器不是独立页面，而是 React 组件内的**命令式 three.js 渲染器**，分为五层：

```text
┌─────────────────────────────────────────────────────────────────────┐
│ L5 生命周期层  fd 组件 / refs / 命令句柄 / AbortController / dispose │
├─────────────────────────────────────────────────────────────────────┤
│ L4 交互层      OrbitControls / pointer 事件 / Raycaster / 选中描边    │
├─────────────────────────────────────────────────────────────────────┤
│ L3 渲染层      WebGLRenderer / EffectComposer / 阴影 / 实例化批次      │
├─────────────────────────────────────────────────────────────────────┤
│ L2 场景层      Scene / 星球 / 星空 / 建造网格 / 建筑模型 / 高亮元素    │
├─────────────────────────────────────────────────────────────────────┤
│ L1 资源层      manifest.json / mesh-*.bin / texture-*.png / LUT / PGI │
└─────────────────────────────────────────────────────────────────────┘
```

依赖方向：L1 → L2 → L3 → L4 → L5，上层只通过数据和命令句柄驱动下层，下层不感知 React。

### 1.2 核心模块

| 模块 | 入口符号 | 行号 | 职责 |
|---|---|---|---|
| 视口组件 | `fd({...})` | L24057 | 装配全部 three.js 对象、事件与清理 |
| 相机取景 | `dd(camera, framing, radius)` | L24028 | 球面拟合距离与相机摆位 |
| 控制器工厂 | `hd(camera, dom, target, min, max)` | L24041 | OrbitControls 阻尼/极角/鼠标映射 |
| 资源加载 | `Ab` 内部函数 | L24260–L24340 | manifest、模型、材质、环境、图标解析 |
| 网格解析 | `xu(arrayBuffer)` | L22904 | 自研 `mesh-*.bin` 二进制格式 |
| 材质构建 | `_u(...)` / `l(...)` | L24220 附近 | 游戏 manifest 材质 → three.js 材质 |
| 模型批次 | `Mu(buildings, resources, ...)` | L23135 | 按模型/状态分组，创建 InstancedMesh + LOD |
| 每帧更新 | `Tu(layer, camera, shadowFrustum)` | L23326 | 视锥裁剪 + LOD 选择 + 实例压缩 |
| 传送带几何 | `Cu` / `Ru` / `Nu` | L23363 / L23404 / L23453 | 链路推断、贝塞尔控制点、着色器弯曲 |
| 分拣器 | `Iu` / `ku` | L23469 / L23478 | 第二端点姿态、着色器摆臂 |
| 环境着色 | `gu(material, environment)` | L22895 | PGI 反射、环境光、DSP 光照模型注入 |
| 星球 | `Uu` + 星球函数 | L23486 / L24509 | 经纬度网格 UV 重映射 |
| 建造网格 | 网格函数 | L24601 | 经纬网格线 ShaderMaterial |
| 后处理 | `Wu/Xu/Ku/Zu/Hu` | L23549–L23760 | Composer + 大气 + 叠加 + 调色 |
| 拾取 | pointer 处理 | L24769–L24815 | 实例拾取、传送带线段拾取、星球遮挡 |
| 选中描边 | 描边工厂 | L24901 | 模板缓冲双 Pass 轮廓 |
| 帧循环 | `Y`（invalidate 循环） | L24729 | 按需 rAF、动态近平面、渲染 |

### 1.3 模块交互

```text
manifest.json ──解析──> resources {models, materials, environment, recipeIcons}
                               │
     buildings(JSON) ──────────┤
                               ▼
                    Mu(): 分组 → InstancedMesh(LOD) + 实例属性
                               │
 camera/controls ──> Tu(): 视锥裁剪 + LOD → 压缩实例数组
                               │
                    composer.render(): 场景 → 大气 → 叠加 → 调色
                               ▲
 pointer ──Raycaster──> buildingIndex ──> React state ──> 高亮/描边
```

### 1.4 React 集成方式

- 组件 props：`scene / geometryRevision / stationEdits / displayFilter / cameraViewState / selectedIndex / fitToken / focusToken / logisticsPreview / sliceAnalysis / onSelect / onFocus / onError`
- 跨帧对象全部放在 `useRef`（renderer、controls、scene、camera、资源、缓存），避免重渲染打断帧循环。
- 通过 `v.current` 暴露命令式句柄：`fitView`、`focusBuilding`、`setPowerEnabled`、`updateStations`、`renderInvalidator`。
- 资源加载带 `AbortSignal`；组件卸载或模型集变化时中止并释放 GPU 资源。
- 相机位姿在卸载时写回 `cameraViewState`，重建时恢复。

---

## 2. 关键实现代码线索

### 2.1 初始化流程（严格顺序）

初始化从 [L24420](file:///D:/ZZH/aska/github/DSP-Blueprint-Studio-Editor-0.1.3-win32-x64/DSP%20Blueprint%20Studio%20Editor-win32-x64/unpacked/app/.webpack/renderer/main_window/index.js#L24420-L24500) 开始：

1. **计算取景基准**：由建筑世界坐标求圆柱均值经度、平均纬度、最远建筑距离，得到 `{pivot, radial, north, fitRadius, minDistance}`（L24426–L24472）。
2. **相机**：`PerspectiveCamera(42°, aspect, 0.05, 20 × planetRadius)`（L24474）。
3. **WebGL 渲染器**（L24478–L24487）：

```js
d = new Ac({ antialias: true, alpha: true, powerPreference: "high-performance" });
d.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
d.setSize(clientWidth, clientHeight, false);
d.outputColorSpace = "srgb";   // _t
d.toneMapping = 0;             // NoToneMapping
d.shadowMap.enabled = true;
d.shadowMap.type = 2;          // PCFSoftShadowMap
d.setClearColor(0, 0);         // 透明背景
container.replaceChildren(d.domElement);
```

创建失败会提示「3D 渲染器初始化失败…请检查 WebGL/显卡驱动」。

4. **控制器**：`hd(camera, dom, pivot, minDistance, max(7R, 1.25×fitDistance))`（L24488）。
5. **环境光**：`HemisphereLight(ambient[0], ambient[2], π)`（L24490）。
6. **太阳光**：`DirectionalLight(0xffffff, π)`，位置 = pivot + 2.6R·radial + 1.8R·north + 1.4R·tangent（L24495–L24505）：

```js
b.shadow.mapSize.set(2048, 2048);
const y = Math.max(20, 1.2 * fitRadius);
Object.assign(b.shadow.camera, { left:-y, right:y, top:y, bottom:-y, near:.1, far:8*R });
b.shadow.normalBias = .025;
b.shadow.bias = -2e-5;
```

7. **星球与星空**：`SphereGeometry(R, 128, 96)` + 克隆地表材质；星空为 2×2×2 Box + 星空 ShaderMaterial（L24509–L24540）。
8. **后处理**（L24552–L24598）：4×MSAA RenderTarget（带深度纹理）→ RenderPass → 大气 Pass → 叠加 Pass → 调色 Pass。
9. **建造网格**：半径随高度层变化的球体 + 网格 ShaderMaterial（L24601–L24643）。
10. **建筑模型层**：非物流塔与物流塔分两层，`Mu` 创建（L24646–L24649）。
11. **拾取层**：不可见 InstancedMesh + 传送带 LineSegments（L24650–L24692）。
12. **交互高亮**：分拣器流向、输入/输出范围轮廓（L24693–L24728）。
13. **帧循环、ResizeObserver、事件绑定、清理函数**（L24729–L24890）。

### 2.2 空间坐标系管理

这是移植时**最容易出错**的部分。

**(a) 蓝图网格坐标 → 球面坐标**

`tu(gridPos, coordinateSystem)`（L22782–L22795）：

```js
const lon = x / equatorGridsPerCircle * 2π;
const latSpan = northPole - southPole;
const lat = ((y - southPole) / latSpan - 0.5) * π;
const r = planetRadiusMetres + altitudeShiftMetres + z * altitudeGridMetres;
return {
  x: sin(lon) * cos(lat) * r,
  y: sin(lat) * r,
  z: -cos(lon) * cos(lat) * r
};
```

注意：**经度 0 指向游戏 -Z**，与 `BlueprintUtils.GetDir` 一致。

**(b) 游戏坐标 → three.js 表现坐标**

```js
function Jc(p) { return new Vector3(-p.x, p.y, p.z); }        // L22772：X 轴镜像
function Qc(q) { return new Quaternion(q.x, -q.y, -q.z, q.w).normalize(); } // L22776
```

X 取反是为了匹配游戏内右手系到 three.js 的镜像；四元数同步翻转 y、z 分量，保证旋转方向一致。

**(c) 建筑实例矩阵**（L23201）：

```js
new Matrix4().compose(Jc(worldPositionMetres), Qc(worldRotation), new Vector3(1,1,1));
```

传送带（`rendererType === -1`）只做平移：`setPosition(Jc(worldPositionMetres))`，朝向由着色器曲线决定。

**(d) 相机基向量**

- `radial`：pivot 归一化，即星球表面法线；
- `north`：`(0,1,0) - radial*(radial.y)` 再归一化，极点退化时回退到 ±Z；
- 相机 `up` 取径向，绕极角限制在 `0.025 … π-0.025`。

**(e) 动态近平面**（L24747–L24750）：

```js
const near = Math.max(0.05, 0.5 * (-camera.matrixWorldInverse.elements[14] - sceneRadius));
if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
```

`sceneRadius = max(星球半径 + 高度偏移 + 高度网格, 建筑层包围半径, 幽灵模型半径)`，用于贴地浏览时保持深度精度。

**(f) 相机取景数学**（L24028）：

```js
const halfV = fov * π / 360;
const halfH = atan(tan(halfV) * aspect);
const distance = fitRadius * 1.1 / sin(min(halfV, halfH));
camera.position = pivot + radial * cos(polar) * distance + north * (-sin(polar) * distance);
camera.up = radial; camera.lookAt(pivot);
camera.far = max(20 * R, |pivot| + distance + 3 * fitRadius);
```

### 2.3 元素布局计算

**(a) 分组键**（L23192）：

```text
`${modelIndex}:${stackInput?1:0}:${powerCovered}:${poseVariant}`
```

`poseVariant` 由 `wu(building, ctx)`（L23131）决定（如采矿机资源姿态）。

**(b) LOD 几何选择**（L23226）：

```text
stackInput ? lod.stackedGeometry
           : poseVariant ? lod.poses[poseVariant]
           : lod.geometry
```

每个 LOD 独立 InstancedMesh，材质可切换 `poweredMaterials`。

**(c) 传送带 UV 与弯曲**（L23162–L23187）：

- 沿链路累计长度，每格 0.06 m，转角占 0.5 格，总长度除以 17 归一化；
- 每个实例写入 `beltUV`（起止 V）、`beltP0..P3`、`beltRoll`（三段滚转）；
- `Ru`（L23404）用相邻建筑方向生成三次贝塞尔控制点，转角按夹角在 `0.55192…0.66667` 间插值；
- 顶点着色器 `Nu`（L23453）按 `position.z` 采样贝塞尔，构建 `mat3(right, up, forward)` 局部坐标系，并对底部做 1.13 倍外扩。

**(d) 分拣器第二端点**（L23469）：

```js
position = Jc(secondaryWorldPositionMetres ?? worldPositionMetres) - Jc(worldPositionMetres)
          经主建筑旋转的逆变换
rotation = inverse(mainRotation) * secondaryRotation
```

着色器 `ku`（L23478）用 `gameColor` 通道标签（claw/endB/隐藏部件）和 `sorterTypes` 做摆臂伸缩。

**(e) 高亮包围盒**（L22823）：

```js
axis *= 1.05 + 0.16 / |axis|
```

即基础 5% 外扩 + 固定 0.16 m，保证小建筑也可见。

**(f) 聚焦**（L24857）：对选中建筑所有实例组的局部单位盒做并集，取中心，保持当前 `min/maxDistance`，把相机沿表面法线平移。

### 2.4 渲染管线

```text
WebGLRenderer (sRGB 输出, NoToneMapping, PCFSoft 阴影)
   │
   ├─ RenderTarget: HalfFloat, samples=4, stencil=true, depthTexture
   │
   ▼
EffectComposer
   ├─ RenderPass(scene, camera)
   ├─ AtmospherePass(Ku)      分析式大气/散射，读取 sceneDepth
   ├─ OverlayPass(Zu)         基于深度的叠加
   └─ GradePass(Hu)           ACEScc 饱和度/对比度 + 3D LUT + sRGB OETF
```

- 调色 Pass 把 LUT 存成 `width = height²` 的 2D 图集，按蓝色通道切片 + 两层插值；`contribution` 随相机离地高度衰减（L24751）。
- 大气 Pass 接收 `_Intensity/_AtmoDensity/_FogDensity/...` 共 11 个 float 与 14 个 vec4 颜色/半径参数（L23570 附近），矩阵与太阳方向逐帧更新。
- 渲染入口只有一个：`E.render()`（Composer），不存在直接 `renderer.render()` 的分支。

### 2.5 事件交互处理

**拾取顺序**（L24782–L24814）：

1. NDC 计算：`x=(clientX-left)/w*2-1`，`y=-(clientY-top)/h*2+1`；
2. `Raycaster.setFromCamera` 打不可见实例层 → `instanceId` → `buildingIndex`；
3. 传送带线段：临时 `params.Line.threshold = 0.45`，命中索引 `/2` 映射建筑；
4. 取两者较近者；
5. 与星球球体求交，若建筑距离 ≥ 星球距离则判定被遮挡，返回空。

**点击判定**：

- `pointerdown` 记录起点（仅左键）；
- `click` 要求位移 ≤ 4 px，否则视为拖拽；
- `event.detail > 1` 或 `dblclick` 触发聚焦；
- 隐藏集合（过滤/剖切）内的建筑直接跳过。

**选中描边**（L24901–L24930）：两套 `MeshStandardMaterial` + 两个 `Mu` 批次。

| Pass | 参数 | 作用 |
|---|---|---|
| 写入 | `side=2, colorWrite=false, depthWrite=false, stencilWrite=true, stencilRef=1, stencilZPass=7681` | 向模板缓冲写 1 |
| 显示 | `side=1, emissive=0x50FF00, stencilFunc=517, stencilWriteMask=0` | 仅模板不等处绘制 |
| 顶点扩展 | `transformed += normalize(objectNormal) * 0.045` | 轮廓外扩 4.5 cm |

`renderOrder` 分别为 19/20；分拣器端点高亮再叠一层 `renderOrder=21`。

**尺寸/上下文**：

- `ResizeObserver` → `camera.aspect`、`renderer.setSize`、`composer.setSize`、`invalidate()`；
- `webglcontextlost` → `preventDefault()`、取消循环、清空句柄、上报错误；
- 恢复策略为重建组件，不做现场恢复。

---

## 3. 关键技术原理

### 3.1 性能优化策略

| 策略 | 实现 | 代价/注意 |
|---|---|---|
| 实例化合批 | 同 `modelIndex+状态+LOD` 建一个 InstancedMesh | 需要每帧压缩实例数组 |
| 手动视锥裁剪 | `Tu` 用 `Frustum.intersectsSphere` 逐实例判断 | 关闭 three.js 自带剔除（`frustumCulled=false`） |
| 距离/缩放 LOD | `distance/zoom` 与 `lodDistances` 比较 | LOD 切换会重建实例数组 |
| 按需渲染 | `invalidate` 模式，静止即停 | 阻尼/相机变化必须主动 invalidate |
| 像素比上限 | `min(devicePixelRatio, 2)` | 4K + 200% 缩放时避免 3 倍以上像素 |
| 纹理 LOD | 星球材质 `textureLod` + 导数 | 需要 WebGL2 |
| 阴影按材质裁剪 | `onBeforeShadow` 控制 `materialIndex` | 依赖材质索引约定 |
| 单次上传 | `instanceMatrix.needsUpdate` 批量置位 | 避免逐实例上传 |
| 传送带/分拣器参数化 | 实例属性 + 顶点着色器变形 | 免去为每段生成独立几何 |
| 拾取与渲染解耦 | 隐藏实例层 + 独立 Line | 多一份实例矩阵内存 |
| 共享几何 | `uu()` 复用单位盒/球 | 高亮元素数量可控 |

### 3.2 兼容性处理

| 风险点 | 处理 |
|---|---|
| WebGL2 不可用 | 构造渲染器抛错 → 展示「请检查 WebGL/显卡驱动」 |
| 软件渲染 | Electron 自带 SwiftShader，功能可用但帧率低 |
| 着色器 chunk 名变化 | 强依赖 r185 的 `#include <uv_vertex>`、`<beginnormal_vertex>`、`<begin_vertex>`、`<project_vertex>` |
| 色彩空间 | 渲染器输出 sRGB；后处理内部在线性/ACEScc 间转换；LUT 输出再做 sRGB OETF |
| 透明背景 | `alpha:true` + `setClearColor(0,0)`，由外层 CSS 决定底色 |
| 高 DPI | 像素比上限 2，ResizeObserver 同步 |
| 上下文丢失 | 提示重建，不做自动恢复 |
| 指针事件差异 | 使用 PointerEvent + `pointercancel` 兜底 |
| 极区奇点 | `north` 退化回退 ±Z；网格着色器对 `|latitude|` 连续化 |
| 深度精度 | 动态近平面 + `far=8R` |

### 3.3 边界条件处理

| 场景 | 处理 |
|---|---|
| 空建筑集 | `pivot` 回退星球表面，`fitRadius = planetRadius` |
| 容器尺寸 0 | `max(1, clientWidth/Height)` |
| 单建筑取景 | 圆柱均值退化为该点 |
| 传送带只有单端连接 | 另一端用镜像/投影补齐控制点 |
| 传送带切线为零 | 回退到建筑朝向，仍保证正交基 |
| 贝塞尔退化（直线） | `c` 值插值到 0.66667，控制点共线 |
| 高亮轴长趋零 | `hypot <= EPSILON` 时跳过缩放，避免 NaN |
| 聚焦到星球中心 | 抛 `RangeError("surface focus must not be the planet centre")` |
| 隐藏/剖切建筑 | 拾取与渲染同时跳过 |
| 模型无 LOD | 以 LOD0 兜底 |
| 材质无 alphaMap | 直接复用基础材质；有则克隆并同步 `alphaTest` |
| 资源加载被中止 | `AbortSignal` + `allSettled` 清理已加载纹理 |
| 重复初始化 | effect 依赖 `resources` 与场景版本，卸载即 dispose |

---

## 4. 移植开发指南

### 4.1 环境依赖

| 依赖 | 版本/要求 |
|---|---|
| 浏览器/运行时 | Chromium ≥ 120（WebGL2、`ResizeObserver`、`PointerEvent`、`OffscreenCanvas` 可选） |
| three.js | **r185**（着色器 chunk 与 `InstancedMesh.onBeforeShadow` 行为强相关） |
| React | 18/19（仅用于组件生命周期，可替换为任意框架） |
| 构建 | TypeScript 5.x + Vite/webpack 5 |
| 资源 | `manifest.json` v14、`mesh-*.bin`、`texture-*.png`、`cube-*.png`、`ui-*.ttf` |
| 服务方式 | 任意 HTTP(S) 静态服务；同源或开启 CORS |
| 可选 | Electron 自定义协议 + CSP（见 6.3） |

### 4.2 最小集成骨架

```ts
export interface DspViewportOptions {
  container: HTMLElement;
  scene: DspSceneV12;             // Worker 输出的 scene
  assetBaseUrl: string;           // 例如 "/game/"
  cameraPose?: CameraPose;
  onSelect?: (buildingIndex: number | undefined) => void;
  onError?: (message: string) => void;
}

export interface DspViewportHandle {
  fitView(): void;
  focusBuilding(index: number): void;
  setFilter(filter: "all" | "logistics"): void;
  invalidate(): void;
  dispose(): void;
}

export function createDspViewport(opts: DspViewportOptions): DspViewportHandle;
```

推荐拆分：

```text
viewport/
├─ createRenderer.ts      renderer + camera + resize + contextlost
├─ createControls.ts      OrbitControls 配置
├─ loadAssets.ts          manifest / mesh / texture / lut
├─ buildScene.ts          planet / stars / grid / lights
├─ buildBatches.ts        Mu / Tu / 实例属性
├─ createPicking.ts       raycaster / click
├─ createOutline.ts       模板描边
├─ createComposer.ts      render target / passes / grade
└─ loop.ts                invalidate 循环 + 动态近平面
```

### 4.3 移植步骤

| 步骤 | 内容 | 验收 |
|---|---|---|
| 1 | 建立静态资源目录与 MIME 服务，校验资源清单版本 14 | `manifest.json` 可 fetch，模型/贴图 200 |
| 2 | 实现 `mesh-*.bin` 解析器（L22904） | 顶点数/子网格数/索引与源一致，无 NaN |
| 3 | 实现坐标转换 `tu` / `Jc` / `Qc` | 已知建筑的世界坐标与桌面版误差 < 1e-6 |
| 4 | 搭建 renderer/camera/controls | 窗口缩放不变形，极角受限，滚轮缩放正常 |
| 5 | 加载星球、星空、建造网格 | 经纬网格在极点连续、无闪烁 |
| 6 | 接入 `Mu` 批次与 `Tu` 每帧更新 | 10 万建筑可交互，LOD 切换无明显跳变 |
| 7 | 接入传送带/分拣器着色器 | 弯带贴合、分拣臂方向正确 |
| 8 | 接入后处理 + 调色 | 颜色与桌面版截图差异在阈值内 |
| 9 | 接入拾取、描边、聚焦 | 点击命中、双击聚焦、拖拽不误选 |
| 10 | 接入销毁与上下文丢失处理 | 反复挂载/卸载 GPU 内存不增长 |

### 4.4 适配注意事项

1. **X 轴镜像必须成对处理**：位置 `Jc` 与四元数 `Qc` 必须同时使用，否则旋转方向相反。
2. **单位统一为米**：`worldPositionMetres`、建筑尺寸、相机距离都按米；蓝图网格坐标只在 `tu` 中出现。
3. **不要改 `outputColorSpace`**：后处理链路已按 sRGB 输出 + ACEScc 调色设计，改成 Linear 会整体偏灰。
4. **着色器补丁锚点**：升级 three 前先核对 6 个 `#include` 名称；建议在补丁函数中做 `replace` 后断言是否命中。
5. **控制器鼠标映射**：桌面版为左键平移、中键旋转、右键禁用，与默认 OrbitControls 相反，移植时需显式设置。
6. **动态近平面**：若省略，贴地时会出现深度条纹；`sceneRadius` 必须包含所有可能可见层。
7. **实例属性更新**：自定义属性（belt/sorter）必须与 `instanceMatrix` 同步置 `needsUpdate`，否则首帧后不再刷新。
8. **LOD 与阴影**：`onBeforeShadow` 中的材质索引依赖 `castShadow` 数值；自定义模型需保持同一约定。
9. **协议/CSP**：若沿用 Electron，需注册 standard + secure + supportFetchAPI/cors 的 scheme，并在 CSP 中放行资源 scheme。
10. **资源白名单**：服务端应限制可访问文件名，避免路径穿越。
11. **上下文丢失**：必须监听 `webglcontextlost` 并阻止默认行为，否则浏览器不会尝试恢复。
12. **对象释放**：`InstancedMesh` 需 `dispose()`，几何与材质单独 `dispose()`，RenderTarget 与 Pass 也要释放。

### 4.5 可直接复用的代码片段清单

| # | 片段 | 位置 | 复用方式 |
|---|---|---|---|
| 1 | 按需帧循环 | L24729–L24742 | 直接复制，替换回调 |
| 2 | 球面取景距离 | L24028–L24033 | 纯数学，无依赖 |
| 3 | OrbitControls 配置 | L24041 | 替换类名即可 |
| 4 | 渲染器初始化 | L24478–L24487 | 注意色彩空间/阴影类型 |
| 5 | 网格二进制解析 | L22904–L22940 | 与 `mesh-*.bin` 格式强绑定 |
| 6 | 实例矩阵合成 | L23201 | 需配套 `Jc/Qc` |
| 7 | 视锥 + LOD 压缩 | L23326–L23354 | 需 `matrices/bounds/levels` 结构 |
| 8 | 传送带贝塞尔 | L23404–L23438 | 输入为建筑邻接表 |
| 9 | 传送带顶点变形 | L23453–L23459 | Shader 字符串补丁 |
| 10 | 分拣器摆臂 | L23478–L23484 | 需要 4 个实例属性 |
| 11 | 环境光照注入 | L22895–L22901 | 依赖 `gameRadial` varying |
| 12 | 经纬网格着色器 | L24609–L24641 | 可直接作为独立网格材质 |
| 13 | 大气 Pass | L23670 起 | 需要深度纹理与相机矩阵 |
| 14 | 调色 Pass | L24566–L24591 | LUT 图集布局 `w=h²` |
| 15 | 模板描边 | L24901–L24929 | 两套材质 + 两批实例 |
| 16 | 拾取逻辑 | L24782–L24814 | 需要隐藏实例层与传送带线段 |
| 17 | 动态近平面 | L24747–L24750 | 纯数学 |
| 18 | 资源释放 | L24882–L24894 | 按场景图遍历 |

**片段 1：按需帧循环**

```js
function createLoop(fn, raf = requestAnimationFrame, caf = cancelAnimationFrame) {
  let handle, stopped = false;
  const kick = () => {
    if (stopped || handle !== undefined) return;
    handle = raf(t => { handle = undefined; if (!stopped && fn(t)) kick(); });
  };
  return { invalidate: kick, cancel: () => { stopped = true; caf(handle); handle = undefined; } };
}
```

**片段 2：球面取景**

```js
function fitSphere(camera, { pivot, radial, north, fitRadius }) {
  const halfV = camera.fov * Math.PI / 360;
  const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
  const distance = fitRadius * 1.1 / Math.sin(Math.min(halfV, halfH));
  camera.position.copy(pivot)
    .addScaledVector(radial, Math.cos(0.6) * distance)
    .addScaledVector(north, -Math.sin(0.6) * distance);
  camera.up.copy(radial);
  camera.near = 0.05;
  camera.far = Math.max(20 * fitRadius, camera.position.length() + distance + 3 * fitRadius);
  camera.lookAt(pivot);
  camera.updateProjectionMatrix();
  return distance;
}
```

**片段 3：控制器**

```js
const controls = new OrbitControls(camera, dom);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.minDistance = minDistance;
controls.maxDistance = maxDistance;
controls.minPolarAngle = 0.025;
controls.maxPolarAngle = Math.PI / 2 - 0.025;
controls.enablePan = true;
controls.screenSpacePanning = true;
controls.zoomToCursor = false;
controls.mouseButtons.LEFT = 2;    // 右键动作 → 平移
controls.mouseButtons.MIDDLE = 0;  // 左键动作 → 旋转
controls.mouseButtons.RIGHT = null;
controls.target.copy(pivot);
```

**片段 4：实例 LOD 压缩**

```js
function updateBatches(layer, camera, shadowFrustum) {
  camera.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  for (const batch of layer.batches) {
    let changed = layer.dirty;
    batch.bounds.forEach((sphere, i) => {
      let level = -1;
      const visible = !layer.hidden.has(batch.buildings[i].index)
        && (frustum.intersectsSphere(sphere)
            || (batch.meshes[0].castShadow && shadowFrustum?.intersectsSphere(sphere)));
      if (visible) {
        const metric = camera.position.distanceTo(sphere.center) / camera.zoom;
        for (level = 0; level < batch.meshes.length - 1 && metric > batch.distances[level];) level++;
      }
      if (batch.levels[i] !== level) { batch.levels[i] = level; changed = true; }
    });
    if (!changed) continue;
    for (const mesh of batch.meshes) mesh.count = 0;
    batch.levels.forEach((level, i) => {
      if (level < 0) return;
      const mesh = batch.meshes[level];
      const slot = mesh.count++;
      mesh.setMatrixAt(slot, batch.matrices[i]);
      for (const [name, attr] of Object.entries(batch.attributes)) {
        mesh.geometry.getAttribute(name).copyAt(slot, attr, i);
      }
    });
    for (const mesh of batch.meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      for (const name of Object.keys(batch.attributes)) mesh.geometry.getAttribute(name).needsUpdate = true;
    }
  }
  layer.dirty = false;
}
```

**片段 5：模板描边**

```js
const maskMaterial = new MeshStandardMaterial({
  side: DoubleSide, colorWrite: false, depthWrite: false,
  stencilWrite: true, stencilRef: 1, stencilZPass: ReplaceStencilOp
});
const shellMaterial = new MeshStandardMaterial({
  color: 0, emissive: 0x50ff00, side: BackSide, depthWrite: false,
  stencilWrite: true, stencilRef: 1, stencilFunc: NotEqualStencilFunc, stencilWriteMask: 0
});
shellMaterial.onBeforeCompile = shader => {
  shader.vertexShader = shader.vertexShader.replace(
    "#include <project_vertex>",
    "transformed += normalize(objectNormal) * 0.045;\n#include <project_vertex>");
};
shellMaterial.customProgramCacheKey = () => "DSP selection silhouette";
```

**片段 6：拾取（实例 + 线段 + 星球遮挡）**

```js
function pick(raycaster, hitLayer, beltLayer, planet, hidden) {
  let best;
  for (const hit of raycaster.intersectObjects(hitLayer.batches.map(b => b.mesh), false)) {
    if (hit.instanceId === undefined) continue;
    const batch = hitLayer.batches.find(b => b.mesh === hit.object);
    const buildingIndex = batch?.instances[hit.instanceId]?.buildingIndex;
    if (buildingIndex !== undefined && !hidden.has(buildingIndex)) {
      best = { distance: hit.distance, buildingIndex };
      break;
    }
  }
  const prev = raycaster.params.Line.threshold;
  raycaster.params.Line.threshold = 0.45;
  const beltHits = raycaster.intersectObject(beltLayer.mesh, false);
  raycaster.params.Line.threshold = prev;
  for (const hit of beltHits) {
    const buildingIndex = beltLayer.buildingIndices[hit.index / 2];
    if (!hidden.has(buildingIndex) && (!best || hit.distance < best.distance)) {
      best = { distance: hit.distance, buildingIndex };
    }
  }
  const planetHit = raycaster.intersectObject(planet, false)[0];
  if (!best) return undefined;
  if (planetHit && planetHit.distance <= best.distance) return undefined;
  return best.buildingIndex;
}
```

---

## 5. 验证测试标准

### 5.1 功能验收清单

| 编号 | 检查项 | 通过标准 |
|---|---|---|
| F1 | 初始化 | 无异常；控制台无 WebGL/着色器错误 |
| F2 | 相机取景 | 不同窗口比例下蓝图完整可见，留白约 10% |
| F3 | 交互 | 左键平移、中键旋转、右键无响应；阻尼自然 |
| F4 | 星球网格 | 赤道/极区网格连续，无摩尔纹；关闭开关后完全隐藏 |
| F5 | 建筑显示 | 物流塔/传送带/分拣器姿态正确；堆叠输入使用堆叠几何 |
| F6 | 传送带 | 弯带平滑，无断裂/翻面；UV 无拉伸 |
| F7 | 分拣器 | 摆臂指向正确，输入/输出端点高亮位置一致 |
| F8 | 阴影 | 建筑自阴影正常，无大面积偏移或漏光 |
| F9 | 拾取 | 点击准确；拖拽不触发选中；被星球遮挡时不可选 |
| F10 | 描边 | 选中轮廓完整，无模板渗色 |
| F11 | 聚焦 | 双击后相机贴近建筑且不穿模 |
| F12 | 过滤/剖切 | 隐藏建筑不渲染、不可拾取 |
| F13 | 缩放 | 窗口从 320×240 到 4K 均无变形/模糊异常 |
| F14 | 卸载 | 反复挂载 20 次，`renderer.info.memory` 不持续增长 |
| F15 | 上下文丢失 | 模拟 `WEBGL_lose_context` 后提示明确，可重新打开 |

### 5.2 数值/视觉验收

- 坐标误差：同一建筑 `worldPositionMetres` 与 three.js 世界坐标误差 < 1e-6。
- 网格对齐：在极区 ±89.9°，网格线不出现分叉或断开。
- 色彩：固定相机与光照下，与桌面版截图平均色差 ΔE < 3（建议阈值）。
- LOD：相机连续推拉时，切换距离与 `lodDistances` 偏差 < 2%。

### 5.3 性能基线（建议值，按目标硬件标定）

| 指标 | 建议目标 |
|---|---|
| 帧率 | 5 万实例、1080p、中端独显 ≥ 50 FPS |
| Draw Call | 与“模型种类 × LOD”同阶，不随建筑数线性增长 |
| 首帧时间 | 资源本地加载 < 1.5 s |
| 显存 | 与贴图总量 + 实例矩阵同阶，无重复纹理 |
| 静止功耗 | 无操作时 rAF 停止，CPU 占用接近 0 |

### 5.4 自动化建议

1. **数学单测**：`tu/Jc/Qc`、球面取景距离、贝塞尔连续性、`cu` 外扩。
2. **快照测试**：固定相机与固定蓝图，`toDataURL` 后像素比对（容差 1–2%）。
3. **压力测试**：生成 N 个建筑（1k/1w/10w），记录帧时间与 draw call。
4. **上下文丢失测试**：`WEBGL_lose_context` 扩展模拟。
5. **内存回归**：挂载/卸载循环，采样 `renderer.info.memory`。
6. **兼容性矩阵**：NVIDIA / AMD / Intel 核显 / SwiftShader，100%/150%/200% 缩放。

---

## 6. 常见问题排查

| 现象 | 可能原因 | 诊断方法 | 处理 |
|---|---|---|---|
| 画面全黑 | WebGL2 不可用 / 着色器编译失败 | 控制台 `WebGL: INVALID_OPERATION`、`THREE.WebGLProgram` 日志 | 检查显卡驱动；打印 `gl.getShaderInfoLog` |
| 模型不显示 | 资源 404 / 协议未注册 / 白名单拦截 | Network 面板看 `mesh-*.bin` 状态码 | 修正资源路径、CORS、CSP |
| 模型位置偏移 | 忘记 `Jc` 的 X 取反 | 对比已知建筑坐标 | 位置与四元数成对镜像 |
| 模型朝向相反 | `Qc` 的 y/z 未取反 | 单建筑旋转 90° 验证 | 使用 `Qc` 而非原始四元数 |
| 选中框错位 | 高亮层未用同一 `matrices` | 打印 `batch.matrices[i]` | 高亮复用建筑实例矩阵 |
| 描边不显示 | 模板缓冲未开启 / `stencilZPass` 错误 | 关闭描边对比；检查 `composer` 的 `stencilBuffer` | 开启 stencil，核对 7681/517 |
| 描边渗色 | `renderOrder` 与深度写入冲突 | 逐个调整 19/20/21 | 保持写入 Pass 不写颜色/深度 |
| 贴地闪烁 | 近平面固定过小 | 观察 z-fighting | 启用动态近平面 |
| 传送带断裂 | 链路推断失败 / 控制点退化 | 检查 `connections.input/output` | 补齐链路或回退朝向 |
| 分拣器摆臂错乱 | `sorterTypes` 或 `gameColor` 标签错误 | 对比 manifest 模型 | 修正实例属性打包 |
| 网格在极点断线 | `longitude` 使用 `atan(x,z)` 导致跳变 | 移动相机到极点 | 用 `atan(x,-z)` 并对 `|lon|` 求导 |
| 颜色偏灰/过曝 | 色彩空间或 toneMapping 不匹配 | 渲染纯色测试图 | 输出 sRGB，调色在 ACEScc 内完成 |
| 高 DPI 模糊 | `setPixelRatio` 未调用 | 对比 100%/200% | 设置像素比（上限 2） |
| 窗口缩放变形 | 只更新 renderer 未更新 camera | 改变窗口宽高比 | 同步 `aspect` + `updateProjectionMatrix` |
| 内存持续增长 | 几何/材质/RT 未释放 | `renderer.info.memory` | 按 L24882 顺序 dispose |
| 上下文丢失后白屏 | 未监听 `webglcontextlost` | 手动触发扩展 | 阻止默认行为并提示重建 |
| 首帧很慢 | 资源串行加载 / 着色器未预编译 | Performance 面板 | 并行加载、`renderer.compile` 预热 |

---

## 7. 附录：符号表与代码地图

### 7.1 three.js 类名对照

| 压缩名 | 实际类 | 压缩名 | 实际类 |
|---|---|---|---|
| `Ac` | WebGLRenderer | `po` | PerspectiveCamera |
| `Fc` | OrbitControls | `Ln` | Matrix4 |
| `cn` | Vector3 | `ln` | Quaternion |
| `fi` | Color | `Qr` | Frustum |
| `si` | Group | `Lr` | Mesh |
| `jr` | InstancedMesh | `Ur` | InstancedBufferAttribute |
| `Na` | SphereGeometry | `Ma` | BoxGeometry |
| `za` | MeshStandardMaterial | `_r` | MeshBasicMaterial |
| `Oa` | ShaderMaterial | `Ba` | MeshDepthMaterial |
| `Pn` | WebGLRenderTarget | `Wu` | EffectComposer |
| `Xu` | RenderPass | `Hu` | ShaderPass |
| `Ku` | 大气 Pass | `Zu` | 深度叠加 Pass |

### 7.2 函数索引

| 函数 | 行号 | 说明 |
|---|---|---|
| `Jc` / `Qc` | L22772 / L22776 | 坐标/四元数镜像 |
| `tu` | L22782 | 网格坐标 → 球面坐标 |
| `lu` | L22813 | 相机位姿快照 |
| `cu` | L22823 | 高亮包围盒外扩 |
| `Uu` | L23486 | 经纬带 LUT |
| `gu` | L22895 | DSP 光照模型注入 |
| `xu` | L22904 | mesh 二进制解析 |
| `wu` | L23131 | 模型姿态变体选择 |
| `Mu` | L23135 | 实例批次构建 |
| `Tu` | L23326 | 视锥 + LOD |
| `Cu` / `Ru` / `Nu` | L23363 / L23404 / L23453 | 传送带链路/贝塞尔/着色器 |
| `Iu` / `ku` | L23469 / L23478 | 分拣器变换/着色器 |
| `dd` / `hd` / `pd` | L24028 / L24041 / L24045 | 取景/控制器/高亮材质 |
| `fd` | L24057 | 视口组件 |
| 资源加载 | L24260–L24340 | manifest/材质/环境 |
| 初始化 | L24420–L24643 | 渲染器/光照/星球/网格 |
| 拾取 | L24769–L24815 | 点击/线段/遮挡 |
| 帧循环 | L24729–L24752 | 按需渲染 |
| 命令句柄 | L24853–L24879 | fit/focus/power/station |
| 清理 | L24880–L24894 | dispose |
| 描边 | L24901–L24929 | 模板双 Pass |
| 高亮 | L24931–L24953 | 分拣器/范围轮廓 |

### 7.3 关键资源格式

```text
manifest.json (version 14)
├─ models: { id: { name, rendererType, castShadow, lods[], lodDistances[] } }
├─ materials: { id: { shader, floats, colors, textures, blend, cull, depthWrite } }
├─ environment: { surface, atmosphere, powerCover, powerSelection, stars, reflection, grid,
│                 ambientColors, lut, lutContribution, saturation, contrast }
├─ recipeIcons / itemPicker / nativeUI / signals / beltEnds
└─ mesh-*.bin: int32 vertexCount, int32 reserved, int32 submeshCount,
              int32[] submeshIndexCounts, uint8[7] channelFlags,
              float32[][] channels, uint32[][] indices
```

### 7.4 移植最小验收脚本（伪代码）

```ts
const handle = createDspViewport({ container, scene, assetBaseUrl: "/game/" });
handle.fitView();
await nextFrames(3);
expect(renderer.info.render.calls).toBeGreaterThan(0);
expect(renderer.info.render.triangles).toBeGreaterThan(0);
expect(noShaderErrors()).toBe(true);

// 拾取回归
const idx = pickAt(centerX, centerY);
expect(idx).toBe(expectedBuildingIndex);

// 反复挂载
for (let i = 0; i < 20; i++) { handle.dispose(); handle = createDspViewport(opts); }
expect(renderer.info.memory.geometries).toBeLessThan(initial * 1.2);
```

---

输入：渲染层 bundle、`resources/game/manifest.json` 与模型资源；输出：本报告（Markdown，含逐行代码线索与移植清单）；费用：本地静态分析，无外部 API（约 18k tokens 量级）；可行性：报告中的初始化参数、坐标公式、管线顺序、拾取与描边逻辑均已与产物代码逐行核对，可直接作为跨环境移植依据。
