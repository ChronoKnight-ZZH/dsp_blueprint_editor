import {
    EventDispatcher,
    MOUSE,
    PerspectiveCamera,
    Quaternion,
    TOUCH,
    Vector2,
    Vector3,
} from "three";

import {
    resolveCameraAction,
    type InputBindings,
} from "@/render/inputBindings";

enum STATE {
    NONE,
    ROTATE,
    PAN,
    DOLLY,
    TOUCH_ROTATE,
    TOUCH_PAN,
    TOUCH_DOLLY_PAN,
    TOUCH_DOLLY_ROTATE,
}

const EPS = 0.000001;
const DEG2RAD = Math.PI / 180;

/**
 * 待应用量低于此值直接清零。几何级数尾巴永远到不了 0，
 * 不清零会让 update() 一直返回 true，库侧 cameraVersion 每帧递增。
 */
const DAMPING_EPS = 1e-5;

/** 可选入场姿态：由外部通过 setHome() 给出；未设置时 reset() / N 键回到 2R 全局视角 */
export interface CameraHome {
    /** 球面上的单位方向向量（锚点 / 当地法线） */
    anchor: Vector3;
    /** 切平面内由锚点指向相机的单位向量 */
    viewDir: Vector3;
    /** 仰角（弧度）：0 = 平视，maxTilt = 俯瞰 */
    tilt: number;
    /** 相机到锚点的距离 */
    distance: number;
}

/** 一组完整的控制参数：任意目标姿态（复位 / 聚焦 / 自定义）都用它表达 */
interface CameraPose {
    anchor: Vector3;
    viewDir: Vector3;
    tilt: number;
    distance: number;
}

/**
 * 姿态过渡动画的起止快照：位置走球面弧线，落点与 up 同步过渡。
 * `pose` 是终点参数，动画结束后直接落位，下一帧 update() 无缝接续。
 */
interface ResetAnimation {
    elapsed: number;
    duration: number;
    /** 起点方向 / 半径（位置弧线的两端） */
    fromDir: Vector3;
    fromRadius: number;
    toDir: Vector3;
    toRadius: number;
    fromTarget: Vector3;
    toTarget: Vector3;
    fromUp: Vector3;
    positionSwing: Quaternion;
    upSwing: Quaternion;
    /** 终点控制参数，动画结束直接落位，下一帧 update() 无缝接续 */
    pose: CameraPose;
}

/**
 * 星球地图相机
 *
 * 与旧版「绕球心轨道」的根本区别：**视线的锚点从球心挪到了球面上的一点**，
 * 于是一定会出现真正的俯仰 —— 旧版因为永远盯着球心，屏幕中心的视线永远垂直于
 * 球面，所以只能是一张俯视图，拖拽只是让星球在画面里滚。
 *
 *   tilt = 0        → 平视：相机贴在离地 minHeight 处，视线擦着球面，看得到建筑立面
 *   tilt = maxTilt  → 俯瞰：几乎从正上方看下去，接近旧版的地图视角
 *
 * 操作（右键拖拽在旧版里是空着的，右键单击才剔除建筑，已有位移阈值区分）：
 *   右键左右拖 → 绕锚点转方位（锚点不动，星球在画面里转）
 *   右键上下拖 → 改仰角（向下 = 更俯瞰，向上 = 更平视）
 *   左键拖     → 沿球面平移锚点
 *   滚轮       → 改相机到锚点的距离（唯一的缩放入口，中键不承担任何操作）
 *   WASD       → 上下左右平移（与左键拖拽同一套换算）
 *   Q / E      → 绕锚点左右转视角（只改方位，不改仰角）
 *   触屏       → 单指平移（同左键）；双指开合缩放 + 双指拖动旋转（同右键）
 *
 * **不再固定 N 极朝上**：相机的 up 取锚点处的球面法线，这样地平线永远是水平的、
 * 建筑永远竖着，但 N 极在画面上的位置随锚点自然变化，不再往正北做吸附。
 *
 * 球面自带一条硬约束：站在球面上看不到地平线以外的目标。所以距离与仰角必须联动
 * （maxDistanceForTilt / minTiltForDistance）：拉远时自动抬高视角，压到平视时
 * 自动收缩距离 —— 否则视线会穿进球体，锚点被星球自己挡在后面。
 */
