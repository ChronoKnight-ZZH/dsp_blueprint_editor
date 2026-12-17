import {
    Scene,
    PerspectiveCamera,
    WebGLRenderer,
    Matrix4,
    Vector3,
    Ray,
    Sphere,
    BoxGeometry,
    Mesh,
    MeshStandardMaterial,
    Color,
    Group,
} from "three";
import type { Object3D } from "three";
import { PlanetMapControls } from "@/planet/PlanetMapControls";
import { computeBlueprintFocus } from "@/planet/focus";
import { findPosForAreas, calcBuildingTrans } from "@/planet/planet";
import type { BlueprintData } from "@/blueprint/parser";
import { onBuildingModelsChanged } from "@/models/buildingModel";
import {
    hasPendingModelLoads,
    reapplyLoadedModelMaterials,
    setSettingsProvider,
} from "@/models/glbLoader";
import { disposeKtx2Loader, setKtx2Renderer } from "@/models/ktx2";
import { IconTexture } from "@/icon/iconTexture";
import type { TextureSink } from "@/icon/iconTexture";
import { configureRenderer } from "@/render/rendererConfig";
import { precompileScene, warmupTextures } from "@/render/precompile";
import { createSkyGradient } from "@/planet/skyGradient";
import type { SkyGradient } from "@/planet/skyGradient";
import type {
    TextureSettings,
    ViewerRenderSettings,
} from "@/render/renderSettingsTypes";
import type { BuildingPickPayload, ThemeColors, ThemeName } from "../types";
import { THEME_PALETTE, normalizeThemeName, resolveTheme } from "./theme";
import {
    HOME_CAMERA_RADIUS,
    PLANET_RADIUS,
    PLANET_SEGMENT,
} from "@/planet/planetConstants";
import { createPlanetScene } from "@/planet/planetScene";
import type { PlanetSceneParts } from "@/planet/planetScene";
import { buildBuildings, applyRenderDelta } from "./buildBuildings";
import { createPlanetRenderPass } from "@/planet/planetRenderPass";
import {
    GAME_ATMOSPHERE_HEIGHT_RATIO,
    GAME_ATMOSPHERE_MANIFEST,
} from "@/planet/gameManifest";
import type {
    PlanetRenderPass,
    PlanetPassRenderer,
} from "@/planet/planetRenderPass";
import type { RealisticPlanetOptionsInput } from "@/planet/realisticPlanetOptions";
import {
    getPlanetEffectsConfig,
    type PlanetEffectsConfig,
} from "@/planet/planetEffectsConfig";
import { applyPlanetSurfaceTexture } from "@/planet/planetSurface";
import type { PlanetSurfaceHandle } from "@/planet/planetSurface";
import {
    configureRendererShadow,
    markShadowDirty,
    meanSurfaceDirectionFromMatrices,
    shadowBoundsFromSelectBoxes,
    sunDirectionOf,
} from "@/planet/planetLighting";
import type { ShadowCapableRenderer } from "@/planet/planetLighting";
import { buildBVH } from "./buildBVH";
import { cachedFindPos, cachedTransforms } from "./sceneCache";
import { AllBuildings } from "./AllBuildings";
import { PreviewLayer } from "../preview/PreviewLayer";
import { resolvePreviewAnimation } from "../preview/mode";
import type { RenderDelta } from "@/blueprint/renderDelta";
import type {
    PreviewAlignedSnapshot,
    PreviewBeginOptions,
    PreviewDeltaEvent,
    PreviewStats,
} from "../preview/types";

/** 渲染器最小接口：真实 `WebGLRenderer` 结构上满足，单测可注入 stub */
export interface WebGLRendererLike
    extends TextureSink,
        ShadowCapableRenderer {
    domElement: HTMLCanvasElement;
    capabilities: { getMaxAnisotropy(): number };
    setPixelRatio(value: number): void;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    render(scene: Scene, camera: PerspectiveCamera): void;
    dispose(): void;
    /** 生产期关闭逐 program 自检（见 rendererConfig.ts）；测试 stub 可省略 */
    debug?: { checkShaderErrors: boolean };
    /** WebGL 扩展探测（见 precompile.ts）；测试 stub 可省略 */
    extensions?: { has(name: string): boolean };
    /** 换场前预编译；省略时 `precompile` 选项不生效（退化为同步换场） */
    compileAsync?(
        scene: Object3D,
        camera: PerspectiveCamera,
        targetScene?: Scene
    ): Promise<unknown>;
}

export interface RenderCoreOptions {
    container: HTMLElement;
    /** 构造期读取的设置快照；后续变更走 `setRenderSettings` */
    settings: ViewerRenderSettings;
    /** 交互能力开关。Viewer 默认 select=true / contextRemove=false */
    interactions?: { select?: boolean; contextRemove?: boolean };
    keyboardTarget?: HTMLElement | null;
    autoResize?: boolean;
    pixelRatio?: number;
    /**
     * 星球地表贴图 URL；省略时用内置 `texture-3522.png`，`null` = 纯色地表。
     * 传 CDN / 本地自定义图片即可在不重新构建的情况下换地表。
     */
    planetSurfaceUrl?: string | null;
    /** 可选真实大气与程序化云层；保留字段兼容，实际效果由 `config/persistence.config.js` 统一控制。 */
    realisticPlanet?: RealisticPlanetOptionsInput;
    /** 测试注入：jsdom 无 WebGL */
    createRenderer?: (canvas: HTMLCanvasElement) => WebGLRendererLike;
    /**
     * 换场前预编译（`compileAsync`，就绪后再换）。
     *
     * 默认 **false**：`setBlueprint()` 之后宿主可能立刻截图/交互，同步换场是其隐含契约。
     * 打开后 `bundle` 的替换会推迟到编译就绪（`onRebuild` 仍在换场后触发），
     * 期间旧场景继续渲染；不支持并行编译的渲染器/测试 stub 自动退回同步路径。
     */
    precompile?: boolean;
    /** 测试注入：图标图集（默认 new IconTexture(renderer)） */
    createIconTexture?: (renderer: WebGLRendererLike) => IconTexture;
    /**
     * 完整的贴图设置提供者（含 7 个通道位）。
     *
     * `ViewerRenderSettings` 只有 `texturesEnabled` 总开关；而材质重挂需要完整设置。
     * 宿主（编辑器）注入 `() => renderSettings`；Viewer 缺省时由 Runner 用自身设置合成。
     */
    textureSettings?: () => TextureSettings;
    callbacks?: {
        onBuildingSelect?(pick: BuildingPickPayload | null): void;
        onBuildingRemove?(index: number): void;
        onCameraChange?(): void;
        onRebuild?(info: {
            reason: RebuildReason;
            buildingCount: number;
            unknownModelIndexes: number[];
            durationMs: number;
        }): void;
    };
}

export type RebuildReason = "load" | "settings" | "data" | "models";

/**
 * `beginPreview` 的扩展选项。
 *
 * `clearFormalScene: true` 时先把当前正式场景（bundle + data + 选中）清空，
 * 快照由宿主 / Go 端负责；失败恢复走宿主侧 `loadBlueprint(snapshot)`。
 */
export interface BeginPreviewOptions extends PreviewBeginOptions {
    clearFormalScene?: boolean;
}

