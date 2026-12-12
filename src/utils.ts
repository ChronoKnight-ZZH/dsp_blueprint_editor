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
    const onResize = () => {
        const rect = el.value!.getBoundingClientRect();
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
        el.value!.appendChild(renderer.domElement);
    });
    onUnmounted(() => {
        window.removeEventListener("resize", onResize);
        renderer.dispose();
    });
}

export function attachCamera(
    el: Ref<Element | null>,
    camera: PerspectiveCamera
) {
    const onResize = () => {
        const rect = el.value!.getBoundingClientRect();
        camera.aspect = rect.width / rect.height;
        camera.updateProjectionMatrix();
    };
    onMounted(() => {
        onResize();
        window.addEventListener("resize", onResize);
    });
    onUnmounted(() => {
        window.removeEventListener("resize", onResize);
    });
}

export function truth(v: boolean) {
    return v ? "✓" : "✗";
}
