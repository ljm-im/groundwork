import assert from "node:assert/strict";
import { type Point } from "../../src/core/design/v5.ts";
import { distance } from "../../src/core/math/geometry.ts";
import { shapePath } from "../../src/core/edit/paths.ts";
import { Project } from "../../src/core/project.ts";
import { mapColors } from "../../src/render/palette.ts";
import { addLayer, rect, syntheticDesign } from "../scenarios.ts";
import { withCurveMap, type Stroke } from "./curveMapFixture.ts";
import { withLayeredMap } from "./layeredMapFixture.ts";

export async function checkStripSelection(url: string): Promise<void> {
    await withLayeredMap(url, "strip-selection", async ({ at, authored, click, evaluate, key, paint, saved, screenshot, tap, text, undo }) => {
        const status = ".drawing-status";
        const hintActions = (): Promise<string[]> => evaluate(() => [...document.querySelectorAll("[data-mode-hint-details] .hint-text")].map(el => el.textContent));
        async function stripTool(): Promise<void> {
            await click("button[aria-label=新建地件]");
            await click(".creation-menu [data-option=strip]");
        }
        async function selectedPixels(p: Point): Promise<boolean> {
            const screen = await at(p);
            return evaluate(([x, y]) => {
                const canvas = document.querySelector<HTMLCanvasElement>("#map")!, box = canvas.getBoundingClientRect();
                const i = Math.floor((x - box.left) * canvas.width / box.width);
                const j = Math.floor((y - box.top) * canvas.height / box.height);
                const { data } = canvas.getContext("2d")!.getImageData(i - 1, j - 1, 3, 3);
                for (let k = 0; k < data.length; k += 4) if (data[k] === 34 && data[k + 1] === 102 && data[k + 2] === 89) return true;
                return false;
            }, screen);
        }
        async function assertStrip(ids: string[], common = false): Promise<void> {
            const doc = await authored();
            const node = doc.geoNodes.find(n => n.construction.type === "strip")!;
            assert(node.construction.type === "strip");
            assert.deepEqual([node.construction.along, node.construction.within].filter(id => id !== undefined), ids);
            assert.equal(node.construction.range, undefined);
            const spine = new Project(doc).terrain.regions.get(node.id)?.shape.spine ?? [];
            assert(spine.length > 0);
            if (common) {
                assert(spine.every(({ a, b }) => [a, b].every(([x, y]) => x >= -36 && x <= 18 && y >= -18 && y <= 16)));
                assert(spine.some(({ a, b }) => a[1] === -12 && b[1] === -12));
            }
            else if (ids.length === 1) {
                assert.equal(spine.length, 4);
                assert.equal(spine.reduce((sum, edge) => sum + distance(edge.a, edge.b), 0), 176);
            }
        }
        console.log("whole strips, selection colors and Alt cycling");
        await stripTool();
        assert.equal(await text(status + " span"), "单击要沿的地件");
        assert.deepEqual((await hintActions()).slice(0, -2), ["单击要沿的地件", "取消", "选被遮住的地件"]);
        await tap(await at([-27, 7]));
        assert.equal(await text(status + " span"), "沿“台地 A”，回车确认");
        assert.deepEqual((await hintActions()).slice(0, -2), ["单击另一个地件改沿公共边", "单击起止节点只取一段", "取消", "取整圈", "选被遮住的地件"]);
        await key("Enter");
        await saved();
        await assertStrip(["A"]);
        await undo();
        await stripTool();
        await tap(await at([-27, 7]));
        await tap(await at([0, 6]));
        assert.equal(await text(status + " span"), "沿“台地 A”、“台地 B”，回车确认");
        assert.deepEqual((await hintActions()).slice(0, -2), ["单击起止节点只取一段", "取整条公共边", "取消"]);
        await paint();
        assert(await selectedPixels([-36, 1]));
        assert(await selectedPixels([32, 1]));
        await screenshot("strip-two-sources");
        await key("Enter");
        await saved();
        await assertStrip(["B", "A"], true);
        await undo();
        await stripTool();
        await tap(await at([0, 6]));
        await tap(await at([0, 6]), 1);
        assert.equal(await text(status + " span"), "沿“台地 B”、“台地 A”，回车确认");
        await key("Enter");
        await saved();
        await assertStrip(["B", "A"], true);
        await undo();
        await stripTool();
        await tap(await at([-27, 7]));
        await tap(await at([0, 6]), 1);
        assert.equal(await text(status + " span"), "沿“台地 A”、“G”，回车确认");
        await key("Escape");
    });
    await checkStripOverlay(url);
}

