import assert from "node:assert/strict";
import { type Point } from "../../src/core/design/v5.ts";
import { type SelectionPath } from "../../src/core/edit/selection.ts";
import { addLayer, fixtureMark, rect, syntheticDesign } from "../scenarios.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export async function checkSelectionGroups(url: string): Promise<void> {
    const design = syntheticDesign();
    design.geoNodes.push(addLayer(design, "A", rect(-15, -10, 9, 15), { type: "flat", amount: 1 }),
        addLayer(design, "B", rect(-2, -6, 22, 18), { type: "flat", amount: 2 }));
    design.marks.push(
        fixtureMark(design, { id: "X", label: "X", kind: "text", follow: "screen", point: [110, 80] }),
        fixtureMark(design, { id: "Y", label: "Y", kind: "text", follow: "screen", point: [180, 80] }),
        fixtureMark(design, { id: "R", label: "R", kind: "scale", follow: "screen", point: [80, 140] })
    );
    await withCurveMap(url, "round51-selection-groups", async page => {
        const { authored, boundary, cdp, click, drag, evaluate, frame, key, paint, pixels, pointer, saved, screenshot, tap, tapLayer, text } = page;
        const a: Point = [-9, 7], b: Point = [17, 7], overlap: Point = [4, 7], aNode: Point = [-15, -10], bNode: Point = [22, 18];
        const title = "#properties .property-title h2", items = "[data-selection-item]";
        const menu = ".context-menu:popover-open", group = menu + " .menu-group";
        const paths = async (): Promise<readonly SelectionPath[]> => (await frame()).selectionPaths;
        const ids = async (): Promise<string[]> => (await paths()).map(([root]) => root.id);
        const row = (id: string): string => "[data-geo-node=" + id + "]";
        const menuNames = (): Promise<string[]> => evaluate(s => [...document.querySelectorAll(s + " button")].map(el => el.textContent!.trim()), menu);
        const pressRow = async (selector: string, modifiers = 0, button = "left"): Promise<void> => {
            const at = await evaluate(s => {
                const box = document.querySelector(s)!.getBoundingClientRect();
                return [box.left + box.width / 2, box.top + box.height / 2] as Point;
            }, selector);
            await pointer("mousePressed", at, modifiers, button);
            await pointer("mouseReleased", at, modifiers, button);
            await paint();
        };

        await tap(b);
        assert.deepEqual(await ids(), ["B"]);
        await pointer("mouseMoved", pixels(await frame(), a), 0, "none");
        await paint();
        await pointer("mouseMoved", pixels(await frame(), overlap), 0, "none");
        await paint();
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "holder");
        await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Shift", code: "ShiftLeft", modifiers: 8, windowsVirtualKeyCode: 16 });
        await paint();
        assert.deepEqual((await frame()).hoverPath, [{ kind: "geoNode", id: "B" }]);
        await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft", modifiers: 0, windowsVirtualKeyCode: 16 });
        await paint();
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "holder");
        await tap(overlap, 9);
        assert.deepEqual(await ids(), ["B", "A"]);
        assert.equal(await text(title), "2 个地件");
        assert.deepEqual(await evaluate(s => [...document.querySelectorAll(s)].map(item => item.textContent!.trim()), items), ["B", "A"]);
        assert.equal(await evaluate(() => document.querySelectorAll("#properties [data-property-tab]").length), 0);
        await screenshot("round51-selection-inspector");
        await tap(a, 8);
        assert.deepEqual(await ids(), ["B"]);
        await tap(a, 8);
        assert.deepEqual(await ids(), ["B", "A"]);
        await tap(a);
        assert.deepEqual(await paths(), [[{ kind: "geoNode", id: "A" }]]);

        await pressRow(row("B"), 2);
        assert.deepEqual(await ids(), ["A", "B"]);
        for (const id of ["A", "B"]) assert.equal(await evaluate(s => document.querySelector(s)?.getAttribute("aria-pressed"), row(id)), "true");
        await pressRow(row("B"), 0, "right");
        assert.deepEqual(await menuNames(), ["复制 2 个地件", "禁用 2 个地件", "删除 2 个地件"]);
        await key("Escape");
        await tap(a, 0, "right");
        assert.equal(await evaluate(s => document.querySelector(s)?.getAttribute("aria-label"), group), "2 个地件");
        assert.deepEqual(await menuNames(), ["复制 2 个地件", "禁用 2 个地件", "删除 2 个地件"]);
        await screenshot("round51-selection-context-menu");
        await key("Escape");
        await evaluate(() => {
            const row = document.querySelector("[data-stack-row='n:A']")!;
            const dataTransfer = new DataTransfer();
            row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
            row.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
        });
        await paint();
        assert.deepEqual(await ids(), ["A"]);
        await pressRow(row("B"), 8);
        const before = await authored(), scale = (await frame()).scale;
        await drag(a, 2, async () => {
            assert.deepEqual(await evaluate(() => [...window.curveMapProbe.editor!.dragPreview!.nodes.keys()].sort()), ["A", "B"]);
        });
        const after = await authored();
        for (const id of ["A", "B"]) {
            const dx = boundary(after, id).nodes[0].p[0] - boundary(before, id).nodes[0].p[0];
            assert(Math.abs(dx - 30 / scale) < 1e-8);
        }
        assert.deepEqual(await ids(), ["A", "B"]);
        await page.undo();
        await click(`#properties button[aria-label="复制 2 个地件"]`);
        await saved();
        await paint();
        const copied = await ids();
        assert.equal(copied.length, 2);
        assert(copied.every(id => id !== "A" && id !== "B"));
        await key("Delete");
        await saved();
        await paint();
        assert.deepEqual(await paths(), []);
        assert((await authored()).geoNodes.every(node => !copied.includes(node.id)));
        await page.undo();
        assert.deepEqual(await ids(), copied);
        await page.undo();

        await click("[data-tab=layers]");
        await click("input[data-layer=geoNodes]");
        await click("[data-tab=terrain]");
        await click(row("A"));
        await tapLayer(aNode, "vertex", "A");
        await tap(bNode, 8);
        assert.equal(await text(title), "2 个节点");
        const vertices = await paths();
        await tap([30, 28], 8);
        assert.deepEqual(await paths(), vertices);
        const nodeScale = (await frame()).scale;
        await drag(aNode, 2, async () => {
            assert.equal(await evaluate(() => window.curveMapProbe.editor!.dragPreview?.geometries.size), 2);
        });
        const moved = await authored();
        for (const [id, index] of [["A", 0], ["B", 2]] as const)
            assert(Math.abs(boundary(moved, id).nodes[index].p[0] - boundary(before, id).nodes[index].p[0] - 30 / nodeScale) < 1e-8);
        await page.undo();
        await key("Escape");
        await paint();
        assert.deepEqual(await paths(), vertices.map(path => path.slice(0, -1)));
        assert.equal(await text(title), "2 个曲线");
        await click(items);
        await paint();
        assert.equal((await paths()).length, 1);

        await click("[data-tab=marks]");
        await click("[data-mark=X]");
        await pressRow("[data-mark=Y]", 8);
        assert.equal(await text(title), "2 个文字标记");
        await pressRow("[data-mark=R]", 8);
        assert.deepEqual(await ids(), ["X", "Y"]);

        await click("[data-tab=inputs]");
        await click("[data-select-input=seed]");
        await pressRow("[data-select-input=A]", 8);
        assert.equal(await text(title), "2 个数值变量");
        assert.equal(await evaluate(() => document.querySelector("#properties [data-action=delete]")), null);
        await key("Delete");
        await paint();
        assert.deepEqual(await ids(), ["seed", "A"]);
    }, design);
}