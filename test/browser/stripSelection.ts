import assert from "node:assert/strict";
import { type TerrainNode, type Point } from "../../src/core/design/v5.ts";
import { type StripHit } from "../../src/core/edit/types.ts";
import { distance } from "../../src/core/math/geometry.ts";
import { shapePath } from "../../src/core/edit/paths.ts";
import { Project } from "../../src/core/project.ts";
import { mapColors } from "../../src/render/palette.ts";
import { terrainNode, addLayer, rect, syntheticDesign } from "../scenarios.ts";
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
                for (let k = 0; k < data.length; k += 4) if ([34, 102, 89].every((channel, i) => Math.abs(data[k + i] - channel) <= 1)) return true;
                return false;
            }, screen);
        }
        async function assertStrip(along: string, within?: string): Promise<void> {
            const doc = await authored();
            const node = doc.geoNodes.find(n => "construction" in n && n.construction.type === "strip")!;
            assert("construction" in node && node.construction.type === "strip");
            assert.equal(node.construction.along, along);
            assert.equal(node.construction.within, within);
            assert.equal(node.construction.outline, undefined);
            assert.equal(node.construction.range, undefined);
            const spine = new Project(doc).terrain.regions.get(node.id)?.shape.spine ?? [];
            assert(spine.length > 0);
            if (within) {
                assert(spine.every(({ a, b }) => [a, b].every(([x, y]) => x >= -36 && x <= 18 && y >= -18 && y <= 16)));
                assert(spine.some(({ a, b }) => a[1] === -12 && b[1] === -12));
            }
            else {
                assert.equal(spine.length, 4);
                assert.equal(spine.reduce((sum, edge) => sum + distance(edge.a, edge.b), 0), 176);
            }
        }
        console.log("whole strips, selection colors and Alt cycling");
        await stripTool();
        assert.equal(await text(status + " span"), "单击要沿的地件");
        assert.deepEqual((await hintActions()).slice(0, -2), ["单击要沿的地件", "选下面的地件", "取消"]);
        await tap(await at([0, 6]), 1);
        assert.equal(await text(status + " span"), "沿“台地 A”，回车确认");
        assert.deepEqual((await hintActions()).slice(0, -2),
            ["再次单击只沿一条轮廓", "单击另一个地件限定在它以内", "单击节点只取一段", "撤销", "确认", "取消"]);
        await key("Enter");
        await saved();
        await assertStrip("A");
        await undo();
        await stripTool();
        await tap(await at([-27, 7]));
        await tap(await at([0, 6]));
        assert.equal(await text(status + " span"), "沿“台地 B”，限定在“台地 A”以内，回车确认");
        await paint();
        await screenshot("strip-two-sources");
        assert(await selectedPixels([-36, 1]));
        assert(await selectedPixels([32, 1]));
        await key("Enter");
        await saved();
        await assertStrip("B", "A");
        await undo();
        await stripTool();
        await tap(await at([0, 6]));
        await tap(await at([0, 6]), 1);
        assert.equal(await text(status + " span"), "沿“台地 B”，限定在“台地 A”以内，回车确认");
        await key("Enter");
        await saved();
        await assertStrip("B", "A");
        await undo();
        await stripTool();
        await tap(await at([-27, 7]));
        await tap(await at([0, 6]), 1);
        assert.equal(await text(status + " span"), "沿“台地 A”，限定在“G”以内，回车确认");
        await key("Escape");
    });
    await checkStripOutlines(url);
    await checkStripOverlay(url);
}