async function checkStripOverlay(url: string): Promise<void> {
    const design = syntheticDesign("empty");
    let index = 0;
    const circle = shapePath("circle", [0, 0], [9, 0], () => String(index++));
    design.geoNodes.push(
        addLayer(design, "G", rect(-22, -18, 0, 18), { type: "ground", value: 4 }),
        addLayer(design, "A", { type: "outline", outlines: [{ curve: circle }] }, { type: "flat", amount: 2 }),
        addLayer(design, "B", { type: "strip", along: "A", widths: [2, 3] }, { type: "blend" })
    );
    await withCurveMap(url, "strip-vector", async ({ click, disk, evaluate, frame, paint, pixels, pointer, screenshot, tap, tool, wait }) => {
        const fieldTab = "[data-property-tab=function]", regionTab = "[data-property-tab=region]";
        const before = await disk();
        await click("[data-geo-node=B]");
        await click(regionTab);
        await click("button[aria-label=边]");
        assert.match(await evaluate(() => document.querySelector(".drawing-status strong")?.textContent ?? ""), /重选/);
        await click(fieldTab);
        await paint();
        assert(await evaluate(() => !document.querySelector(".drawing-status")));
        assert.equal(await disk(), before);

        await tool("地件", "pen");
        await tap([-14, 5]);
        await tap([-9, 10]);
        assert.equal(await evaluate(() => window.curveMapProbe.editor!.geoDraft?.nodes.length), 2);
        await click(regionTab);
        await paint();
        assert(await evaluate(() => !document.querySelector(".drawing-status")));
        assert.equal(await disk(), before);

        const world = await evaluate(() => {
            const { terrain } = window.curveMapProbe.editor!.mapProject;
            const edge = terrain.regions.get("B")!.shape.boundary().flat().find(({ a, b }) =>
                a[0] > terrain.grid.xMax + 4 && a[0] !== b[0] && a[1] !== b[1])!;
            return [edge.a, edge.b];
        });
        const view = await frame(), points = world.map(p => pixels(view, p, true));
        await evaluate(points => window.curveMapProbe.pathChecks = points, points);
        const samples = ([[0, 10], [0, 9]] satisfies Point[]).map(point => pixels(view, point, true));
        const pixelsAt = (): Promise<number[][]> => evaluate(points => {
            const map = window.curveMapProbe.editor!.map;
            return points.map(([x, y]) => [...map.ctx.getImageData(Math.floor(x * map.dpr), Math.floor(y * map.dpr), 1, 1).data]);
        }, samples);
        await tap([20, 15]);
        await pointer("mouseMoved", pixels(view, [20, 15]), 0, "none");
        await paint();
        const base = await pixelsAt();
        await click("[data-geo-node=B]");
        await paint();
        const boundary = (): Promise<(Omit<Stroke, "points"> & { hits?: boolean[]; }) | undefined> => evaluate(color => window.curveMapProbe.pathStrokes.find(s => s.color === color && s.hits?.every(Boolean)), mapColors.light.accent);
        assert.equal((await boundary())?.alpha, 1);
        assert.deepEqual(await pixelsAt(), base, "Selection leaves the interior and source edge pixel unchanged");
        await screenshot("round46-strip-selected");

        await tap([20, 15]);
        const row = await evaluate(() => {
            const { left, top, width, height } = document.querySelector("[data-geo-node=B]")!.getBoundingClientRect();
            return [left + width / 2, top + height / 2] as Point;
        });
        await pointer("mouseMoved", row, 0, "none");
        await wait(() => window.curveMapProbe.frame?.hovered?.id === "B");
        assert.equal((await boundary())?.alpha, .3);
        assert.deepEqual(await pixelsAt(), base, "Hover leaves the interior and source edge pixel unchanged");
        assert.deepEqual(await evaluate(() => window.curveMapProbe.editor!.hoverRefs), ["A"]);
        await screenshot("round46-strip-hover");
    }, design);
}