/**
 * 带上阶段的内部错误。
 *
 * 重建分「定位」（`findPosForAreas`）与「构建」（`buildBuildings` / `buildBVH`）两段，
 * 两者的失败含义完全不同：前者说明蓝图数据不自洽（用户可修），后者说明渲染内部缺陷。
 * Viewer 据此给出不同的 `ViewerError.phase`。
 */
export class RenderPhaseError extends Error {
    constructor(
        public readonly phase: "position" | "build",
        public readonly original: unknown
    ) {
        super(original instanceof Error ? original.message : String(original));
        this.name = "RenderPhaseError";
    }
}

/** 一次重建产出的场景包（`sceneModel` 的返回类型） */
export interface SceneBundle {
    buildings: AllBuildings;
    bvh: ReturnType<typeof buildBVH>["bvh"];
    transforms: Matrix4[][];
    unknownModelIndexes: number[];
}

const DEFAULT_PIXEL_RATIO_MAX = 2;

/**
 * `focusBuilding` 的默认距离系数：相机到建筑中心的距离 = `PLANET_RADIUS * 0.5`。
 *
 * 旧实现在「target 挪到建筑上」的模型里实际距离被夹到 `1.04R ≈ 208`，画面太远；
 * 这里取 `0.5R ≈ 100.1`，即「拉近一倍」（约为旧值的 50%）。
 */
const FOCUS_DISTANCE_RATIO = 0.5;

/**
 * 共享渲染内核：场景 / 相机 / renderer / controls / rAF 循环 / 重建 / dispose。
 *
 * **不依赖 Vue**（方案 D1），编辑器与 `BlueprintViewer` 共用。
 * 关键约定：
 *   - 重建走 `rebuildScene` 原子替换：构建成功才换场景，失败保留旧场景
 *   - 图标图集跨重建复用，避免每次重建重新分配 1920×1920 纹理并重发图标请求
 *   - 相机回调只在 `controls.update()` 返回 true 的帧合并触发一次
 */
export class RenderCore {
    private readonly container: HTMLElement;
    private readonly scene: Scene;
    /** 相机内部字段；对外经 `get camera()` 暴露（同名会触发 duplicate identifier） */
    private readonly _camera: PerspectiveCamera;
    private readonly renderer: WebGLRendererLike;
    /** 统一屏幕管线：场景 → 线性 RT → 全屏 Pass（为大气提供深度） */
    private readonly renderPass: PlanetRenderPass;
    private readonly controls: PlanetMapControls;
    /** 大气 Pass 的观察中心（球心局部空间）：逐帧跟随 controls.anchor。 */
    private readonly atmosphereFocus = new Vector3(0, 0, 1);
    private readonly planet: PlanetSceneParts;
    /** 地表贴图句柄（异步加载；dispose 时撤下 map 并释放纹理） */
    private readonly planetSurface: PlanetSurfaceHandle;
    /** 天光/星空背景；仅 `editor` 主题显示（与编辑器当前观感一致） */
    private readonly sky: SkyGradient;
    /** 构建期大气 / 云层 / skyGradient 效果开关（lib 端解析结果）。 */
    private readonly planetEffects: PlanetEffectsConfig;
    private readonly iconTexture: IconTexture;
    private resizeObserver: ResizeObserver | null = null;
    private readonly pixelRatio: number;
    /** 显式尺寸覆盖（对齐 v1 的 `setSize`）；非 null 时 ResizeObserver / `resize()` 不再改尺寸 */
    private explicitSize: { w: number; h: number } | null = null;

    private bundle: SceneBundle | null = null;
    /** 数据重建代际：异步换场时丢弃被取代的 bundle（见 `rebuildScene`） */
    private rebuildGeneration = 0;
    /** 是否在换场前预编译（`RenderCoreOptions.precompile`，默认 false） */
    private readonly precompileEnabled: boolean;
    private data: BlueprintData | null = null;
    /** 增量预览层（独立于 `bundle`：`commit` 时整层丢弃，正式场景走全量重建） */
    private preview: PreviewLayer | null = null;

    private rafId: number | null = null;
    private disposed = false;
    private lastTimestamp: number | null = null;
    private _cameraVersion = 0;

    private settings: ViewerRenderSettings;
    private callbacks: NonNullable<RenderCoreOptions["callbacks"]>;
    /** 当前主题色（默认 editor，复刻编辑器当前观感） */
    private theme: ThemeColors = { ...THEME_PALETTE.editor };
    /** 是否显示天光/星空背景（只属于 `editor` 主题） */
    private skyEnabled = true;
    /** 模型到达 → 150ms 合并重建 */
    private modelTimer: number | null = null;
    private offModelsChanged: (() => void) | null = null;

    /** 拾取回调的 DOM 监听（dispose 时解除） */
    private readonly onClick: (e: MouseEvent) => void;
    private readonly onContextMenu: (e: MouseEvent) => void;
    private readonly onMouseDown: (e: MouseEvent) => void;
    private rightDownPos: { x: number; y: number } | null = null;

    private readonly interactions: { select: boolean; contextRemove: boolean };
    /** 完整贴图设置来源；缺省时按 ViewerRenderSettings.texturesEnabled + 全开通道位合成 */
    private textureSettingsProvider: () => TextureSettings;
    /** 是否由本实例创建了图标图集（`createIconTexture` 注入时为 false，dispose 不释放） */
    private readonly ownsIconTexture: boolean;
    /** 是否由本实例注册了全局 settingsProvider（dispose 时需要撤销） */
    private readonly ownsSettingsProvider: boolean;
    /** 选中高亮：共用几何体/材质的 Mesh 池，按选中数量动态扩容（支持多选） */
    private readonly selectGroup = new Group();
    private readonly selectBoxGeometry = new BoxGeometry(1, 1, 1);
    private readonly selectBoxMaterial = new MeshStandardMaterial({
        color: 0x0074e8,
        opacity: 0.5,
        transparent: true,
        depthWrite: false,
    });
    private readonly selectPool: Mesh[] = [];
    /** 当前选中的建筑数组下标（去重，保持调用方顺序） */
    private selectedIndexesState: number[] = [];

