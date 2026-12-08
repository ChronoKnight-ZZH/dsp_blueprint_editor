import { createParseQueue } from "@/models/parseQueue";

describe("createParseQueue", () => {
    it("串行执行：前一个完成后才开始下一个", async () => {
        const order: string[] = [];
        let active = 0;
        let maxActive = 0;
        const enqueue = createParseQueue({ yieldToMain: async () => {} });

        const task = (name: string, ms: number) => async () => {
            active++;
            maxActive = Math.max(maxActive, active);
            order.push(`start:${name}`);
            await new Promise((resolve) => setTimeout(resolve, ms));
            order.push(`end:${name}`);
            active--;
            return name;
        };

        const results = await Promise.all([
            enqueue(task("a", 5)),
            enqueue(task("b", 1)),
            enqueue(task("c", 1)),
        ]);

        expect(maxActive).toBe(1);
        expect(order).toEqual([
            "start:a",
            "end:a",
            "start:b",
            "end:b",
            "start:c",
            "end:c",
        ]);
        expect(results).toEqual(["a", "b", "c"]);
    });

    it("每个任务执行前都让出一次主线程", async () => {
        let yields = 0;
        const enqueue = createParseQueue({
            yieldToMain: async () => {
                yields++;
            },
        });

        await enqueue(() => 1);
        await enqueue(() => 2);

        expect(yields).toBe(2);
    });

    it("单个任务抛错不会卡住后续任务", async () => {
        const enqueue = createParseQueue({ yieldToMain: async () => {} });

        await expect(
            enqueue(() => {
                throw new Error("boom");
            })
        ).rejects.toThrow("boom");
        await expect(enqueue(() => "ok")).resolves.toBe("ok");
    });
});