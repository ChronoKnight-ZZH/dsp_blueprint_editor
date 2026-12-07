/**
 * 渲染器初始化配置。
 *
 * 生产期关闭 three 的逐 program 自检（`renderer.debug.checkShaderErrors`）：
 * 该自检在 `WebGLProgram.onFirstUse()` 里同步拉 `getProgramInfoLog`，是**强制 link
 * 完成的屏障**（ANGLE/D3D11 下编译等待全部堆在这里）。实测冷启动单个 program 可达
 * 数百毫秒，而它只在开发期有诊断价值。
 *
 * 注意：它**不减少驱动编译量**，只是把同步屏障与 X4000 日志去掉；真正的解是
 * `src/render/precompile.ts` 的「先编译、就绪再换场」。两者要一起用。
 */

/** 只需要这个最小形状，便于编辑器、库模式与测试 stub 共用 */
export interface ShaderDebugConfigurable {
    debug?: { checkShaderErrors: boolean };
}

export function configureRenderer(renderer: ShaderDebugConfigurable): void {
    // 单测注入的 stub 可能没有 debug（见 RenderCoreOptions.createRenderer）
    if (renderer.debug === undefined) return;
    renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
}