import * as fs from "fs";
import * as path from "path";

import { fromStr, BlueprintData } from "@/blueprint/parser";
import { CommandQueue } from "@/render/command";
import { RemoveBuildingCommand } from "@/blueprint/removeBuilding";

/**
 * 增量渲染的版本号分发（全局刷新优化 P1）。
 *
 * - 删除类命令产生 `RenderDelta`：递增 `deltaVersion`，不触发整场重建；
 * - 撤销/重做无法安全复用增量：递增 `sceneVersion`；
 * - `batch()` 内多条命令只发一次通知。
 */
function load(file: string): BlueprintData {
    const raw = fs
        .readFileSync(path.resolve(__dirname, "../blueprint/fixtures", file))
        .toString()
        .trim();
    return fromStr(raw);
}

describe("CommandQueue · 增量渲染版本号", () => {
    it("删除命令产生 delta：递增 deltaVersion，不递增 sceneVersion", () => {
        const data = load("starting_base_01029.txt");
        const q = new CommandQueue(data);
        const scene0 = q.sceneVersion.value;
        const delta0 = q.deltaVersion.value;

        q.push(new RemoveBuildingCommand(0, data));

        expect(q.deltaVersion.value).toBeGreaterThan(delta0);
        expect(q.sceneVersion.value).toBe(scene0);

        const deltas = q.consumeRenderDeltas();
        expect(deltas).toHaveLength(1);
        expect(deltas[0].removed).toEqual([0]);
        expect(deltas[0].removedBuildings).toHaveLength(1);
        // 消费后清空，避免跨帧重复应用
        expect(q.consumeRenderDeltas()).toHaveLength(0);
    });

    it("撤销走整场重建：递增 sceneVersion 并清空待应用 delta", () => {
        const data = load("starting_base_01029.txt");
        const q = new CommandQueue(data);

        q.push(new RemoveBuildingCommand(0, data));
        q.consumeRenderDeltas();
        const scene0 = q.sceneVersion.value;

        q.undo();

        expect(q.sceneVersion.value).toBeGreaterThan(scene0);
        expect(q.consumeRenderDeltas()).toHaveLength(0);
    });

    it("batch 内多条增量命令只通知一次", () => {
        const data = load("starting_base_01029.txt");
        const q = new CommandQueue(data);
        const scene0 = q.sceneVersion.value;
        const delta0 = q.deltaVersion.value;

        q.batch(() => {
            q.push(new RemoveBuildingCommand(0, data));
            // 第二条删除的 index 已因上一条命令前移，取当前数组首项即可
            q.push(new RemoveBuildingCommand(0, data));
        });

        expect(q.sceneVersion.value).toBe(scene0);
        expect(q.deltaVersion.value).toBe(delta0 + 1);
        expect(q.consumeRenderDeltas()).toHaveLength(2);
    });
});