async function checkStripOutlines(url: string): Promise<void> {
    const design = syntheticDesign("empty"), outer = rect(-25, -21, 25, 21), hole = rect(-12, -8, 12, 8).outlines[0];
    for (const [i, node] of hole.curve.nodes.entries()) node.id = "hole-" + i;
    outer.outlines.push(hole);
    const range = { from: "hole-1", to: "hole-2" }, widths: [number, number] = [3, 5];
    const batter = { type: "batter", grade: .4 } as const;
    design.geoNodes.push(
        addLayer(design, "G", rect(-48, -34, 48, 34), { type: "ground", value: 4 }),
        addLayer(design, "C", rect(6, -10, 36, 10), { type: "flat", amount: 3 }),
        addLayer(design, "A", outer, { type: "flat", amount: 5 }),
        addLayer(design, "B", { type: "strip", along: "A", outline: 1, range, within: "C", widths }, batter),
        addLayer(design, "Q", { type: "strip", along: "B", widths: [1, 1] }, { type: "blend" })
    );
    await withCurveMap(url, "strip-outlines", async ({ authored, click, evaluate, frame, key, paint, pixels, pointer, saved, screenshot, tap, text, tool, undo, wait }) => {
        const status = ".drawing-status", pen = "button[aria-label=选取所沿的边]", from: Point = [12, -8], to: Point = [12, 8];
        const readState = (): Promise<readonly [string | null, number | null, string | null, string[]] | null> => evaluate(() => {
            const strip = window.curveMapProbe.editor!.geoDraft?.strip;
            return strip ? [strip.along ?? null, strip.outline ?? null, strip.within ?? null, [...strip.anchors]] as const : null;
        });
        const history = (): Promise<{ index: number; states: number }> => evaluate(() => ({
            index: window.curveMapProbe.editor!.history.index,
            states: window.curveMapProbe.editor!.history.states.length
        }));
        const hovered = (): Promise<StripHit | undefined> => evaluate(() => {
            const hit = window.curveMapProbe.editor!.geoDraft?.strip?.hovered;
            return hit && { ...hit };
        });
        const readStrip = async (): Promise<TerrainNode> => terrainNode((await authored()).geoNodes.find(n => n.id === "B")!);
        async function region(id: string): Promise<void> {
            await click("[data-geo-node=" + id + "]");
            await click("[data-property-tab=region]");
        }
        async function move(p: Point): Promise<void> {
            await pointer("mouseMoved", pixels(await frame(), p), 0, "none");
            await paint();
        }
        async function option(label: string, id: string, menu = "choices"): Promise<void> {
            await click("button[aria-label=" + label + "]");
            await click("." + menu + "[aria-label=" + label + "] [data-option=" + JSON.stringify(id) + "]");
            await saved();
        }

        await tool("地件", "strip");
        await move([-18, 0]);
        assert.deepEqual(await hovered(), { kind: "geo", id: "A" });
        await tap([-18, 0]);
        await move([0, 8.2]);
        assert.deepEqual(await hovered(), { kind: "outline", id: "A", outline: 1 });
        await move([0, 0]);
        assert.deepEqual(await hovered(), { kind: "outline", id: "A", outline: 1 });
        await tap([0, 0]);
        assert.equal(await text(status + " span"), "沿“A”的轮廓 2，回车确认");
        assert.equal(await evaluate(() => [...document.querySelectorAll("[data-mode-hint-details] li")]
            .find(item => item.querySelector("kbd")?.textContent === "Tab")?.querySelector(".hint-text")?.textContent), "交换方向");
        await tap([30, 0]);
        assert.equal(await text(status + " span"), "沿“A”的轮廓 2，限定在“C”以内，回车确认");
        await move(from);
        assert.deepEqual(await hovered(), { kind: "node", id: "A", outline: 1, nodeId: "hole-1" });
        await tap(from);
        await key("Enter");
        assert.deepEqual(await readState(), ["A", 1, "C", ["hole-1"]]);
        await tap(from, 0, "left", 2);
        assert.deepEqual(await readState(), ["A", 1, "C", []]);
        await screenshot("strip-whole-hole");
        await tap(from);
        await tap(to);
        await key("Tab");
        assert.deepEqual(await readState(), ["A", 1, "C", ["hole-2", "hole-1"]]);
        for (const next of [["A", 1, "C", ["hole-2"]], ["A", 1, "C", []], ["A", 1, null, []],
            ["A", null, null, []], [null, null, null, []]]) {
            await key("Backspace");
            assert.deepEqual(await readState(), next);
        }
        await key("Escape");

        await region("Q");
        assert.equal(await text("button[aria-label=沿] span"), "B");
        assert.equal(await text("button[aria-label=限定在] span"), "不限定");
        assert(await evaluate(() => !document.querySelector("#property-content [aria-label=轮廓], #property-content [aria-label=范围]")));

        await region("B");
        assert.equal(await text("button[aria-label=沿] span"), "A");
        assert.equal(await text("button[aria-label=轮廓] span"), "轮廓 2");
        assert.equal(await text("[role=textbox][aria-label=范围]"), "从节点 2 到节点 3");
        assert.equal(await text("button[aria-label=限定在] span"), "C");
        await screenshot("strip-inspector");
        await click("button[aria-label=沿]");
        assert.deepEqual(await evaluate(() => window.curveMapProbe.editor!.selectionPath),
            [{ kind: "geoNode", id: "A" }, { kind: "holder", group: "outlines", index: 1 }]);

        await region("B");
        const before = await history();
        await click(pen);
        assert(await evaluate(selector => document.querySelector(selector)?.getAttribute("aria-pressed") === "true", pen));
        assert.equal(await text(status + " strong"), "选取“B”所沿的边");
        assert.deepEqual(await readState(), ["A", 1, "C", ["hole-1", "hole-2"]]);
        await key("Enter");
        await paint();
        assert.equal(await readState(), null);
        assert.deepEqual(await history(), before);

        await tap([11, 0], 0, "right");
        assert.equal(await text(".context-menu [data-option=reselect-strip]"), "选取所沿的边");
        await click(".context-menu [data-option=reselect-strip]");
        for (const next of [["A", 1, "C", ["hole-1"]], ["A", 1, "C", []], ["A", 1, null, []],
            ["A", null, null, []], [null, null, null, []]]) {
            await key("Backspace");
            assert.deepEqual(await readState(), next);
        }
        await tap([11, 0]);
        assert.deepEqual(await readState(), ["A", null, null, []]);
        await key("Escape");
        await region("B");

        await click("button[aria-label=选择所沿的地件]");
        const menu = ".reference-menu[aria-label=选择所沿的地件]";
        assert.equal(await text(menu + " .group-name"), "地件");
        assert.deepEqual(await evaluate(selector => [...document.querySelectorAll<HTMLElement>(selector + " [data-option]")].map(el => el.dataset.option), menu), ["A", "G"]);
        await click(menu + " [data-option=G]");
        await saved();
        assert.deepEqual((await readStrip()).construction, { type: "strip", along: "G", widths });
        assert.equal(await text("button[aria-label=轮廓] span"), "全部轮廓");
        assert.equal(await text("[aria-label=范围]"), "");
        await undo();
        await region("B");

        await option("限定在", "");
        assert.deepEqual((await readStrip()).construction, { type: "strip", along: "A", outline: 1, range, widths });
        await option("轮廓", "0");
        assert.equal(await text("[role=textbox][aria-label=范围]"), "整圈");
        assert.deepEqual((await readStrip()).construction, { type: "strip", along: "A", outline: 0, widths });
        await option("轮廓", "");
        assert.equal(await text("[aria-label=范围]"), "");

        await click(pen);
        await tap(from);
        await tap(from);
        await tap([30, 0]);
        await key("Enter");
        await saved();
        const edited = await readStrip();
        assert.deepEqual(edited.construction, { type: "strip", along: "A", outline: 1, within: "C", widths });
        assert.deepEqual(edited.function, batter);

        await region("A");
        const beforeRemoval = await history();
        await click("[data-outline=hole-0] button[aria-label=删除轮廓]");
        assert.equal(await text("#remove-dialog h2"), "无法删除“轮廓 2”");
        assert.equal(await text("#affected-items button"), "“B.沿”");
        assert(await evaluate(() => !document.querySelector("#remove-dialog [value=remove]")));
        await click("#affected-items button");
        await wait(() => document.querySelector("[data-geo-node=B]")?.getAttribute("aria-pressed") === "true");
        assert.equal(await text("button[aria-label=轮廓] span"), "轮廓 2");
        assert.deepEqual(await history(), beforeRemoval);

        await region("A");
        await click("[data-outline='0'] button[aria-label=删除轮廓]");
        assert.equal(await text("#remove-dialog h2"), "删除这条轮廓？");
        await click("#remove-dialog button[value=remove]");
        await wait(index => window.curveMapProbe.editor!.history.index === index + 1, beforeRemoval.index);
        await saved();
        assert.deepEqual((await readStrip()).construction, { type: "strip", along: "A", outline: 0, within: "C", widths });
    }, design);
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
        await click("button[aria-label=选取所沿的边]");
        assert.equal(await evaluate(() => document.querySelector(".drawing-status strong")?.textContent), "选取“B”所沿的边");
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