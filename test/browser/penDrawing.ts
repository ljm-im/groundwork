import assert from "node:assert/strict";
import { type Point } from "../../src/core/design/v5.ts";
import { pathHandle } from "../../src/core/design/path.ts";
import { distance } from "../../src/core/math/geometry.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export async function checkPenDrawing(url: string): Promise<void> {
    await withCurveMap(url, "pen-node-modes", async ({ authored, boundary, click, evaluate, frame, key, open, paint, penMode, pixels, pointer, saved, screenshot, tap, tool }) => {
        const ctrl = 2;
        const triangles: [Point, Point, Point][] = [[[-43, -33], [-33, -33], [-38, -24]], [[6, -34], [17, -34], [11, -24]]];
        for (const [i, points] of triangles.entries()) {
            await tool("地件", "pen");
            assert.equal(await penMode(), "尖角");
            if (i) {
                await evaluate(() => document.querySelector<HTMLInputElement>("#terrain-search")!.focus());
                await key("s");
                assert.equal(await penMode(), "尖角");
                await evaluate(() => document.querySelector<HTMLElement>("#map")!.focus());
                await key("s");
                assert.equal(await penMode(), "自动平滑");
                await screenshot("pen-modes");
            }
            for (const point of [...points, points[0]]) await tap(point, ctrl);
            await saved();
            await paint();
            const id = (await frame()).selection!.id, nodes = boundary(await authored(), id).nodes;
            assert.equal(nodes.length, 3);
            assert(nodes.every(n => n.mode === (i ? "auto" : "corner") && !("in" in n || "out" in n)));
        }
        await open();
        await tool("地件", "pen");
        assert.equal(await penMode(), "自动平滑");
        await key("Escape");
        await click("[data-geo-node=M]");
        await click("[data-property-tab=function]");
        await click("[aria-label=添加山脊]");
        assert.equal(await penMode(), "自动平滑");
        await key("Escape");

        await tool("地件", "pen");
        const first: Point = [-27, -35], second: Point = [-13, -35];
        const camera = await frame();
        let end: Point = [0, 0];
        for (const [p, dx] of [[first, 6], [second, 10]] as const) {
            const at = pixels(camera, p);
            end = [at[0] + dx, at[1]];
            await pointer("mousePressed", at, ctrl);
            await pointer("mouseMoved", end, ctrl);
            await pointer("mouseReleased", end, ctrl);
        }
        await tap([-20, -25], ctrl);
        await key("Enter");
        await saved();
        await paint();
        const curve = boundary(await authored(), (await frame()).selection!.id);
        assert.equal(curve.nodes[0].mode, "auto");
        assert.equal(curve.nodes[0].out, undefined);
        assert.equal(curve.nodes[1].mode, "manual");
        assert(distance(pixels(camera, pathHandle(curve, 1, "out")), end) <= 1);
    });
}