export class PlanetMapControls extends EventDispatcher<{
    change: object;
    start: object;
    end: object;
}> {
    static changeEvent = { type: "change" } as const;
    static startEvent = { type: "start" } as const;
    static endEvent = { type: "end" } as const;

    enabled = true;

    /** 星球半径（世界单位），挂载后由外部设置 */
    planetRadius = 200.2;

    /** 视线锚点：球面上的单位方向向量，同时也是该处的球面法线 */
    readonly anchor = new Vector3(0, 0, 1);
    /** 水平朝向：切平面内由锚点指向相机的单位向量（update 保证与 anchor 正交） */
    readonly viewDir = new Vector3(0, 1, 0);

    /** 仰角（弧度）：minTilt = 平视，maxTilt = 俯瞰 */
    tilt = 85 * DEG2RAD;
    minTilt = 0;
    /** 上限不取 90°：正上方时相机 up 与视线平行，lookAt 会退化 */
    maxTilt = 85 * DEG2RAD;

    /** 用户设定的相机到锚点距离（世界单位）；实际生效的见 effectiveDistance */
    distance = 150;
    minDistance = 3;
    maxDistance = 1200;

    /** 相机离球面的最低高度：平视时贴在离地 minHeight 处，不会钻进地面 */
    minHeight = 1.5;

    enableDolly = true;
    dollySpeed = 1.0;
    wheelDollyBase = 0.999;

    /** 右键拖拽的旋转开关与灵敏度 */
    enableRotate = true;
    rotateSpeed = 1.0;

    /**
     * 键盘平移：屏幕像素 / 秒（与拖拽同一套换算，所以看起来是「箭头键滚动地图」）。
     * 语义按拖拽算：W = 把内容往下推 = 视野上移，A = 把内容往右推 = 视野左移。
     */
    keys: Record<string, { pan: Vector2 }> = {
        KeyW: { pan: new Vector2(0, 1) },
        KeyS: { pan: new Vector2(0, -1) },
        KeyA: { pan: new Vector2(1, 0) },
        KeyD: { pan: new Vector2(-1, 0) },
    };
    keyPanSpeed = 240.0;

    /**
     * 键盘转向：Q/E 绕锚点左右转视角（弧度 / 秒）。
     * 不走像素换算，键盘手感与画布高度 / FOV 无关；符号即加到方位角上的方向。
     * 绕锚点正向转方位 = 视线向左摆（相机沿画面右侧绕行），所以 Q 取正、E 取负。
     */
    turnKeys: Record<string, number> = {
        KeyQ: 1,
        KeyE: -1,
    };
    keyTurnSpeed = 60 * DEG2RAD;

    /** 拖拽死区（css 像素）：位移小于它按点击处理，避免单击时抖一下视角 */
    dragThreshold = 3;

    /** 姿态过渡时长（秒）：N 键复位、库侧 resetCamera / 加载聚焦共用；<= 0 时退回瞬移 */
    resetAnimationDuration = 0.5;

    /** 拖拽 / 滚轮 / 触摸增量跨帧衰减；键盘平移不走这里（本身就是逐帧连续输入） */
    enableDamping = true;

    /**
     * 阻尼系数：60fps 下每帧消耗待应用量的比例，0 < f < 1。
     * 0.08 ≈ 0.3s 收敛；调大更跟手，调小更「飘」。
     */
    dampingFactor = 0.08;

    // 待应用量：与 OrbitControls 的 sphericalDelta 同义，只是按本控件的四个参数分别记账
    private pendingAzimuth = 0; // 方位角（弧度）
    private pendingTilt = 0; // 仰角（弧度）
    private pendingPan = new Vector2(); // 屏幕像素（与 pan() 同单位）
    private pendingDollyLog = 0; // 视距的对数增量：距离最终乘 exp(它)，>0 = 拉远

    /** 上一帧间隔（秒）。由 updateTimeDelta 写入；构造 / reset / 测试直接调 update() 时按 60fps 计 */
    private frameDelta = 1 / 60;

    /** 未注入 `bindings` 时的回退映射：左键平移、右键旋转、中键无操作（缩放只走滚轮） */
    mouseButtons = {
        LEFT: MOUSE.PAN,
        MIDDLE: -1 as MOUSE,
        RIGHT: MOUSE.ROTATE,
    };

    /**
     * 键鼠绑定（编辑器「键鼠操作」设置注入）。
     *
     * 非 null 时**优先于** `mouseButtons`：按下哪个键做什么都由绑定表决定，
     * 修饰键不匹配则该键不动作。滚轮滚动始终是缩放，不受绑定影响。
     * 库侧不注入（保持 null），行为沿用 `mouseButtons` 的默认三键映射。
     */
    bindings: InputBindings | null = null;

    /** 触屏：单指平移（同左键）；双指开合缩放 + 双指拖动旋转（同右键） */
    touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE };

    constructor(
        public object: PerspectiveCamera,
        public domElement: HTMLElement
    ) {
        super();
        domElement.style.touchAction = "none";

        this.onContextMenu = this.onContextMenu.bind(this);
        this.domElement.addEventListener("contextmenu", this.onContextMenu);

        this.domElement.addEventListener("pointerdown", this.onPointerDown);
        this.domElement.addEventListener("pointercancel", this.onPointerCancel);
        this.domElement.addEventListener("mousedown", this.onBlockMiddleDefault);
        this.domElement.addEventListener("auxclick", this.onBlockMiddleDefault);
        this.domElement.addEventListener("wheel", this.onMouseWheel, {
            passive: false,
        });

        // force an update at start
        this.update();
    }

    private domElementKeyEvents: GlobalEventHandlers | null = null;
    /** 窗口级兜底监听是否已挂（避免重复 listenToKeyEvents 时重复绑定） */
    private keyFallbackBound = false;
    listenToKeyEvents(domElement: GlobalEventHandlers) {
        domElement.addEventListener("keydown", this.onKeyDown);
        domElement.addEventListener("keyup", this.onKeyUp);
        this.domElementKeyEvents = domElement;
        if (!this.keyFallbackBound) {
            // 兜底：菜单/面板抢走焦点后 keyup 不再冒泡到原元素，窗口级 keyup 仍能清键；
            // 窗口整个失焦时浏览器根本不派发 keyup，再用 blur / visibilitychange 清空。
            window.addEventListener("keyup", this.onWindowKeyUp);
            window.addEventListener("blur", this.onWindowBlur);
            // 原生右键菜单会抢走键盘焦点且不派发 blur / keyup，只能靠 contextmenu 提前清键。
            // 用冒泡阶段（非 capture）：页面自己 preventDefault 的右键（画布旋转/剔除）不算弹菜单。
            window.addEventListener("contextmenu", this.onWindowContextMenu);
            document.addEventListener("visibilitychange", this.onVisibilityChange);
            this.keyFallbackBound = true;
        }
    }

    /** 清空键盘按下状态（失焦兜底，也可由外部强制重置） */
    resetKeys() {
        this.downKeys.clear();
    }

    /** 入场姿态；null 时 reset() 不做事 */
    home: CameraHome | null = null;

    setHome(anchor: Vector3, viewDir: Vector3, tilt: number, distance: number) {
        this.home = {
            anchor: anchor.clone(),
            viewDir: viewDir.clone(),
            tilt,
            distance,
        };
    }

    /** 相机绕球心的方位角（本控件用「锚点 + 仰角 + 视距」，方位由锚点决定） */
    getAzimuthalAngle() {
        return Math.atan2(this.anchor.x, this.anchor.z);
    }

    /** 相机到锚点（视线落点）的实际距离 */
    getDistance() {
        return this.targetDistance();
    }

    /**
     * [库侧兼容] OrbitControls 风格的「环绕目标点」。
     *
     * 本控件的轨道中心恒为球心，所以它**始终是零向量**：
     * `RenderCore` 与单元测试都按「target 留在球心」来断言，聚焦不会把它挪到建筑上
     * （那正是旧实现「聚焦后镜头锁死」的根因）。
     */
    readonly target = new Vector3(0, 0, 0);

    /** [库侧兼容] `planetRadius` 的别名，供 `RenderCore` 按旧 API 设置星球半径 */
    get targetRadius() {
        return this.planetRadius;
    }

    set targetRadius(value: number) {
        this.planetRadius = value;
    }

    /**
     * 把「相机到**球心**的距离」换算成本模型的 `distance`（相机到锚点的距离）。
     *
     * 由 `hypot(R + minHeight + sin·d, cos·d) = D` 解出：
     * `d = −sin·(R+minHeight) + √(D² − cos²·(R+minHeight)²)`
     */
    private distanceForCameraRadius(cameraRadius: number, tilt = this.tilt) {
        const R = this.planetRadius + this.minHeight;
        const s = Math.sin(tilt);
        const c = Math.cos(tilt);
        const inner = cameraRadius * cameraRadius - c * c * R * R;
        if (inner <= 0) return this.minDistance;
        return Math.max(this.minDistance, -s * R + Math.sqrt(inner));
    }

    /**
     * reset() / N 键动画共用的目标姿态：home 优先，否则回到距球心 `distance` 的 +Z 俯瞰。
     * 这里只负责算，不动当前状态，动画才能在「不破坏起点」的前提下拿到终点。
     */
    private resolveResetPose(distance?: number): CameraPose | null {
        const home = this.home;
        if (home !== null) {
            const anchor = home.anchor.clone().normalize();
            const viewDir = home.viewDir.clone();
            // 与 update() 相同的正交化：home 数据带噪声时，动画终点也不会偏离交还后的首帧
            viewDir.addScaledVector(anchor, -viewDir.dot(anchor));
            if (viewDir.lengthSq() < EPS) {
                viewDir.set(0, 1, 0);
                if (Math.abs(anchor.y) > 0.9) viewDir.set(1, 0, 0);
                viewDir.addScaledVector(anchor, -viewDir.dot(anchor));
            }
            return {
                anchor,
                viewDir: viewDir.normalize(),
                tilt: home.tilt,
                distance: home.distance,
            };
        }

        if (distance === undefined) return null;

        // 与旧版 reset() 一致：先按 maxTilt 把「到球心的距离」换算成视距
        const tilt = this.maxTilt;
        return {
            anchor: new Vector3(0, 0, 1),
            viewDir: new Vector3(0, 1, 0),
            tilt,
            distance: this.distanceForCameraRadius(distance, tilt),
        };
    }

    /** 把一组目标参数直接写进控件状态（瞬移与动画终点共用） */
    private applyPose(pose: CameraPose) {
        this.anchor.copy(pose.anchor);
        this.viewDir.copy(pose.viewDir);
        this.tilt = pose.tilt;
        this.distance = pose.distance;
    }

    /**
     * 聚焦一个球面点的目标姿态（瞬移与动画共用）。
     *
     * 与 `update()` 一致的切平面正交化：目标点恰好在 ±Y 时，默认 viewDir 会与锚点
     * 平行，不处理的话动画终点会和交还后的首帧差一次跳变。
     */
    private resolveFocusPose(point: Vector3, distance: number): CameraPose {
        const dir = point.clone();
        if (dir.lengthSq() < EPS) dir.set(0, 0, 1); // 目标点在球心：回落到 +Z
        else dir.normalize();

        const viewDir = new Vector3(0, 1, 0);
        viewDir.addScaledVector(dir, -viewDir.dot(dir));
        if (viewDir.lengthSq() < EPS) {
            viewDir.set(1, 0, 0);
            viewDir.addScaledVector(dir, -viewDir.dot(dir));
        }
        viewDir.normalize();

        const tilt = this.maxTilt;
        return {
            anchor: dir,
            viewDir,
            tilt,
            distance: this.distanceForCameraRadius(
                point.length() + distance,
                tilt
            ),
        };
    }

    /**
     * 重置视角（瞬移；编辑器与库共用同一支）：
     *  - **未设置 `home`**：按 `distance`（相机到**球心**的距离）回到 +Z 正上方俯瞰。
     *    编辑器首帧 / 加载蓝图 / 库 `RenderCore.resetCamera()` 都传 `2R`；
     *    N 键走 `resetAnimated()` 的同一终点，只是多了过渡动画；
     *  - **调用过 `setHome`**：回到保存的入场姿态（供宿主自定义，优先级更高）；
     *  - 会先取消进行中的复位动画（瞬移优先）。
     */
    reset(distance?: number) {
        this.cancelResetAnimation(); // 瞬移优先：进行中的复位动画直接作废
        this.dragging = false;
        this.clearDamping(); // 瞬移要把惯性一起丢掉，否则按 N / 复位后还会继续漂

        const pose = this.resolveResetPose(distance);
        if (pose === null) return;

        this.applyPose(pose);
        this.update();
    }

    /**
     * 把镜头对准球面某点，**轨道中心保持在球心**。
     *
     * 合并说明：旧实现（BlueprintViewer）直接摆相机位置并依赖 OrbitControls 的
     * `target` / `spherical`；本文件的相机模型已改为「锚点 + 仰角 + 视距」，
     * 相机位置由 `update()` 每帧解算，因此改为设置这三个参数。
     *
     * - `anchor` 取目标点的法线 → `update()` 的 lookAt 目标正是 `anchor × R`，
     *   目标点依然**精确居中**；
     * - 轨道中心仍是球心 → 聚焦后滚轮缩放（= 改离地高度）、拖拽旋转、平移全部照常，
     *   不会再出现「聚焦后镜头锁死」；
     * - `distance` 是相机到目标点的眼距，内部换算成视距参数；
     * - 受 `maxTilt = 85°` 限制，相机会偏离法线约 `cos(85°) ≈ 8.7%` 的距离，
     *   这是「正上方 lookAt 会因 up 与视线平行而退化」的有意取舍。
     */
    focusSpherePoint(point: Vector3, distance: number) {
        this.cancelResetAnimation(); // 聚焦是瞬移，进行中的姿态动画会跟它抢相机
        this.clearDamping(); // 聚焦是瞬移，残余阻尼会让目标点飘走
        this.dragging = false;
        this.applyPose(this.resolveFocusPose(point, distance));
        this.update();
    }

    /**
     * 与 `focusSpherePoint` 相同终点，但走过渡动画（库侧 `loadBlueprint` 自动取景用）。
     * 动画期间禁用控件，结束后与瞬移版本落在完全相同的参数上。
     */
    focusSpherePointAnimated(
        point: Vector3,
        distance: number,
        duration = this.resetAnimationDuration
    ) {
        this.animateToPose(this.resolveFocusPose(point, distance), duration);
    }

    //
    // 角度 / 距离 / 可见性
    //

    /**
     * 实际生效的距离：压到平视时被地平线收到 maxDistanceForTilt 以内。
     * 与 distance 分开存，是为了「把仰角压下去再抬回来」时还能回到原来的缩放级别。
     */
    get effectiveDistance() {
        return Math.min(this.distance, this.maxDistanceForTilt(this.tilt));
    }

    /** 竖直方向满屏对应的竖直 FOV */
    private anglePerPixel() {
        const h = Math.max(1, this.domElement.clientHeight);
        return (this.object.fov * DEG2RAD) / h;
    }

    /** 相机到锚点的实际距离（含 minHeight 抬升） */
    private targetDistance() {
        const distance = this.effectiveDistance;
        const height = this.minHeight + Math.sin(this.tilt) * distance;
        const horizontal = Math.cos(this.tilt) * distance;
        return Math.hypot(height, horizontal);
    }

    /** 锚点处的地面尺度（世界单位 / 像素） */
    private worldPerPixel() {
        const h = Math.max(1, this.domElement.clientHeight);
        return (
            (2 *
                this.targetDistance() *
                Math.tan((this.object.fov * DEG2RAD) / 2)) /
            h
        );
    }

    /** 站在离地 h 高处的相机，能否看到球面上水平距离 horizontal 外的点 */
    private visibleAt(distance: number, tilt: number) {
        const R = this.planetRadius;
        const height = this.minHeight + Math.sin(tilt) * distance;
        const horizontal = Math.cos(tilt) * distance;
        // 地平线角：acos(R / (R + h))，乘 R 换成球面弧长
        return horizontal <= R * Math.acos(Math.min(1, R / (R + height)));
    }

    /** 给定仰角，锚点仍在地平线内的最大距离 */
    private maxDistanceForTilt(tilt: number) {
        let lo = 0;
        let hi = this.maxDistance * 4;
        for (let i = 0; i < 32; i++) {
            const mid = (lo + hi) / 2;
            if (this.visibleAt(mid, tilt)) lo = mid;
            else hi = mid;
        }
        return lo;
    }

    /** 给定距离，锚点仍在地平线内所需的最小仰角 */
    private minTiltForDistance(distance: number) {
        if (!this.visibleAt(distance, this.maxTilt)) return this.maxTilt;
        let lo = this.minTilt;
        let hi = this.maxTilt;
        for (let i = 0; i < 32; i++) {
            const mid = (lo + hi) / 2;
            if (this.visibleAt(distance, mid)) hi = mid;
            else lo = mid;
        }
        return hi;
    }

    /** 改仰角：只夹范围，距离由 effectiveDistance 自动收缩（抬回来能复原） */
    setTilt(tilt: number) {
        this.tilt = Math.max(this.minTilt, Math.min(this.maxTilt, tilt));
    }

    /** 改距离：拉远到锚点会被地平线挡住时，自动抬高仰角（相当于视角往上漂） */
    setDistance(distance: number) {
        this.distance = Math.max(
            this.minDistance,
            Math.min(this.maxDistance, distance)
        );
        if (!this.visibleAt(this.distance, this.tilt))
            this.tilt = this.minTiltForDistance(this.distance);
    }

    //
    // 输入 → 状态
    //

    /** 方位：绕锚点转 */
    rotateAzimuth(angle: number) {
        this.viewDir.applyAxisAngle(this.anchor, angle);
        this.viewDir.addScaledVector(
            this.anchor,
            -this.viewDir.dot(this.anchor)
        );
        if (this.viewDir.lengthSq() < EPS) {
            // 退化兜底：随便取一个与 anchor 正交的方向
            this.viewDir.set(0, 1, 0);
            if (Math.abs(this.anchor.y) > 0.9) this.viewDir.set(1, 0, 0);
            this.viewDir.addScaledVector(
                this.anchor,
                -this.viewDir.dot(this.anchor)
            );
        }
        this.viewDir.normalize();
    }

    /** unit: css pixel。水平 → 方位，竖直 → 仰角 */
    rotate(deltaX: number, deltaY: number) {
        const k = this.anglePerPixel() * this.rotateSpeed;
        this.rotateAzimuth(-deltaX * k);
        this.setTilt(this.tilt + deltaY * k);
    }

    /** 把一次拖拽并入待应用量：只记账，不移动相机，真正取用在 update() */
    private queueRotate(deltaX: number, deltaY: number) {
        const k = this.anglePerPixel() * this.rotateSpeed;
        this.pendingAzimuth -= deltaX * k;
        this.pendingTilt += deltaY * k;
    }

    /** 平移按屏幕像素记账：worldPerPixel 随视距变化，取用时再换算更贴近当下画面 */
    private queuePan(deltaX: number, deltaY: number) {
        this.pendingPan.x += deltaX;
        this.pendingPan.y += deltaY;
    }

    /** `dollyScale` 与 dollyOut 同义（>1 拉远）：先取对数，阻尼对拉近/拉远对称 */
    private queueDolly(dollyScale: number) {
        this.pendingDollyLog -= Math.log(dollyScale);
    }

    /** 瞬移类操作（reset / focusSpherePoint）必须清空待应用量，否则相机会继续漂 */
    clearDamping() {
        this.pendingAzimuth = 0;
        this.pendingTilt = 0;
        this.pendingPan.set(0, 0);
        this.pendingDollyLog = 0;
    }

    /**
     * 每帧消耗一段待应用量（等价于 OrbitControls 的 `sphericalDelta *= 1 - d`）。
     * d 按真实帧间隔换算成「60fps 下的等效值」，144Hz / 60Hz 刹车手感一致。
     */
    private consumeDamping() {
        const factor = Math.min(1, Math.max(0, this.dampingFactor));
        const d = !this.enableDamping
            ? 1
            : 1 - Math.pow(1 - factor, this.frameDelta * 60);
        const keep = 1 - d;

        if (this.pendingAzimuth !== 0) {
            this.rotateAzimuth(this.pendingAzimuth * d);
            this.pendingAzimuth *= keep;
            if (Math.abs(this.pendingAzimuth) < DAMPING_EPS)
                this.pendingAzimuth = 0;
        }
        if (this.pendingTilt !== 0) {
            this.setTilt(this.tilt + this.pendingTilt * d);
            this.pendingTilt *= keep;
            if (Math.abs(this.pendingTilt) < DAMPING_EPS) this.pendingTilt = 0;
        }
        if (this.pendingPan.x !== 0 || this.pendingPan.y !== 0) {
            this.pan(this.pendingPan.x * d, this.pendingPan.y * d);
            this.pendingPan.multiplyScalar(keep);
            if (this.pendingPan.lengthSq() < DAMPING_EPS * DAMPING_EPS)
                this.pendingPan.set(0, 0);
        }
        if (this.pendingDollyLog !== 0) {
            this.setDistance(this.distance * Math.exp(this.pendingDollyLog * d));
            this.pendingDollyLog *= keep;
            if (Math.abs(this.pendingDollyLog) < DAMPING_EPS)
                this.pendingDollyLog = 0;
        }
    }

    private basisForward = new Vector3();
    private basisUp = new Vector3();
    private basisRight = new Vector3();
    private basisTemp = new Vector3();
    private panStep = new Vector3();

    /** 相机基向量，与 update() 里的 lookAt 保持一致 */
    private updateBasis() {
        const R = this.planetRadius;
        const n = this.anchor;
        const distance = this.effectiveDistance;
        const height = this.minHeight + Math.sin(this.tilt) * distance;
        const horizontal = Math.cos(this.tilt) * distance;

        this.basisTemp
            .copy(n)
            .multiplyScalar(R + height)
            .addScaledVector(this.viewDir, horizontal);
        this.basisForward
            .copy(n)
            .multiplyScalar(R)
            .sub(this.basisTemp)
            .normalize();
        this.basisUp
            .copy(n)
            .addScaledVector(this.basisForward, -n.dot(this.basisForward))
            .normalize();
        this.basisRight
            .crossVectors(this.basisForward, this.basisUp)
            .normalize();
    }

    /** unit: css pixel。把锚点沿球面推走，让地面跟着光标走 */
    pan(deltaX: number, deltaY: number) {
        this.updateBasis();
        const scale = this.worldPerPixel();
        this.panStep
            .set(0, 0, 0)
            .addScaledVector(this.basisRight, -deltaX * scale)
            .addScaledVector(this.basisUp, deltaY * scale);
        // 弧长 → 角度：锚点沿切平面推 s 后归一化，等价于转 s/R
        this.anchor
            .addScaledVector(this.panStep, 1 / this.planetRadius)
            .normalize();
    }

    dollyOut(dollyScale: number) {
        this.setDistance(this.distance / dollyScale);
    }

    dollyIn(dollyScale: number) {
        this.setDistance(this.distance * dollyScale);
    }

    //
    // 每帧解算
    //

    private lastPosition = new Vector3();
    private lastQuaternion = new Quaternion();

    /** 复位动画状态；非 null 时 update() 接管相机、忽略输入 */
    private resetAnim: ResetAnimation | null = null;
    /** 动画开始前的 enabled，结束后原样交还 */
    private resetAnimWasEnabled = true;
    private resetAnimQuat = new Quaternion();
    private resetAnimDir = new Vector3();
    private resetAnimUp = new Vector3();
    private resetAnimTarget = new Vector3();
    private resetAnimIdentity = new Quaternion();
    /** solvePose 的复用输出，避免每帧分配 */
    private solvedPosition = new Vector3();
    private solvedTarget = new Vector3();

    /**
     * 由控制参数解算相机位置与视线落点。
     * update() 与复位动画共用同一支，保证动画终点 = 交还控制权后的首帧。
     */
    private solvePose(
        anchor: Vector3,
        viewDir: Vector3,
        tilt: number,
        distance: number,
        outPosition: Vector3,
        outTarget: Vector3
    ) {
        const t = Math.max(this.minTilt, Math.min(this.maxTilt, tilt));
        // 与 update() / effectiveDistance 完全同序：先夹用户范围，再按地平线收缩
        const clampedDistance = Math.max(
            this.minDistance,
            Math.min(this.maxDistance, distance)
        );
        const d = Math.min(clampedDistance, this.maxDistanceForTilt(t));
        const R = this.planetRadius;
        const height = this.minHeight + Math.sin(t) * d;
        const horizontal = Math.cos(t) * d;
        outPosition
            .copy(anchor)
            .multiplyScalar(R + height)
            .addScaledVector(viewDir, horizontal);
        outTarget.copy(anchor).multiplyScalar(R);
    }

    /**
     * 带过渡的复位（N 键）：接管相机做一段弧线动画，期间禁用控件，结束后无缝交还。
     * 终点与 reset() 完全一致（home 优先，否则距球心 2R 的 +Z 俯瞰）。
     */
    resetAnimated(distance?: number, duration = this.resetAnimationDuration) {
        const pose = this.resolveResetPose(distance);
        if (pose === null) return;
        this.animateToPose(pose, duration);
    }

    /**
     * 让相机平滑过渡到任意目标姿态（复位 / 聚焦 / 宿主自定义姿态共用）。
     *
     * 位置只插值「方向 + 半径」：大角度跳转时直线插值会从星球内部穿过去；
     * `target` / `up` 同步插值，屏幕中心与地平线都不会中途跳变。
     * `duration <= 0` 直接落位；重复调用会从当前相机位姿重新出发。
     */
    animateToPose(pose: CameraPose, duration = this.resetAnimationDuration) {
        if (duration <= 0) {
            this.cancelResetAnimation();
            this.clearDamping();
            this.dragging = false;
            this.applyPose(pose);
            this.update();
            return;
        }

        // 允许重复触发：先作废上一段，再从当前相机位姿重新出发
        this.cancelResetAnimation();

        this.solvePose(
            pose.anchor,
            pose.viewDir,
            pose.tilt,
            pose.distance,
            this.solvedPosition,
            this.solvedTarget
        );

        const fromPosition = this.object.position.clone();
        const fromDir = fromPosition.clone().normalize();
        const toDir = this.solvedPosition.clone().normalize();
        // 相机在球心（异常数据）时退化为纯半径变化，避免零向量
        if (fromDir.lengthSq() < EPS) fromDir.copy(toDir);

        const fromUp = this.object.up.clone();
        if (fromUp.lengthSq() < EPS) fromUp.copy(fromDir);
        fromUp.normalize();

        this.resetAnim = {
            elapsed: 0,
            duration,
            fromDir,
            fromRadius: fromPosition.length(),
            toDir,
            toRadius: this.solvedPosition.length(),
            fromTarget: this.anchor.clone().multiplyScalar(this.planetRadius),
            toTarget: this.solvedTarget.clone(),
            fromUp,
            // 起止方向接近 180° 时 setFromUnitVectors 仍会给出稳定的转轴
            positionSwing: new Quaternion().setFromUnitVectors(fromDir, toDir),
            upSwing: new Quaternion().setFromUnitVectors(
                fromUp,
                pose.anchor
            ),
            pose,
        };

        // 接管：停输入、停阻尼，再把 controls 关掉（update() 仍由渲染循环驱动）
        this.resetKeys();
        this.dragging = false;
        this.clearDamping();
        this.resetAnimWasEnabled = this.enabled;
        this.enabled = false;
    }

    /** 取消进行中的复位动画并交还控制权；瞬移类操作（reset / focus）前必须调用 */
    cancelResetAnimation() {
        if (this.resetAnim === null) return;
        this.resetAnim = null;
        this.enabled = this.resetAnimWasEnabled;
    }

    /** 复位动画逐帧推进：位置沿球面弧线、落点与 up 同步插值 */
    private updateResetAnimation(): boolean {
        const anim = this.resetAnim;
        if (anim === null) return false;

        anim.elapsed += this.frameDelta;
        const linear =
            anim.duration <= 0
                ? 1
                : Math.min(1, anim.elapsed / anim.duration);
        // smoothstep：两端速度为 0，起停都不突兀
        const t = linear * linear * (3 - 2 * linear);

        // 位置只插值「方向 + 半径」：大角度复位时直线插值会从星球内部穿过去
        this.resetAnimQuat.slerpQuaternions(
            this.resetAnimIdentity,
            anim.positionSwing,
            t
        );
        this.resetAnimDir
            .copy(anim.fromDir)
            .applyQuaternion(this.resetAnimQuat)
            .normalize();
        this.object.position
            .copy(this.resetAnimDir)
            .multiplyScalar(
                anim.fromRadius + (anim.toRadius - anim.fromRadius) * t
            );

        // 落点同步插值：屏幕中心始终跟着视线落点走
        this.resetAnimTarget.lerpVectors(anim.fromTarget, anim.toTarget, t);

        // up 即当地法线，单独做球面过渡，地平线不会在动画中途翻转
        this.resetAnimQuat.slerpQuaternions(
            this.resetAnimIdentity,
            anim.upSwing,
            t
        );
        this.resetAnimUp
            .copy(anim.fromUp)
            .applyQuaternion(this.resetAnimQuat)
            .normalize();
        this.object.up.copy(this.resetAnimUp);
        this.object.lookAt(this.resetAnimTarget);

        if (linear >= 1) this.finishResetAnimation();

        return this.commitCameraFrame();
    }

    /** 动画结束：终点参数落位、恢复 enabled，后续帧回到正常的每帧解算 */
    private finishResetAnimation() {
        const anim = this.resetAnim;
        if (anim === null) return;
        this.resetAnim = null;

        this.applyPose(anim.pose);

        this.enabled = this.resetAnimWasEnabled;
    }

    update() {
        // 动画期间相机只由动画写：跳过参数解算与阻尼，避免两套逻辑打架
        if (this.resetAnim !== null) return this.updateResetAnimation();

        this.anchor.normalize();

        // pan 之后 viewDir 会略微离开切平面，投影回去（等价于平行移动）
        this.viewDir.addScaledVector(
            this.anchor,
            -this.viewDir.dot(this.anchor)
        );
        if (this.viewDir.lengthSq() < EPS) {
            this.viewDir.set(0, 1, 0);
            if (Math.abs(this.anchor.y) > 0.9) this.viewDir.set(1, 0, 0);
            this.viewDir.addScaledVector(
                this.anchor,
                -this.viewDir.dot(this.anchor)
            );
        }
        this.viewDir.normalize();

        this.tilt = Math.max(this.minTilt, Math.min(this.maxTilt, this.tilt));
        this.distance = Math.max(
            this.minDistance,
            Math.min(this.maxDistance, this.distance)
        );

        // 先在干净状态下推进阻尼：输入事件只记账，相机位置仍只由 update() 解算
        this.consumeDamping();

        this.solvePose(
            this.anchor,
            this.viewDir,
            this.tilt,
            this.distance,
            this.solvedPosition,
            this.solvedTarget
        );
        this.object.position.copy(this.solvedPosition);

        // up 取当地法线：地平线水平、建筑竖着（不再吸附正北）
        this.object.up.copy(this.anchor);
        this.object.lookAt(this.solvedTarget);

        return this.commitCameraFrame();
    }

    /**
     * update condition is:
     * min(camera displacement, camera rotation in radians)^2 > EPS
     * using small-angle approximation cos(x/2) = 1 - x^2 / 8
     */
    private commitCameraFrame() {
        if (
            this.lastPosition.distanceToSquared(this.object.position) > EPS ||
            8 * (1 - this.lastQuaternion.dot(this.object.quaternion)) > EPS
        ) {
            this.lastPosition.copy(this.object.position);
            this.lastQuaternion.copy(this.object.quaternion);

            return true;
        }
        return false;
    }

    dispose() {
        this.domElement.removeEventListener("contextmenu", this.onContextMenu);

        this.domElement.removeEventListener("pointerdown", this.onPointerDown);
        this.domElement.removeEventListener(
            "pointercancel",
            this.onPointerCancel
        );
        this.domElement.removeEventListener("wheel", this.onMouseWheel);

        this.domElement.removeEventListener(
            "mousedown",
            this.onBlockMiddleDefault
        );
        this.domElement.removeEventListener("auxclick", this.onBlockMiddleDefault);

        this.domElement.removeEventListener("pointermove", this.onPointerMove);
        this.domElement.removeEventListener("pointerup", this.onPointerUp);

        if (this.domElementKeyEvents !== null) {
            this.domElementKeyEvents.removeEventListener(
                "keydown",
                this.onKeyDown
            );
            this.domElementKeyEvents.removeEventListener("keyup", this.onKeyUp);
        }
        if (this.keyFallbackBound) {
            window.removeEventListener("keyup", this.onWindowKeyUp);
            window.removeEventListener("blur", this.onWindowBlur);
            window.removeEventListener(
                "contextmenu",
                this.onWindowContextMenu
            );
            document.removeEventListener(
                "visibilitychange",
                this.onVisibilityChange
            );
            this.keyFallbackBound = false;
        }
        this.resetKeys();
    }

    private state = STATE.NONE;

    /** 已经越过拖拽死区，本次按下算拖拽而不是点击 */
    private dragging = false;

    private rotateStart = new Vector2();
    private rotateEnd = new Vector2();
    private rotateDelta = new Vector2();

    private panStart = new Vector2();
    private panEnd = new Vector2();
    private panDelta = new Vector2();

    private dollyStart = new Vector2();
    private dollyEnd = new Vector2();
    private dollyDelta = new Vector2();

    private pointers: PointerEvent[] = [];
    private pointerPositions: Record<number, Vector2> = {};

    //
    // event callbacks - update the object state
    //
    handleMouseDownRotate(event: PointerEvent) {
        this.rotateStart.set(event.clientX, event.clientY);
    }

    handleMouseDownPan(event: PointerEvent) {
        this.panStart.set(event.clientX, event.clientY);
    }

    handleMouseDownDolly(event: PointerEvent) {
        this.dollyStart.set(event.clientX, event.clientY);
    }

    handleMouseMoveRotate(event: PointerEvent) {
        this.rotateEnd.set(event.clientX, event.clientY);
        this.rotateDelta.subVectors(this.rotateEnd, this.rotateStart);
        if (!this.passDragThreshold(this.rotateDelta)) return;

        this.queueRotate(this.rotateDelta.x, this.rotateDelta.y);

        this.rotateStart.copy(this.rotateEnd);
    }

    handleMouseMovePan(event: PointerEvent) {
        this.panEnd.set(event.clientX, event.clientY);
        this.panDelta.subVectors(this.panEnd, this.panStart);
        if (!this.passDragThreshold(this.panDelta)) return;

        this.queuePan(this.panDelta.x, this.panDelta.y);

        this.panStart.copy(this.panEnd);
    }

    /** 死区判定：第一次越过阈值才放行，避免单击时抖一下视角 */
    private passDragThreshold(delta: Vector2) {
        if (this.dragging) return true;
        if (delta.length() < this.dragThreshold) return false;
        this.dragging = true;
        return true;
    }

    handleMouseWheel(event: WheelEvent) {
        this.queueDolly(Math.pow(this.wheelDollyBase, event.deltaY));
    }

    private downKeys = new Set<string>();

    protected handleKeyDown(event: KeyboardEvent) {
        if (event.code === "KeyN") {
            // 与库侧 RenderCore.resetCamera() 同一终点：距球心 2R 的 +Z 俯瞰。
            // 这里走带过渡的版本：动画期间禁用控件，结束后再交还。
            this.resetAnimated(2 * this.planetRadius);
            event.preventDefault();
            return;
        }
        if (
            this.keys[event.code] !== undefined ||
            this.turnKeys[event.code] !== undefined
        ) {
            this.downKeys.add(event.code);
            event.preventDefault();
        }
    }

    protected handleKeyUp(event: KeyboardEvent) {
        this.downKeys.delete(event.code);
    }

    private keyPan = new Vector2();
    updateTimeDelta(deltaTimeInSeconds: number) {
        // 切回后台标签页时 rAF 会憋出好几秒的间隔，夹住它，避免一帧吃掉大半待应用量
        this.frameDelta = Math.max(0, Math.min(0.1, deltaTimeInSeconds));

        // 动画期间输入已被禁用，键盘平移也不能再改参数（否则和动画抢相机）
        if (this.resetAnim !== null) return;

        for (const code of this.downKeys) {
            const act = this.keys[code];
            if (act !== undefined) {
                this.keyPan
                    .copy(act.pan)
                    .multiplyScalar(this.keyPanSpeed * deltaTimeInSeconds);
                // 键盘平移保持立即执行：它本来就是逐帧推进，再阻尼只会变成输入延迟
                this.pan(this.keyPan.x, this.keyPan.y);
                continue;
            }

            const turn = this.turnKeys[code];
            if (turn !== undefined && this.enableRotate) {
                // 与平移同理：逐帧直接转，不经过阻尼队列
                this.rotateAzimuth(
                    turn * this.keyTurnSpeed * deltaTimeInSeconds
                );
            }
        }
    }

    handleTouchStartPan() {
        this.panStart.set(this.pointers[0].pageX, this.pointers[0].pageY);
    }

    handleTouchMovePan(event: PointerEvent) {
        this.panEnd.set(event.pageX, event.pageY);
        this.panDelta.subVectors(this.panEnd, this.panStart);
        if (!this.passDragThreshold(this.panDelta)) return;

        this.queuePan(this.panDelta.x, this.panDelta.y);

        this.panStart.copy(this.panEnd);
    }

    handleTouchStartRotate() {
        if (this.pointers.length === 1) {
            this.rotateStart.set(
                this.pointers[0].pageX,
                this.pointers[0].pageY
            );
        } else {
            const x = 0.5 * (this.pointers[0].pageX + this.pointers[1].pageX);
            const y = 0.5 * (this.pointers[0].pageY + this.pointers[1].pageY);
            this.rotateStart.set(x, y);
        }
    }

    handleTouchStartDolly() {
        const dx = this.pointers[0].pageX - this.pointers[1].pageX;
        const dy = this.pointers[0].pageY - this.pointers[1].pageY;

        const distance = Math.sqrt(dx * dx + dy * dy);

        this.dollyStart.set(0, distance);
    }

    handleTouchStartDollyRotate() {
        if (this.enableDolly) this.handleTouchStartDolly();

        if (this.enableRotate) this.handleTouchStartRotate();
    }

    handleTouchMoveRotate(event: PointerEvent) {
        if (this.pointers.length == 1) {
            this.rotateEnd.set(event.pageX, event.pageY);
        } else {
            const position = this.getSecondPointerPosition(event);

            const x = 0.5 * (event.pageX + position.x);
            const y = 0.5 * (event.pageY + position.y);

            this.rotateEnd.set(x, y);
        }
        this.rotateDelta.subVectors(this.rotateEnd, this.rotateStart);

        this.queueRotate(this.rotateDelta.x, this.rotateDelta.y);

        this.rotateStart.copy(this.rotateEnd);
    }

    handleTouchMoveDolly(event: PointerEvent) {
        const position = this.getSecondPointerPosition(event);

        const dx = event.pageX - position.x;
        const dy = event.pageY - position.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        this.dollyEnd.set(0, distance);
        this.dollyDelta.set(
            0,
            Math.pow(this.dollyEnd.y / this.dollyStart.y, this.dollySpeed)
        );

        this.queueDolly(this.dollyDelta.y);

        this.dollyStart.copy(this.dollyEnd);
    }

    handleTouchMoveDollyRotate(event: PointerEvent) {
        if (this.enableDolly) this.handleTouchMoveDolly(event);

        if (this.enableRotate) this.handleTouchMoveRotate(event);
    }

    //
    // event handlers - FSM: listen for events and reset state
    //
    onPointerDown = (event: PointerEvent) => {
        if (!this.enabled) return;

        if (this.pointers.length === 0) {
            this.dragging = false;
            this.domElement.setPointerCapture(event.pointerId);
            this.domElement.addEventListener("pointermove", this.onPointerMove);
            this.domElement.addEventListener("pointerup", this.onPointerUp);
        }

        this.addPointer(event);
        if (event.pointerType === "touch") this.onTouchStart(event);
        else this.onMouseDown(event);
    };

    onPointerMove = (event: PointerEvent) => {
        if (!this.enabled) return;

        if (event.pointerType === "touch") this.onTouchMove(event);
        else this.onMouseMove(event);
    };

    onPointerUp = (event: PointerEvent) => {
        this.removePointer(event);

        if (this.pointers.length === 0) {
            this.domElement.releasePointerCapture(event.pointerId);

            this.domElement.removeEventListener(
                "pointermove",
                this.onPointerMove
            );
            this.domElement.removeEventListener("pointerup", this.onPointerUp);
        }
        this.dispatchEvent(PlanetMapControls.endEvent);
        this.state = STATE.NONE;
        this.dragging = false;
    };

    onPointerCancel = (event: PointerEvent) => {
        this.removePointer(event);
    };

    /**
     * 中键（按住滚轮）默认会触发 Windows 的自动滚动 / Linux 的中键粘贴。
     *
     * 只在「中键确实被绑成了相机动作」时拦掉默认行为；并且挂在
     * `mousedown` / `auxclick` 而不是 `pointerdown` 上 —— cancel 掉 pointerdown 会连带
     * 抑制 mousedown，而 `BlueprintEditor` 正靠 mousedown 记录按下位置区分点击与拖拽。
     */
    private onBlockMiddleDefault = (event: MouseEvent) => {
        if (event.button !== 1) return;
        const bindings = this.bindings;
        if (bindings === null) return;
        if (resolveCameraAction(bindings, 1, event) === null) return;
        event.preventDefault();
    };

    onMouseDown(event: PointerEvent) {
        let mouseAction: MOUSE | number = -1;

        if (this.bindings !== null) {
            // 编辑器自定义绑定：按「输入 + 修饰键」查表，查不到就是无操作。
            // 滚轮滚动走 onMouseWheel（缩放），这里只会收到「按住滚轮拖动」= 中键。
            const action = resolveCameraAction(
                this.bindings,
                event.button,
                event
            );
            if (action === "pan") mouseAction = MOUSE.PAN;
            else if (action === "rotate") mouseAction = MOUSE.ROTATE;
        } else {
            switch (event.button) {
                case 0:
                    mouseAction = this.mouseButtons.LEFT;
                    break;
                case 1:
                    mouseAction = this.mouseButtons.MIDDLE;
                    break;
                case 2:
                    mouseAction = this.mouseButtons.RIGHT;
                    break;
            }
        }

        switch (mouseAction) {
            case MOUSE.DOLLY:
                if (!this.enableDolly) return;
                this.handleMouseDownDolly(event);
                this.state = STATE.DOLLY;
                break;

            case MOUSE.ROTATE:
                if (!this.enableRotate) return;
                this.handleMouseDownRotate(event);
                this.state = STATE.ROTATE;
                break;

            case MOUSE.PAN:
                this.handleMouseDownPan(event);
                this.state = STATE.PAN;
                break;

            default:
                this.state = STATE.NONE;
        }

        if (this.state !== STATE.NONE)
            this.dispatchEvent(PlanetMapControls.startEvent);
    }

    onMouseMove(event: PointerEvent) {
        if (!this.enabled) return;

        switch (this.state) {
            case STATE.ROTATE:
                if (!this.enableRotate) return;
                this.handleMouseMoveRotate(event);
                break;
            case STATE.PAN:
                this.handleMouseMovePan(event);
                break;
        }
    }

    onMouseWheel = (event: WheelEvent) => {
        if (!this.enabled || !this.enableDolly || this.state !== STATE.NONE)
            return;
        event.preventDefault();

        this.dispatchEvent(PlanetMapControls.startEvent);
        this.handleMouseWheel(event);
        this.dispatchEvent(PlanetMapControls.endEvent);
    };

    onKeyDown = (event: KeyboardEvent) => {
        if (!this.enabled) return;
        this.handleKeyDown(event);
    };

    onKeyUp = (event: KeyboardEvent) => {
        this.handleKeyUp(event);
    };

    /** 窗口级 keyup：焦点被菜单/面板抢走后仍能清掉按键状态（清空 Set 是幂等的） */
    private onWindowKeyUp = (event: KeyboardEvent) => {
        this.downKeys.delete(event.code);
    };

    private onWindowBlur = () => {
        this.resetKeys();
    };

    /**
     * 右键菜单兜底：原生菜单弹出后页面收不到 keyup（菜单拿走键盘焦点且不触发 blur），
     * 长按 WASD 会永久停在按下态。冒泡阶段检查 `defaultPrevented`，
     * 只对真正会弹菜单的右键清键；画布上被 preventDefault 的右键（旋转/剔除）不受影响。
     */
    private onWindowContextMenu = (event: Event) => {
        if (!event.defaultPrevented) this.resetKeys();
    };

    private onVisibilityChange = () => {
        if (document.visibilityState === "hidden") this.resetKeys();
    };

    onTouchStart(event: PointerEvent) {
        this.trackPointer(event);
        switch (this.pointers.length) {
            case 1:
                switch (this.touches.ONE) {
                    case TOUCH.ROTATE:
                        if (this.enableRotate === false) return;
                        this.handleTouchStartRotate();
                        this.state = STATE.TOUCH_ROTATE;
                        break;

                    case TOUCH.PAN:
                        this.handleTouchStartPan();
                        this.state = STATE.TOUCH_PAN;
                        break;

                    default:
                        this.state = STATE.NONE;
                }
                break;
            case 2:
                switch (this.touches.TWO) {
                    case TOUCH.DOLLY_ROTATE:
                        if (!this.enableDolly && !this.enableRotate) return;
                        this.handleTouchStartDollyRotate();
                        this.state = STATE.TOUCH_DOLLY_ROTATE;
                        break;
                    default:
                        this.state = STATE.NONE;
                }
                break;
            default:
                this.state = STATE.NONE;
        }

        if (this.state !== STATE.NONE)
            this.dispatchEvent(PlanetMapControls.startEvent);
    }

    onTouchMove(event: PointerEvent) {
        this.trackPointer(event);
        switch (this.state) {
            case STATE.TOUCH_ROTATE:
                if (!this.enableRotate) return;
                this.handleTouchMoveRotate(event);
                break;
            case STATE.TOUCH_PAN:
                this.handleTouchMovePan(event);
                break;
            case STATE.TOUCH_DOLLY_ROTATE:
                if (!this.enableDolly && !this.enableRotate) return;
                this.handleTouchMoveDollyRotate(event);
                break;
            default:
                this.state = STATE.NONE;
        }
    }

    onContextMenu = (event: Event) => {
        if (this.enabled === false) return;
        event.preventDefault();
    };

    protected addPointer(event: PointerEvent) {
        this.pointers.push(event);
    }

    protected removePointer(event: PointerEvent) {
        delete this.pointerPositions[event.pointerId];
        for (let i = 0; i < this.pointers.length; i++) {
            if (this.pointers[i].pointerId == event.pointerId) {
                this.pointers.splice(i, 1);
                return;
            }
        }
    }

    trackPointer(event: PointerEvent) {
        let position = this.pointerPositions[event.pointerId];
        if (position === undefined) {
            position = new Vector2();
            this.pointerPositions[event.pointerId] = position;
        }
        position.set(event.pageX, event.pageY);
    }

    getSecondPointerPosition(event: PointerEvent) {
        const pointer =
            event.pointerId === this.pointers[0].pointerId
                ? this.pointers[1]
                : this.pointers[0];
        return this.pointerPositions[pointer.pointerId];
    }
}
