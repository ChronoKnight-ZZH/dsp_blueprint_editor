/**
 * 模型解析串行队列。
 *
 * 背景（实测）：`GLTFLoader.parse()` 是**同步**的（JSON + 几何缓冲，KTX2 转码才在
 * worker 里）。并发上限 10 时，多个模型会在同一段时间里接连解析，实测在 468 栋的
 * 样本里形成一个 ~300 ms 的主线程长任务。
 *
 * 这里做两件事：
 * 1. **串行**：同一时刻只解析一个模型，避免多个解析叠在一起；
 * 2. **每次解析前让出主线程**：让浏览器有机会出帧（空闲回调优先，带超时兜底），
 *    把「一段 300 ms」拆成「若干段几十毫秒」。
 *
 * 队列永不被单个任务的失败打断：前一个 reject 不影响后续任务。
 */

export interface ParseQueueOptions {
    /** 让出主线程的实现；单测可注入瞬时实现 */
    yieldToMain?: () => Promise<void>;
}

/**
 * 默认让出实现：优先 `requestIdleCallback`（后台标签页会被节流，故带 200 ms 超时），
 * 没有空闲回调时退回 `setTimeout(0)`。
 */
function defaultYieldToMain(): Promise<void> {
    return new Promise<void>((resolve) => {
        const idle = (
            globalThis as {
                requestIdleCallback?: (
                    cb: () => void,
                    options?: { timeout: number }
                ) => number;
            }
        ).requestIdleCallback;
        if (typeof idle === "function") {
            idle(() => resolve(), { timeout: 200 });
            return;
        }
        setTimeout(resolve, 0);
    });
}

export type ParseQueue = <T>(task: () => T | Promise<T>) => Promise<T>;

/** 创建一个串行 + 让出主线程的任务队列 */
export function createParseQueue(
    options: ParseQueueOptions = {}
): ParseQueue {
    const yieldToMain = options.yieldToMain ?? defaultYieldToMain;
    let chain: Promise<void> = Promise.resolve();

    return function enqueue<T>(task: () => T | Promise<T>): Promise<T> {
        const run = chain.then(async () => {
            await yieldToMain();
            return task();
        });
        // 失败只影响自己：把链尾收敛成 fulfilled，后续任务照常执行
        chain = run.then(
            () => undefined,
            () => undefined
        );
        return run;
    };
}