    constructor(options: RenderCoreOptions) {
        // lib 端由统一构建开关决定：true 使用 Manifest 大气 + skyGradient
        // 边缘光；false 关闭全部大气层 / 云层 / 天空大气效果。
        const planetEffects = getPlanetEffectsConfig("lib");
        this.planetEffects = planetEffects;
        const realisticPlanet: RealisticPlanetOptionsInput = {
            enabled: planetEffects.realisticPlanet,
            atmosphere: { enabled: planetEffects.realisticPlanet },
            clouds: { enabled: planetEffects.realisticPlanet },
        };
        this.container = options.container;
        this.settings = { ...options.settings };
        this.precompileEnabled = options.precompile === true;
        this.callbacks = options.callbacks ?? {};
        this.interactions = {
            select: options.interactions?.select ?? true,
            contextRemove: options.interactions?.contextRemove ?? false,
        };

        const dpr =
            typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
        this.pixelRatio =
            options.pixelRatio ?? Math.min(dpr, DEFAULT_PIXEL_RATIO_MAX);

        // 完整贴图设置：宿主给了就用宿主的（编辑器注入 reactive 单例），否则由本对象合成
        this.ownsSettingsProvider = options.textureSettings === undefined;
        this.textureSettingsProvider =
            options.textureSettings ??
            (() => ({
                texturesEnabled: this.settings.texturesEnabled,
                textures: {
                    albedo: true,
                    normal: true,
                    spec: true,
                    emissive: true,
                    effect: true,
                    dirt: true,
                    glass: true,
                },
            }));

        // renderer
        const canvas = document.createElement("canvas");
        this.renderer =
            options.createRenderer !== undefined
                ? options.createRenderer(canvas)
                : (new WebGLRenderer({
                      // MSAA 在 planetRenderPass 的 RT 里完成，画布只画全屏四边形
                      antialias: false,
                      canvas,
                  }) as unknown as WebGLRendererLike);
        this.renderer.setPixelRatio(this.pixelRatio);
        // 生产期关闭逐 program 自检（同步屏障），与编辑器保持同一套配置
        configureRenderer(this.renderer);
        // 固定太阳的阴影贴图：两条渲染路径（编辑器 / 库）共用同一套开关。
        configureRendererShadow(this.renderer);
        // 统一屏幕管线：真实 renderer 结构上满足 PlanetPassRenderer。
        // 大气材质参数直接取游戏 manifest（src/data/manifest.json）。
        this.renderPass = createPlanetRenderPass(
            this.renderer as unknown as PlanetPassRenderer,
            {
                planetRadius: PLANET_RADIUS,
                localPosition: this.atmosphereFocus,
                atmosphereManifest: GAME_ATMOSPHERE_MANIFEST,
                realisticPlanet,
            }
        );
        // GLB 贴图已改为 KTX2：把渲染器交给 ktx2 模块，GLTFLoader 解析时
        // 才有按本机 GPU 能力配置好的转码器（见 src/models/ktx2.ts）。
        setKtx2Renderer(this.renderer);

        // 场景 + 星球
        this.scene = new Scene();
        this.planet = createPlanetScene(PLANET_RADIUS, PLANET_SEGMENT);
        this.scene.add(this.planet.root);
        // 大气昼/夜与星球受光面用同一个太阳方向（原版 `_SunDir` = 光源位置 − target）
        this.renderPass.setSunDirection(sunDirectionOf(this.planet.dirLight));
        // 地表贴图：默认内置资源，可通过 `planetSurfaceUrl` 覆盖（null = 纯色）
        this.planetSurface = applyPlanetSurfaceTexture(
            this.planet.sphereMaterial,
            { url: options.planetSurfaceUrl }
        );
        // 天光/星空背景：复刻编辑器当前观感（平视时地平线雾带 + 星空，拉远时星球大气边缘光）
        // 厚度取 manifest 的真实大气壳，边缘光环才能贴住大气 Pass 求交的外球
        this.sky = createSkyGradient({
            planetRadius: PLANET_RADIUS,
            atmosphereHeight: PLANET_RADIUS * GAME_ATMOSPHERE_HEIGHT_RATIO,
        });
        this.sky.setAtmosphereEnabled(planetEffects.skyAtmosphere);
        this.sky.setPlanetRimEnabled(planetEffects.skyRim);
        this.scene.add(this.sky.mesh);
        // 默认套用 editor 主题（编辑器实际生效的观感）
        this.applyTheme();

        // 相机
        this._camera = new PerspectiveCamera(50);
        this._camera.near = 0.5;
        this._camera.far = 3000;
        this._camera.position.z = HOME_CAMERA_RADIUS;

        // 图标图集：跨重建复用
        this.ownsIconTexture = options.createIconTexture === undefined;
        this.iconTexture =
            options.createIconTexture !== undefined
                ? options.createIconTexture(this.renderer)
                : new IconTexture(this.renderer);

        // 控件
        this.controls = new PlanetMapControls(
            this._camera,
            this.renderer.domElement
        );
        // 换算到合并后的相机模型：本控件的 min/maxDistance 是「相机到锚点的距离」，
        // 而这里的约束来自库侧 API 的「相机到球心的距离」1.04R ~ 4R，
        // 故取 (1.04R − R) 与 (4R − R)（85° 俯视下 相机半径 ≈ R + 视距）。
        this.controls.minDistance = PLANET_RADIUS * 0.04;
        this.controls.maxDistance = PLANET_RADIUS * 3;
        this.controls.targetRadius = PLANET_RADIUS;
        const keyTarget =
            options.keyboardTarget === undefined
                ? this.container
                : options.keyboardTarget;
        if (keyTarget !== null) {
            this.controls.listenToKeyEvents(keyTarget);
            // 与编辑器 App.vue 的全局 N 一致：焦点不在画布 / 容器上时也能重置视角。
            // 容器内聚焦时由控件处理并 preventDefault，这里会自动跳过。
            document.addEventListener("keydown", this.onWindowKeyDown);
        }
        this.controls.update();

        // 挂载
        this.container.appendChild(this.renderer.domElement);
        this.syncSize();

        if (
            options.autoResize !== false &&
            typeof ResizeObserver !== "undefined"
        ) {
            this.resizeObserver = new ResizeObserver(() => this.syncSize());
            this.resizeObserver.observe(this.container);
        }

        // 选中高亮：与编辑器同款外观（半透明蓝、关深度写入，避免遮挡建筑本体），
        // 用 Mesh 池承载多选，几何体与材质在池内共享
        this.selectGroup.visible = false;
        this.scene.add(this.selectGroup);

        // 交互
        this.onClick = (e: MouseEvent) => {
            if (!this.interactions.select) return;
            const index = this.pick(e);
            // 点击即选中：内部先更新高亮，再通知宿主（宿主的日志与视觉同时变化）
            this.setSelectedIndex(index);
            this.callbacks.onBuildingSelect?.(this.pickPayload(index));
        };
        this.onMouseDown = (e: MouseEvent) => {
            if (e.button === 2)
                this.rightDownPos = { x: e.clientX, y: e.clientY };
        };
        this.onContextMenu = (e: MouseEvent) => {
            if (!this.interactions.contextRemove) return;
            e.preventDefault();
            // 避免把右键拖拽误判为点击
            if (
                this.rightDownPos !== null &&
                Math.hypot(
                    e.clientX - this.rightDownPos.x,
                    e.clientY - this.rightDownPos.y
                ) > 6
            )
                return;
            const index = this.pick(e);
            if (index === null) return;
            this.callbacks.onBuildingRemove?.(index);
        };
        if (this.interactions.select)
            this.renderer.domElement.addEventListener("click", this.onClick);
        if (this.interactions.contextRemove) {
            this.renderer.domElement.addEventListener(
                "mousedown",
                this.onMouseDown
            );
            this.renderer.domElement.addEventListener(
                "contextmenu",
                this.onContextMenu
            );
        }

        // 模型懒加载完成 → 合并重建
        this.offModelsChanged = onBuildingModelsChanged(() =>
            this.scheduleModelRebuild()
        );

        // 让 glbLoader 在「模型加载完成」时也能读到正确的贴图设置。
        // 不注册的话它会回落到「七通道全开」的默认值，导致 Viewer 设了
        // texturesEnabled=false 之后新到达的模型仍然带贴图（方案 §4.2 / D2）。
        // 单实例约束下这个全局注册是安全的（方案 D6）。
        if (options.textureSettings === undefined)
            setSettingsProvider(() => this.textureSettingsProvider());
        this.startLoop();
    }

