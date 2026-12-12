import {
    Color,
    Matrix3,
    Matrix4,
    Mesh,
    PlaneGeometry,
    ShaderMaterial,
    type BufferGeometry,
    type Camera,
} from "three";

/**
 * 星空背景（**只负责星星/星云**）。
 *
 * 大气（地平线雾带、rim、星球 limb 光环、远景雾）已全部移到
 * `planetRenderPass`：那里能读场景深度，可以把大气正确地叠在地表/建筑上。
 * 本模块只保留：
 *
 * 1. **星空**：在方向向量的 3D 网格里哈希撒星（两层不同密度），星点固定在世界
 *    空间，不随相机转动漂移；再叠一层极淡的星云噪点；
 * 2. 输出黑底 + 星点/星云（线性），由 `planetRenderPass` 与大气背景色相加。
 *
 * 实现：全屏四边形直接写 NDC，不经过相机/模型矩阵，与 FOV、宽高比无关；
 * 片元里反投影出视线方向。颜色末尾统一 `sRGBToLinear` 写入线性 RT。
 */

export interface SkyGradientOptions {
    /** 星云颜色 */
    nebula?: Color | number;
    /** 星星亮度（0 = 关掉星空） */
    starBrightness?: number;
    /** 星云强度 */
    nebulaStrength?: number;
}

const vertexShader = /* glsl */ `
varying vec2 vNdc;
void main() {
    vNdc = position.xy;
    // 直接写 NDC：不经过任何相机 / 模型矩阵，永远铺满全屏
    gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const fragmentShader = /* glsl */ `
uniform mat4 uProjectionInverse;
uniform mat3 uCameraRotation;
uniform vec3 uNebula;
uniform float uStar;
uniform float uNebulaStrength;

varying vec2 vNdc;

float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i);
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    return mix(
        mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
        mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
        f.z);
}

// 一层星：按方向向量切 3D 格子，哈希命中阈值的格子放一颗星
float starLayer(vec3 dir, float scale, float threshold, float size) {
    vec3 p = dir * scale;
    vec3 cell = floor(p);
    float h = hash13(cell);
    if (h < threshold)
        return 0.0;
    vec3 jitter = vec3(hash13(cell + 11.0), hash13(cell + 23.0), hash13(cell + 37.0)) - 0.5;
    float d = length(fract(p) - 0.5 - jitter * 0.55);
    return smoothstep(size, 0.0, d) * ((h - threshold) / max(1.0 - threshold, 0.001));
}

// 星星/星云保持“按 sRGB 直觉调好的原始值”，由 planetRenderPass 在天空分支
// 统一转成线性再编码（与旧天空 shader 的观感一致）。
void main() {
    // 反投影出视线方向（世界空间）
    vec4 farPoint = uProjectionInverse * vec4(vNdc, 1.0, 1.0);
    vec3 dir = normalize(uCameraRotation * normalize(farPoint.xyz / farPoint.w));

    vec3 color = vec3(0.0);

    // ---- 星空 ----
    float stars = starLayer(dir, 45.0, 0.965, 0.12)
                + starLayer(dir, 90.0, 0.982, 0.14) * 0.6;
    color += vec3(0.95, 0.97, 1.00) * stars * uStar;

    // ---- 星云：极淡的噪声团 ----
    float nebula = noise3(dir * 2.4) * 0.6 + noise3(dir * 5.7) * 0.4;
    float nebulaMask = max(nebula - 0.35, 0.0);
    color += uNebula * nebulaMask * nebulaMask * uNebulaStrength;

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

export interface SkyGradient {
    mesh: Mesh<BufferGeometry, ShaderMaterial>;
    dispose(): void;
}

/**
 * 创建一个铺满屏幕的星空背景。挂到 scene 上即可，无需每帧手动更新
 * （uniform 在 onBeforeRender 里从相机同步）。
 */
export function createSkyGradient(
    options: SkyGradientOptions = {}
): SkyGradient {
    const nebula = new Color(options.nebula ?? 0x2a1d4a);

    const material = new ShaderMaterial({
        uniforms: {
            uProjectionInverse: { value: new Matrix4() },
            uCameraRotation: { value: new Matrix3() },
            uNebula: { value: nebula },
            uStar: { value: options.starBrightness ?? 3.0 },
            uNebulaStrength: { value: options.nebulaStrength ?? 1.5 },
        },
        vertexShader,
        fragmentShader,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
    });

    const geometry = new PlaneGeometry(2, 2);
    const mesh = new Mesh(geometry, material);
    // 顶点着色器直接写 NDC，模型矩阵不参与；也不需要视锥裁剪
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = -1000;

    const uProjectionInverse = material.uniforms.uProjectionInverse
        .value as Matrix4;
    const uCameraRotation = material.uniforms.uCameraRotation.value as Matrix3;

    mesh.onBeforeRender = (_renderer, _scene, camera: Camera) => {
        uProjectionInverse.copy(camera.projectionMatrixInverse);
        uCameraRotation.setFromMatrix4(camera.matrixWorld);
    };

    return {
        mesh,
        dispose() {
            geometry.dispose();
            material.dispose();
        },
    };
}
