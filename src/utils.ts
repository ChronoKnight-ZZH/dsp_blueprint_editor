import {
    Vector3,
    Matrix4,
    Quaternion,
    WebGLRenderer,
    PerspectiveCamera,
} from "three";
import { onMounted, onUnmounted, Ref } from "vue";

export function debugMat(m: Matrix4) {
    const trans = new Vector3();
    const rotation = new Quaternion();
    const scale = new Vector3();
    m.decompose(trans, rotation, scale);
    console.log("translation", trans);
    console.log("rotation   ", rotation);
    console.log("scale      ", scale);
}

/** 像素比上限（与 `RenderCore` 的 `DEFAULT_PIXEL_RATIO_MAX` 对齐） */
export const MAX_PIXEL_RATIO = 2;

export function attachRenderer(
    el: Ref<Element | null>,
    renderer: WebGLRenderer
) {
    let observer: ResizeObserver | null = null;

    const onResize = () => {
        const node = el.value;
        if (!node) return;
        const rect = node.getBoundingClientRect();
        // 侧栏切换的瞬间容器可能是 0 尺寸，跳过避免 three 报「尺寸为 0」
        if (rect.width <= 0 || rect.height <= 0) return;
        // 像素比上限：离屏 RT 与全屏 Pass 的显存/带宽按 DPR² 增长，4K/200%
        // 下不设上限会直接把 RT 撑到数百 MB（与库模式保持一致）。
        renderer.setPixelRatio(
            Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
        );
        renderer.setSize(rect.width, rect.height);
    };

    onMounted(() => {
        onResize();
        window.addEventListener("resize", onResize);
        // 工作台的左右侧栏 / 底部面板会改变画布容器的尺寸，而 window.resize 不会触发；
        // 用 ResizeObserver 跟随容器，展开收起侧栏后 3D 画面不会变形或留黑边
        if (typeof ResizeObserver !== "undefined") {
            observer = new ResizeObserver(onResize);
            observer.observe(el.value!);
        }
        el.value!.appendChild(renderer.domElement);
        onResize();
    });

    onUnmounted(() => {
        observer?.disconnect();
        observer = null;
        window.removeEventListener("resize", onResize);
        renderer.dispose();
    });
}

export function attachCamera(
    el: Ref<Element | null>,
    camera: PerspectiveCamera
) {
    let observer: ResizeObserver | null = null;

    const onResize = () => {
        const node = el.value;
        if (!node) return;
        const rect = node.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        camera.aspect = rect.width / rect.height;
        camera.updateProjectionMatrix();
    };

    onMounted(() => {
        onResize();
        window.addEventListener("resize", onResize);
        // 与 attachRenderer 同源：容器尺寸变化（侧栏显隐/拖拽）时同步相机宽高比
        if (typeof ResizeObserver !== "undefined") {
            observer = new ResizeObserver(onResize);
            observer.observe(el.value!);
        }
    });

    onUnmounted(() => {
        observer?.disconnect();
        observer = null;
        window.removeEventListener("resize", onResize);
    });
}

export function truth(v: boolean) {
    return v ? "✓" : "✗";
}