    /**
     * 窗口级 N 键兜底（`keyboardTarget` 未显式关闭时注册）。
     *
     * 库的容器通常是不可聚焦的 `div`，键盘焦点在宿主页面 body 上时，控件自身收不到 N。
     * 这里对齐编辑器 `App.vue` 的全局快捷键：与控件内 `handleKeyDown` 走同一支
     * `resetAnimated(HOME_CAMERA_RADIUS)`（带过渡）；输入框内打字不抢键。
     */
    private readonly onWindowKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.code !== "KeyN") return;
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (
            tag === "INPUT" ||
            tag === "TEXTAREA" ||
            tag === "SELECT" ||
            target?.isContentEditable
        )
            return;
        this.controls.resetAnimated(HOME_CAMERA_RADIUS);
    };

    // ------------------------------------------------------------ 公开 API

    /**
     * 注入蓝图数据并重建场景。
     *
     * 原子性：只有构建成功才提交为新数据并替换旧场景；
     * 抛错时 `this.data` 与场景都保持原状，调用方可以安全地重试或继续用旧数据。
     */
    setBlueprintData(data: BlueprintData | null): void {
        this.assertAlive();
        const previous = this.data;
        this.data = data;
        try {
            this.rebuildScene("load");
        } catch (e) {
            // 回滚，保证「失败保留旧场景」同时「失败不改数据」
            this.data = previous;
            throw e;
        }
        // 对齐 v1：换蓝图后选中态清空（旧下标落到新蓝图上会指向另一栋建筑，宿主无法预期）
        this.clearSelection();
    }

    /** 原地修改 data 后调用（阶段 C 的编辑器依赖它） */
    notifyDataChanged(): void {
        this.assertAlive();
        this.rebuildScene("data");
    }

    /**
     * 原地修改 data 后按增量描述刷新场景（只支持删除）。
     *
     * 复用当前 bundle 的 `AllBuildings`，只重建脏层并重算 BVH；
     * 无法安全增量时返回 false，调用方必须退回 `notifyDataChanged()` 整场重建。
     * 返回 false 时当前场景可能已被部分改写，因此不要继续使用它。
     */
    applyDataDelta(delta: RenderDelta): boolean {
        this.assertAlive();
        const data = this.data;
        const bundle = this.bundle;
        if (data === null || bundle === null) return false;
        const started = Date.now();
        let transforms: ReturnType<typeof cachedTransforms>;
        try {
            const pos = cachedFindPos(data, PLANET_SEGMENT);
            transforms = cachedTransforms(data, pos);
        } catch {
            return false;
        }
        if (
            !applyRenderDelta(
                bundle.buildings,
                data.buildings,
                transforms,
                delta
            )
        )
            return false;

        const bvhResult = buildBVH(transforms, data.buildings);
        this.bundle = {
            buildings: bundle.buildings,
            bvh: bvhResult.bvh,
            transforms,
            unknownModelIndexes: bvhResult.unknownModelIndexes,
        };
        // 删除建筑同样改变阴影范围与投影集合
        this.planet.setShadowBounds(
            shadowBoundsFromSelectBoxes(bvhResult.bvh.boxes, PLANET_RADIUS)
        );
        markShadowDirty(this.renderer);
        this.callbacks.onRebuild?.({
            reason: "data",
            buildingCount: data.buildings.length,
            unknownModelIndexes: bvhResult.unknownModelIndexes,
            durationMs: Date.now() - started,
        });
        return true;
    }

    // ------------------------------------------------------------ 增量预览

    /**
     * 开始一次增量预览（对应宿主 `generateFactory` 之前/同时调用）。
     *
     * `clearFormalScene: true` 会先把正式场景 bundle 与 `data` 清空并释放，
     * 预览期间 `getBlueprintData()` 返回 null、拾取返回 null；宿主需自行保存
     * 蓝图快照，失败时通过 `loadBlueprint(snapshot)` 恢复。
     */
    beginPreview(options?: BeginPreviewOptions): void {
        this.assertAlive();
        if (options?.clearFormalScene === true) this.clearFormalScene();
        this.discardPreview();
        const layer = new PreviewLayer(options);
        layer.setAnimate(
            resolvePreviewAnimation(this.settings.previewAnimation) === "on"
        );
        this.scene.add(layer.object3d);
        this.preview = layer;
    }

    /**
     * 清空正式场景（视觉移除 + dispose + 数据置空），供对齐式提交前使用。
     * 图标图集是跨重建复用的，这里不释放。
     */
    private clearFormalScene(): void {
        // 作废仍在等待预编译的换场（见 commitBundleAsync）
        this.rebuildGeneration++;
        if (this.bundle !== null) {
            this.scene.remove(this.bundle.buildings);
            this.bundle.buildings.dispose();
            this.bundle = null;
        }
        this.data = null;
        this.clearSelection();
        // 正式场景被清空、预览层又不投影：必须重画 shadow map，否则星球上会
        // 残留已删除建筑的影子（按需更新模式下不会自动刷新）。
        markShadowDirty(this.renderer);
    }

    /**
     * 同步摄入一条 `preview-delta`。
     *
     * **同步返回、绝不抛错**：宿主在 `onProgress` 回调里直接调用即可满足
     * "收到数据流后立即执行，延迟不超过 50ms"（实测摄入 ≤2ms/事件）。
     */
    applyPreviewDelta(event: PreviewDeltaEvent): boolean {
        if (this.disposed) return false;
        return this.preview?.apply(event) ?? false;
    }

    /** 丢弃预览层（失败 / 中止 / commit 后都要调用） */
    discardPreview(): void {
        if (this.preview === null) return;
        this.preview.discard();
        this.preview = null;
    }

    /** 预览是否在进行中 */
    get previewing(): boolean {
        return this.preview !== null && !this.preview.isDisposed;
    }

    /** 预览运行期统计（诊断用；未开始时为 null） */
    getPreviewStats(): PreviewStats | null {
        return this.preview?.stats ?? null;
    }

    /** 导出预览层收敛后的骨架快照（未预览 / 已销毁时为 null） */
    exportPreviewSnapshot(): PreviewAlignedSnapshot | null {
        return this.preview?.exportAlignedSnapshot() ?? null;
    }

    /**
     * 用预览层收敛矩阵构建正式场景（**跳过 `findPosForAreas`**），先建后换。
     *
     * 仅支持 `blueprint-area-local-v1`；其他坐标语义抛 `RenderPhaseError('position')`。
     * 快照缺任一建筑矩阵抛 `RenderPhaseError('build')`。
     * 成功时 `this.data = data` 并原子替换 bundle；失败保留旧场景。
     */
    alignedCommit(data: BlueprintData, snapshot: PreviewAlignedSnapshot): void {
        this.assertAlive();
        if (snapshot.coordinateSystem !== "blueprint-area-local-v1")
            throw new RenderPhaseError(
                "position",
                new Error(
                    `alignedCommit 仅支持 blueprint-area-local-v1，实际 ${String(
                        snapshot.coordinateSystem
                    )}`
                )
            );

        const started = Date.now();
        const transforms: Matrix4[][] = [];
        for (const b of data.buildings) {
            const obj = snapshot.objects.get(b.index);
            if (obj === undefined)
                throw new RenderPhaseError(
                    "build",
                    new Error(`预览快照缺少建筑 ${b.index} 的矩阵`)
                );
            transforms.push([obj.matrix, obj.matrix2]);
        }

        try {
            const built = buildBuildings(transforms, data.buildings, {
                settings: this.settings,
                textureSink: this.renderer,
                iconTexture: this.iconTexture,
                textureSettings: this.textureSettingsProvider(),
                textStyle: {
                    fill: this.theme.textFill,
                    stroke: this.theme.textStroke,
                },
                reapplyMaterials: false,
            });
            const bvhResult = buildBVH(transforms, data.buildings);

            // 对齐提交等价于“换蓝图”：太阳方向与阴影范围都按对齐后的矩阵确定
            this.planet.setSunDirection(
                meanSurfaceDirectionFromMatrices(bvhResult.bvh.boxes),
                shadowBoundsFromSelectBoxes(bvhResult.bvh.boxes, PLANET_RADIUS)
            );
            this.renderPass.setSunDirection(sunDirectionOf(this.planet.dirLight));

            this.data = data;
            this.replaceBundle({
                buildings: built.buildings,
                bvh: bvhResult.bvh,
                transforms,
                unknownModelIndexes: bvhResult.unknownModelIndexes,
            });
            this.clearSelection();
            this.callbacks.onRebuild?.({
                reason: "load",
                buildingCount: data.buildings.length,
                unknownModelIndexes: bvhResult.unknownModelIndexes,
                durationMs: Date.now() - started,
            });
        } catch (e) {
            if (e instanceof RenderPhaseError) throw e;
            throw new RenderPhaseError("build", e);
        }
    }

    setRenderSettings(patch: Partial<ViewerRenderSettings>): void {
        this.assertAlive();
        const before = this.settings;
        this.settings = { ...before, ...patch };

        // 生效路径（方案 §4.1）：
        //   showRealModels / maxInstancesPerModel → 分组决策在构建期，必须重建
        //   texturesEnabled → 材质是共享对象，原地重挂即可，不重建（省掉纹理重分配与图标重请求）
        //   previewAnimation → 只是预览层的插值开关，改一个布尔，不动场景
        const needsRebuild =
            before.showRealModels !== this.settings.showRealModels ||
            before.maxInstancesPerModel !== this.settings.maxInstancesPerModel;
        if (needsRebuild) {
            this.rebuildScene("settings");
            return;
        }
        if (before.previewAnimation !== this.settings.previewAnimation)
            this.preview?.setAnimate(
                resolvePreviewAnimation(this.settings.previewAnimation) === "on"
            );
        if (before.texturesEnabled !== this.settings.texturesEnabled)
            reapplyLoadedModelMaterials(this.textureSettingsProvider());
    }

    /** 窗口/容器尺寸同步 */
    resize(): void {
        this.syncSize();
    }

    /**
     * 切换主题（对齐 v1 `setTheme`）。
     *
     * 立即改四处：场景背景、星球球体色、经纬网格色、角标文字配色。
     * 角标文字烘在 canvas 纹理里，这里重烘一张图集就地替换贴图，不重建场景。
     */
    setTheme(theme: ThemeName): void {
        if (this.disposed) return;
        const resolvedTheme = normalizeThemeName(theme);
        this.theme = resolveTheme(resolvedTheme);
        this.skyEnabled = resolvedTheme === "editor";
        this.applyTheme();
        this.refreshSubscriptStyle();
    }

    /** 在**当前**主题上覆盖若干颜色（对齐 v1 `setCustomTheme`） */
    setCustomTheme(patch: Partial<ThemeColors>): void {
        if (this.disposed) return;
        this.theme = { ...this.theme, ...patch };
        this.applyTheme();
        // 只有文字配色变了才重烘角标图集
        if (patch.textFill !== undefined || patch.textStroke !== undefined)
            this.refreshSubscriptStyle();
    }

    /** 角标（传送带数字）就地换色；场景尚未构建时是空操作，下次构建会直接用新主题 */
    private refreshSubscriptStyle(): void {
        this.bundle?.buildings.subscriptMesh?.setTextStyle({
            fill: this.theme.textFill,
            stroke: this.theme.textStroke,
        });
    }

    /** 当前生效的主题色（副本） */
    getTheme(): ThemeColors {
        return { ...this.theme };
    }

    private applyTheme(): void {
        // 天光/星空只属于 editor 主题；dark/light 保持 v1 的纯色背景
        this.sky.mesh.visible = this.skyEnabled;
        // 大气必须跟着天光一起开关：关掉星空却保留大气，背景会变成一片没有星空的
        // 大气渐变；反过来（有星空没有大气）则是 v1 的纯色太空。
        // lib 构建开关为 false 时全部大气层效果关闭，只剩星空背景。
        this.renderPass.setAtmosphereEnabled(
            this.skyEnabled && this.planetEffects.manifestAtmosphere
        );
        this.scene.background = new Color(this.theme.sceneBackground);
        this.planet.sphereMaterial.color.setHex(this.theme.planet);
        // 网格是单 Mesh 着色器：主题色写 uGridColor
        this.planet.setGridColor(this.theme.grid);
    }

    /**
     * 导出当前画面为 base64 PNG（对齐 v1 `toDataURL`）。
     *
     * ⚠️ 必须先 `render()`：`WebGLRenderer` 默认 `preserveDrawingBuffer: false`，
     * 在 rAF 之外直接读 canvas 会拿到空白图。v1 就是这么写的。
     */
    toDataURL(): string {
        this.renderPass.render(this.scene, this._camera);
        return this.renderer.domElement.toDataURL();
    }

    /** 导出当前画面为 Blob（对齐 v1 `toBlob`） */
    toBlob(): Promise<Blob | null> {
        this.renderPass.render(this.scene, this._camera);
        return new Promise<Blob | null>((resolve) =>
            this.renderer.domElement.toBlob(resolve)
        );
    }

    /**
     * 显式设置渲染尺寸（对齐 v1 的 `setSize(w, h)`）。
     *
     * 与 v1 的差别（有意改进）：v1 的尺寸会被随后的 `window.resize` 无条件覆盖；
     * 这里记住 `explicitSize`，之后 `ResizeObserver` 与 `resize()` 都不再改尺寸，
     * 直到调用 `clearExplicitSize()` 恢复「跟随容器」。
     */
    setSize(w: number, h: number): void {
        if (this.disposed) return;
        const width = Math.max(1, w);
        const height = Math.max(1, h);
        this.explicitSize = { w: width, h: height };
        this.applySize(width, height);
    }

    /** 取消显式尺寸，恢复跟随容器 */
    clearExplicitSize(): void {
        if (this.disposed || this.explicitSize === null) return;
        this.explicitSize = null;
        this.syncSize();
    }

    /** 当前是否处于显式尺寸模式 */
    get hasExplicitSize(): boolean {
        return this.explicitSize !== null;
    }

    setCallbacks(cbs: NonNullable<RenderCoreOptions["callbacks"]>): void {
        this.callbacks = { ...this.callbacks, ...cbs };
    }

    /** 重置到默认全局视角（带过渡动画；`resetAnimationDuration = 0` 可退回瞬移） */
    resetCamera(): void {
        if (this.disposed) return;
        this.controls.resetAnimated(HOME_CAMERA_RADIUS);
    }

    /**
     * 设置选中高亮（`null` 清除）。
     *
     * 只影响视觉，不触发 `onBuildingSelect`（避免「程序化选中」与「用户点击」
     * 在宿主侧形成回调环路）。越界或未加载时静默清零。
     */
    setSelectedIndex(index: number | null): void {
        this.setSelectedIndexes(index === null ? [] : [index]);
    }

    /**
     * 设置多选高亮。
     *
     * - 越界、未加载或重复的下标会被静默忽略，不会影响其余选中项；
     * - 传入空数组等价于清除选中；
     * - 只影响视觉，不触发 `onBuildingSelect`。
     */
    setSelectedIndexes(indexes: readonly number[]): void {
        if (this.disposed) return;
        const boxes = this.bundle?.bvh.boxes;
        const next: number[] = [];
        if (boxes !== undefined) {
            const seen = new Set<number>();
            for (const index of indexes) {
                if (boxes[index] === undefined || seen.has(index)) continue;
                seen.add(index);
                next.push(index);
            }
        }

        this.selectedIndexesState = next;
        this.selectGroup.visible = next.length > 0;

        // 按需扩容 Mesh 池；未使用的实例隐藏而不是移除，避免反复增删场景
        while (this.selectPool.length < next.length) {
            const mesh = new Mesh(this.selectBoxGeometry, this.selectBoxMaterial);
            mesh.matrixAutoUpdate = false;
            mesh.visible = false;
            this.selectPool.push(mesh);
            this.selectGroup.add(mesh);
        }
        for (let i = 0; i < this.selectPool.length; i += 1) {
            const mesh = this.selectPool[i];
            const selected = next[i];
            if (selected === undefined) {
                mesh.visible = false;
                continue;
            }
            mesh.matrix.copy(boxes![selected]);
            mesh.matrixWorldNeedsUpdate = true;
            mesh.visible = true;
        }
    }

    /** 当前选中建筑的数组下标；多选时返回第一项，无选中返回 `null` */
    get selectedIndex(): number | null {
        return this.selectedIndexesState[0] ?? null;
    }

    /** 当前选中的全部建筑数组下标（副本，外部修改不会影响内部状态） */
    get selectedIndexes(): number[] {
        return [...this.selectedIndexesState];
    }

    /**
     * 按蓝图里的建筑 `index` 字段（不是数组下标）查找并选中。
     *
     * 返回数组下标；找不到返回 null。`BlueprintBuilding.index` 与数组下标
     * 通常一致，但蓝图按区域分组存储，不保证顺序，所以必须真查一次。
     */
    selectByBuildingId(id: number): number | null {
        const data = this.data;
        if (data === null) return null;
        const i = data.buildings.findIndex((b) => b.index === id);
        if (i === -1) return null;
        this.setSelectedIndex(i);
        return i;
    }

    /**
     * 把镜头对准整份蓝图的建筑群（加载蓝图后的自动取景，对齐编辑器 `focusBlueprint`）。
     *
     * 与编辑器共用 `computeBlueprintFocus`：空蓝图、全是球心占位盒、或建筑分布
     * 过于分散（接近对跖）时返回 `false`，由调用方回退 `resetCamera()`。
     * 取景带过渡动画，终点与 `focusSpherePoint()` 的瞬移版本完全一致。
     */
    focusBlueprint(): boolean {
        if (this.disposed) return false;
        const boxes = this.bundle?.bvh.boxes;
        if (boxes === undefined || boxes.length === 0) return false;

        const points = boxes.map((box) => ({
            center: new Vector3().setFromMatrixPosition(box),
            // 包围盒最长轴的一半 ≈ 建筑视觉半宽，用于把小蓝图的外缘也纳入取景
            extent: box.getMaxScaleOnAxis() * 0.5,
        }));
        const focus = computeBlueprintFocus(points, {
            planetRadius: PLANET_RADIUS,
            fov: (this._camera.fov * Math.PI) / 180,
            aspect: this._camera.aspect,
            baseDistance: FOCUS_DISTANCE_RATIO * PLANET_RADIUS,
            minDistance: this.controls.minDistance,
            maxDistance: this.controls.maxDistance,
        });
        if (focus === null) return false;

        this.controls.focusSpherePointAnimated(focus.point, focus.distance);
        return true;
    }

    /**
     * 把镜头对准指定数组下标的建筑（镜头居中对齐），**不锁定镜头**。
     *
     * 相机放在「建筑中心 + 建筑法线 × distance」并看向球心：
     * 建筑正好位于「球心 → 相机」的视线上，因此精确落在画面中心；同时 `controls.target`
     * 保持在球心，聚焦之后缩放/旋转/平移完全照常（详见 `PlanetMapControls.focusSpherePoint`）。
     *
     * `distance` 是**相机到建筑中心的距离**（≈ 离地高度），省略时取 `PLANET_RADIUS * 0.5 ≈ 100.1`。
     * 下限受控件约束：`|camera| ≥ minDistance = 1.04R`，即 `distance` 小于 `0.04R ≈ 8` 时会被抬到最近处。
     *
     * 返回是否成功；未知 modelIndex 的占位盒落在球心，视为不可定位。
     */
    focusBuilding(index: number, distance?: number): boolean {
        if (this.disposed) return false;
        const box = this.bundle?.bvh.boxes[index];
        if (box === undefined) return false;

        const center = new Vector3().setFromMatrixPosition(box);
        // 未知 modelIndex 的占位盒缩放 1e-6、平移为 0 → 位置在球心；对它聚焦等于钻进星球
        if (center.lengthSq() < PLANET_RADIUS * PLANET_RADIUS * 1e-3)
            return false;

        const d = Math.max(distance ?? FOCUS_DISTANCE_RATIO * PLANET_RADIUS, 1);
        this.controls.focusSpherePoint(center, d);
        return true;
    }

    /**
     * 对齐 v1 `getBuildingInfo(index)`：返回该下标的实例世界矩阵。
     *
     * 越界或该建筑没有模型引用（未知 modelIndex 的隐藏占位）时返回 null，由门面转成结构化错误。
     */
    getBuildingInfo(index: number): { index: number; matrix: Matrix4 } | null {
        const matrix = this.getBuildingModel(index);
        return matrix === null ? null : { index, matrix };
    }

    /** 清除选中（对齐 v1 `clearBuildings()` 里 `selectedIndex = null` 的语义） */
    clearSelection(): void {
        this.setSelectedIndex(null);
    }

    /** 该下标建筑是否是未知 modelIndex（没有 `buildingMeta`，只能放隐藏占位盒） */
    isUnknownModel(index: number): boolean {
        if (this.bundle === null) return false;
        const building = this.data?.buildings[index];
        if (building === undefined) return false;
        return this.bundle.unknownModelIndexes.includes(building.modelIndex);
    }

    /** 把数组下标包成 `{ index, id }`；`id` 取蓝图里的建筑ID，缺失时回退为下标 */
    private pickPayload(index: number | null): BuildingPickPayload | null {
        if (index === null) return null;
        const id = this.data?.buildings[index]?.index;
        return { index, id: id === undefined ? index : id };
    }

    /** 最近一次成功构建的建筑总数；未加载时为 0 */
    get buildingCount(): number {
        return this.bundle?.buildings.modelRef.length ?? 0;
    }

    get camera(): PerspectiveCamera {
        return this._camera;
    }
    /** 控件实例（阶段 C 的编辑器交互需要） */
    get controlsRef(): PlanetMapControls {
        return this.controls;
    }
    get sceneRef(): Scene {
        return this.scene;
    }
    get rendererRef(): WebGLRendererLike {
        return this.renderer;
    }
    /** 当前场景模型（方案 §3.3 约定名）；未加载时为 null */
    get sceneModel(): SceneBundle | null {
        return this.bundle;
    }
    get cameraVersion(): number {
        return this._cameraVersion;
    }
    get isDisposed(): boolean {
        return this.disposed;
    }
    getSettings(): Readonly<ViewerRenderSettings> {
        return this.settings;
    }

    /** 建筑中心的世界矩阵（兼容旧 `getModel` 语义） */
    getBuildingModel(index: number): Matrix4 | null {
        const ref = this.bundle?.buildings.modelRef[index];
        if (ref === undefined) return null;
        if ("mesh" in ref) {
            const m = new Matrix4();
            ref.mesh.getMatrixAt(ref.instance, m);
            return m;
        }
        return ref.matrix;
    }

    /** 选择盒矩阵（阶段 C 的高亮盒用） */
    getSelectBoxMatrix(index: number): Matrix4 | null {
        const boxes = this.bundle?.bvh.boxes;
        if (boxes === undefined) return null;
        return boxes[index] ?? null;
    }

    /** 最近一次成功构建的统计信息（含 unknownModelIndexes） */
    lastBuildStats(): {
        buildingCount: number;
        unknownModelIndexes: number[];
    } | null {
        if (this.bundle === null) return null;
        return {
            buildingCount: this.bundle.buildings.modelRef.length,
            unknownModelIndexes: this.bundle.unknownModelIndexes,
        };
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        // 作废仍在等待预编译的换场（见 commitBundleAsync）
        this.rebuildGeneration++;

        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        if (this.modelTimer !== null) {
            window.clearTimeout(this.modelTimer);
            this.modelTimer = null;
        }
        this.offModelsChanged?.();
        this.offModelsChanged = null;

        // 撤掉构造时注册的全局设置读取函数，避免它继续持有已销毁实例的闭包
        if (this.ownsSettingsProvider) setSettingsProvider(null);

        this.renderer.domElement.removeEventListener("click", this.onClick);
        this.renderer.domElement.removeEventListener(
            "mousedown",
            this.onMouseDown
        );
        this.renderer.domElement.removeEventListener(
            "contextmenu",
            this.onContextMenu
        );

        this.resizeObserver?.disconnect();
        this.controls.dispose();
        // 与构造时注册的全局 N 键兜底成对移除
        document.removeEventListener("keydown", this.onWindowKeyDown);

        // 场景内容与图标图集
        if (this.bundle !== null) {
            this.scene.remove(this.bundle.buildings);
            this.bundle.buildings.dispose();
            this.bundle = null;
        }
        // 预览层：材质/几何都是自己克隆的，必须自己释放
        this.discardPreview();
        // KTX2 转码器缓存：必须在 renderer.dispose() 之前清掉，否则
        // getKtx2Loader 还会拿着一个已失效的 GPU 能力引用。
        disposeKtx2Loader();

        // 只释放自己创建的图集；宿主注入的由宿主负责（避免误销毁他人资源）
        if (this.ownsIconTexture) this.iconTexture.dispose();
        // 选中高亮用的是本实例自建的几何体与材质（池内 Mesh 只是共享引用）
        this.selectGroup.removeFromParent();
        this.selectPool.length = 0;
        this.selectBoxGeometry.dispose();
        this.selectBoxMaterial.dispose();
        this.sky.dispose();
        this.planetSurface.dispose();
        this.planet.dispose();
        this.scene.clear();

        // RT / 全屏 Pass 必须在 renderer.dispose() 之前释放
        this.renderPass.dispose();
        this.renderer.dispose();
        if (this.renderer.domElement.parentNode === this.container)
            this.container.removeChild(this.renderer.domElement);
    }

    // ------------------------------------------------------------ 内部

    private assertAlive(): void {
        if (this.disposed) throw new Error("RenderCore already disposed");
    }

    private scheduleModelRebuild(): void {
        if (this.disposed || this.modelTimer !== null) return;
        const STEP_MS = 150;
        /** 等待在途模型的封顶时间：超时就用已到达的部分先建，后续波次照常重建 */
        const MAX_WAIT_MS = 1500;
        const schedule = (waited: number): void => {
            this.modelTimer = window.setTimeout(() => {
                this.modelTimer = null;
                if (this.disposed) return;
                // 并发上限 10 会让模型分两波结束；只按 150ms 防抖会建两次。
                // 这里等所有在途请求 settle 再重建一次（封顶见 MAX_WAIT_MS）。
                if (hasPendingModelLoads() && waited < MAX_WAIT_MS) {
                    schedule(waited + STEP_MS);
                    return;
                }
                if (this.data !== null) {
                    try {
                        this.rebuildScene("models");
                    } catch (e) {
                        // 定时器里的异常不能外抛，否则会变成未处理错误；保留旧场景即可
                        console.warn(
                            "[core] 模型到达后的重建失败（保留旧场景）",
                            e
                        );
                    }
                }
                // 预览层里的"盒占位"也要换成真模型（GLB 是异步到达的）。
                // 注意：纯预览阶段 `data === null`，这里也必须执行。
                if (this.preview !== null) {
                    try {
                        this.preview.resyncModels();
                    } catch (e) {
                        console.warn(
                            "[core] 预览层模型同步失败（已忽略）",
                            e
                        );
                    }
                }
            }, STEP_MS);
        };
        schedule(0);
    }

    /**
     * 原子重建：先构建全部内容，成功后才移除并释放旧场景。
     * 失败时保留旧场景并把错误抛给调用方（Viewer 负责转成结构化错误）。
     */
    private rebuildScene(reason: RebuildReason): void {
        const started = Date.now();
        if (this.data === null) {
            // 清空也视为一次“换蓝图”：太阳回到默认方向
            this.planet.setSunDirection(null);
            this.renderPass.setSunDirection(
                sunDirectionOf(this.planet.dirLight)
            );
            this.replaceBundle(null);
            this.callbacks.onRebuild?.({
                reason,
                buildingCount: 0,
                unknownModelIndexes: [],
                durationMs: Date.now() - started,
            });
            return;
        }

        const d = this.data;

        // 定位阶段：findPosForAreas 会因蓝图数据不自洽抛错（无根区域 / 找不到经度 / 区域层级冲突）
        let pos: ReturnType<typeof cachedFindPos>;
        try {
            pos = cachedFindPos(d, PLANET_SEGMENT);
        } catch (e) {
            throw new RenderPhaseError("position", e);
        }

        // 构建阶段
        try {
            const transforms = cachedTransforms(d, pos);

            const built = buildBuildings(transforms, d.buildings, {
                settings: this.settings,
                textureSink: this.renderer,
                iconTexture: this.iconTexture,
                textureSettings: this.textureSettingsProvider(),
                // 角标文字颜色来自主题（文字烘在 canvas 纹理里，只有重建才会重新生成）
                textStyle: {
                    fill: this.theme.textFill,
                    stroke: this.theme.textStroke,
                },
                // 重建时不重挂贴图：材质是共享对象，模型加载时已经套过；
                // 只有 texturesEnabled 变更才需要重挂（见 setRenderSettings），
                // 否则每次重建都会对全部已加载模型重复执行一遍贴图流程。
                reapplyMaterials: false,
            });
            const bvhResult = buildBVH(transforms, d.buildings);

            const nextBundle: SceneBundle = {
                buildings: built.buildings,
                bvh: bvhResult.bvh,
                transforms,
                unknownModelIndexes: bvhResult.unknownModelIndexes,
            };
            const generation = ++this.rebuildGeneration;
            const info = {
                reason,
                buildingCount: d.buildings.length,
                unknownModelIndexes: bvhResult.unknownModelIndexes,
                durationMs: Date.now() - started,
            };

            // 可选：先编译、就绪再换场（见 precompile.ts）。默认关闭，
            // 保持「setBlueprint 同步换场」的既有契约；关闭或渲染器不支持时走下面的同步路径。
            if (this.precompileEnabled) {
                void this.commitBundleAsync(nextBundle, generation, info);
                return;
            }

            this.applyRebuildLighting(bvhResult.bvh.boxes, reason);
            this.replaceBundle(nextBundle);
            this.callbacks.onRebuild?.(info);
        } catch (e) {
            if (e instanceof RenderPhaseError) throw e;
            throw new RenderPhaseError("build", e);
        }
    }

    /**
     * 异步换场：预编译完成后再挂上新 bundle。
     *
     * 等待期间旧场景继续渲染；若期间又发生重建（generation 变化）或已 dispose，
     * 这份构建结果直接释放。预编译失败/超时由 `precompileScene` 自行兜底，这里照常换场。
     */
    private async commitBundleAsync(
        next: SceneBundle,
        generation: number,
        info: {
            reason: RebuildReason;
            buildingCount: number;
            unknownModelIndexes: number[];
            durationMs: number;
        }
    ): Promise<void> {
        await precompileScene(this.renderer, next.buildings, this._camera, this.scene);
        if (this.disposed || generation !== this.rebuildGeneration) {
            next.buildings.dispose();
            return;
        }
        // 贴图上传同样放在换场前：分帧进行，避免首帧一次性上传造成长任务
        await warmupTextures(this.renderer, next.buildings);
        if (this.disposed || generation !== this.rebuildGeneration) {
            next.buildings.dispose();
            return;
        }
        this.applyRebuildLighting(next.bvh.boxes, info.reason);
        this.replaceBundle(next);
        this.callbacks.onRebuild?.(info);
    }

    /**
     * 固定太阳与阴影范围：
     * - 换蓝图（load）才重算方向；编辑（data）/设置/模型到达重建沿用原方向。
     * - 覆盖范围（正交半宽）每次重建都重新拟合，保证新增建筑仍在阴影相机内。
     */
    private applyRebuildLighting(
        boxes: Iterable<Matrix4>,
        reason: RebuildReason
    ): void {
        const shadowBounds = shadowBoundsFromSelectBoxes(boxes, PLANET_RADIUS);
        if (reason === "load") {
            this.planet.setSunDirection(
                meanSurfaceDirectionFromMatrices(boxes),
                shadowBounds
            );
            // 大气晨昏线与地表受光同步：方向取自刚写入的平行光
            this.renderPass.setSunDirection(
                sunDirectionOf(this.planet.dirLight)
            );
        } else {
            this.planet.setShadowBounds(shadowBounds);
        }
    }

    private replaceBundle(next: SceneBundle | null): void {
        const previous = this.bundle;
        this.bundle = next;
        if (next !== null) this.scene.add(next.buildings);
        if (previous !== null) {
            this.scene.remove(previous.buildings);
            // 图标图集是跨重建复用的，AllBuildings.dispose 不会动它
            previous.buildings.dispose();
        }
        // 选择盒不在 bundle 内，重建后包围盒来源已换；按当前下标重新套用，
        // 越界项自动清除（避免高亮贴到错误的建筑上）
        if (this.selectedIndexesState.length > 0)
            this.setSelectedIndexes(this.selectedIndexesState);
        // 投影建筑集合变了：下一帧重画一次 shadow map（按需更新，见 planetLighting）。
        // 放在这里可以覆盖 load / data / settings / models 与“清空”全部路径。
        markShadowDirty(this.renderer);
    }

    private applySize(width: number, height: number): void {
        this.renderer.setPixelRatio(this.pixelRatio);
        this.renderer.setSize(width, height);
        this._camera.aspect = width / height;
        this._camera.updateProjectionMatrix();
    }

    private syncSize(): void {
        if (this.explicitSize !== null) {
            // 显式尺寸优先：ResizeObserver / resize() 都不覆盖
            this.applySize(this.explicitSize.w, this.explicitSize.h);
            return;
        }
        const rect = this.container.getBoundingClientRect();
        this.applySize(Math.max(1, rect.width), Math.max(1, rect.height));
    }

    /** 屏幕坐标拾取：BVH + 星球遮挡判定（沿用编辑器语义） */
    private pick(e: MouseEvent): number | null {
        if (this.bundle === null) return null;
        const ray = new Ray();
        ray.origin.setFromMatrixPosition(this._camera.matrixWorld);
        const rect = this.renderer.domElement.getBoundingClientRect();
        ray.direction.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        ray.direction.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        ray.direction.z = 0.5;
        ray.direction.unproject(this._camera).sub(ray.origin).normalize();

        const intersects = this.bundle.bvh.raycast(ray);
        if (intersects.length === 0) return null;

        const planetSphere = new Sphere(new Vector3(), PLANET_RADIUS);
        const hit = ray.intersectSphere(planetSphere, new Vector3());
        if (
            hit !== null &&
            hit.distanceToSquared(ray.origin) < intersects[0].distanceSquared
        )
            return null;

        return intersects[0].index;
    }

    private startLoop(): void {
        const animate = (time: number) => {
            if (this.disposed) return;
            this.rafId = requestAnimationFrame(animate);

            if (this.lastTimestamp !== null)
                this.controls.updateTimeDelta(
                    (time - this.lastTimestamp) / 1000
                );
            this.lastTimestamp = time;

            if (this.bundle !== null) {
                // 相位由货物系统自持（`Cargos.tick`），返回值再喂给横梁箭头，
                // 保证「箭头与货物同向同速」且只有一处算时间。
                const progress = this.bundle.buildings.cargos.tick(time);
                // 没有分拣器时 inserters 为 null，必须判空
                const inserters = this.bundle.buildings.inserters;
                if (inserters !== null) inserters.cargoMove = progress;
            }

            const cameraUpdated = this.controls.update();
            this.atmosphereFocus.copy(this.controls.anchor);
            // 增量预览：每帧一次"跟随收敛"（无预览时是空操作）
            this.preview?.tick(time);
            this.renderPass.render(this.scene, this._camera);
            if (cameraUpdated) {
                this._cameraVersion++;
                this.callbacks.onCameraChange?.();
            }
        };
        this.rafId = requestAnimationFrame(animate);
    }
}
