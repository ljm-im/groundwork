import assert from "node:assert/strict";
import { newGeometryName } from "../../src/app/state/defaultNames.ts";
import { type Point } from "../../src/core/design/v5.ts";
import { addGeometry } from "../../src/core/edit/geoNodes.ts";
import { addLayer, rect, syntheticDesign } from "../scenarios.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export async function checkListSelection(url: string): Promise<void> {
    const design = syntheticDesign("ground"), flat = { type: "flat", amount: 1 } as const;
    const area = rect(-10, -10, 10, 10);
    for (const id of ["A", "B", "C", "D"]) {
        const node = addLayer(design, id, area, flat);
        node.label = id === "B" ? "B 隐藏项" : id + " 可见项";
        if (id === "B") node.disabled = true;
        design.geoNodes.push(node);
    }
    const point = (x: number): string => addGeometry(design, { point: [x, x] }, newGeometryName, true);
    const first = point(1), curve = addGeometry(design, area.outlines[0], newGeometryName, true), second = point(2), last = point(3);
    const row = (id: string): string => "[data-geo-node=" + id + "]";
    const variable = (id: string): string => "[data-select-geometry=" + id + "]";
    await withCurveMap(url, "round52-list-selection", async page => {
        const { cdp, click, evaluate, frame, key, paint, pointer, saved, wait } = page;
        const ids = async (): Promise<string[]> => (await frame()).selectionPaths.map(([root]) => root.id);
        const menu = ".context-menu:popover-open";
        const toggle = (name: string): string => `#properties .property-title button[aria-label="${name}"]`;
        const disabled = async (): Promise<string[]> => (await page.authored()).geoNodes.filter(n => n.disabled).map(n => n.id);
        async function pressRow(selector: string, modifiers = 0, button = "left"): Promise<void> {
            const at = await evaluate(s => {
                const el = document.querySelector(s)!;
                el.scrollIntoView({ block: "nearest" });
                const box = el.getBoundingClientRect();
                return [box.left + box.width / 2, box.top + box.height / 2] as Point;
            }, selector);
            await pointer("mousePressed", at, modifiers, button);
            await pointer("mouseReleased", at, modifiers, button);
            await paint();
        }

        await click(row("D"));
        await pressRow(row("A"), 8);
        assert.deepEqual(await ids(), ["D", "C", "B", "A"]);
        await pressRow(row("C"), 2);
        assert.deepEqual(await ids(), ["D", "B", "A"]);
        await pressRow(row("C"), 2);
        assert.deepEqual(await ids(), ["D", "B", "A", "C"]);

        await click(row("C"));
        await pressRow(row("A"), 8);
        const selection = ["C", "B", "A"], disable = toggle("禁用 3 个地件"), enable = toggle("启用 3 个地件");
        const before = await evaluate(() => window.curveMapProbe.editor!.history.index);
        assert.deepEqual(await ids(), selection);
        assert.deepEqual(await disabled(), ["B"]);
        assert.equal(await evaluate(s => document.querySelector(s)?.getAttribute("aria-pressed"), disable), "false");
        await click(disable);
        await saved();
        await paint();
        assert.deepEqual(await disabled(), ["A", "B", "C"]);
        assert.deepEqual(await ids(), selection);
        assert.equal(await evaluate(s => document.querySelector(s)?.getAttribute("aria-pressed"), enable), "true");

        await pressRow(row("B"), 0, "right");
        assert.deepEqual(await evaluate(s => [...document.querySelectorAll(s + " button")].map(el => el.textContent!.trim()), menu),
            ["复制 3 个地件", "启用 3 个地件", "删除 3 个地件"]);
        await click(menu + " [data-option=exclude]");
        await saved();
        await paint();
        assert.deepEqual(await disabled(), []);
        assert.deepEqual(await ids(), selection);
        assert.equal(await evaluate(() => window.curveMapProbe.editor!.history.index), before + 2);
        await page.undo();
        assert.deepEqual(await disabled(), ["A", "B", "C"]);
        assert.deepEqual(await ids(), selection);
        await page.undo();
        assert.deepEqual(await disabled(), ["B"]);
        assert.deepEqual(await ids(), selection);

        await click("#terrain-search");
        await cdp("Input.insertText", { text: "可见项" });
        await wait(s => !document.querySelector(s), row("B"));
        await click(row("D"));
        await pressRow(row("A"), 8);
        assert.deepEqual(await ids(), ["D", "C", "A"]);

        await click("[data-tab=inputs]");
        await click(variable(first));
        await pressRow(variable(last), 8);
        assert.deepEqual(await ids(), [first, second, last]);
        await pressRow(variable(curve), 8);
        assert.deepEqual(await ids(), [first, second, last]);
        assert.equal(await evaluate(s => document.querySelector(s), toggle("禁用 3 个点")), null);
        await key("Escape");
        await paint();
        assert.deepEqual(await ids(), []);
        await pressRow(variable(second), 8);
        assert.deepEqual(await ids(), [second]);
    }, design, "Windows");

    await withCurveMap(url, "round52-command-selection", async ({ click, evaluate, frame, paint, pointer }) => {
        await click(row("D"));
        const at = await evaluate(s => {
            const box = document.querySelector(s)!.getBoundingClientRect();
            return [box.left + box.width / 2, box.top + box.height / 2] as Point;
        }, row("A"));
        for (const expected of [["D", "A"], ["D"]]) {
            await pointer("mousePressed", at, 4);
            await pointer("mouseReleased", at, 4);
            await paint();
            assert.deepEqual((await frame()).selectionPaths.map(([root]) => root.id), expected);
        }
    }, design, "macOS");
}