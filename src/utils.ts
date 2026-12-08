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
        renderer.setPixelRatio(window.devicePixelRatio);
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
