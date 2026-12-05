import assert from "node:assert/strict";
import { type Point } from "../../src/core/design/v5.ts";
import { type SelectionPath } from "../../src/core/edit/selection.ts";
import { type SelectionBox } from "../../src/render/map.ts";
import { mapColors, type Theme } from "../../src/render/palette.ts";
import { addLayer, rect, syntheticDesign } from "../scenarios.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export function checkBoxSelection(url: string): Promise<void> {
    const design = syntheticDesign("ground"), flat = { type: "flat", amount: 1 } as const;
    design.geoNodes.push(addLayer(design, "A", rect(-30, -13, -13, 7), flat), addLayer(design, "B", rect(5, -14, 22, 12), flat));
    return withCurveMap(url, "round52-box-selection", async page => {
        const { authored, cdp, click, drag, evaluate, frame, key, paint, pixels, pointer, screenshot, tap, tapLayer, wait } = page;
        const paths = async (): Promise<readonly SelectionPath[]> => (await frame()).selectionPaths;
        const ids = async (): Promise<string[]> => (await paths()).map(([root]) => root.id);
        const preview = (): Promise<SelectionBox | undefined> => evaluate(() => window.curveMapProbe.editor!.selectionBox);
        const index = (): Promise<number> => evaluate(() => window.curveMapProbe.editor!.history.index);
        const from: Point = [1, 17], to: Point = [26, -17], insideA: Point = [-21, 0], insideB: Point = [14, 1];
        async function beginBox(start: Point, end: Point, moveModifiers = 8): Promise<Point> {
            const view = await frame(), at = pixels(view, start), target = pixels(view, end);
            await pointer("mousePressed", at, 8);
            await pointer("mouseMoved", target, moveModifiers);
            await paint();
            return target;
        }
        async function releaseBox(target: Point, modifiers = 8): Promise<void> {
            await pointer("mouseReleased", target, modifiers);
            await paint();
            assert.equal(await preview(), undefined);
        }

        const source = await authored();
        await releaseBox(await beginBox(from, to));
        assert.deepEqual(await ids(), ["B"]);
        assert.equal(await index(), 1);
        assert.deepEqual(await authored(), source);
        await page.undo();
        assert.deepEqual(await ids(), []);

        await tap(insideA);
        await evaluate(() => window.curveMapProbe.editor!.toast = null);
        for (const theme of ["light", "dark"] as const satisfies readonly Theme[]) {
            await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
            await wait(theme => document.documentElement.dataset.theme === theme, theme);
            const end = await beginBox(from, to);
            assert.deepEqual(await ids(), ["A"]);
            assert.deepEqual((await preview())?.paths, [[{ kind: "geoNode", id: "B" }]]);
            const strokes = await evaluate(() => window.curveMapProbe.pathStrokes);
            assert(strokes.some(stroke => stroke.color === mapColors[theme].accent && stroke.alpha === .3));
            assert(strokes.some(stroke => stroke.color === mapColors[theme].accent && stroke.alpha === 1));
            await screenshot("round52-box-selection-" + theme);
            if (theme === "light") {
                await key("Escape", 8);
                await releaseBox(end);
                assert.deepEqual(await ids(), ["A"]);
                assert.equal(await index(), 0);
            }
            else await releaseBox(end);
        }
        assert.deepEqual(await ids(), ["A", "B"]);
        assert.equal(await index(), 1);
        await page.undo();
        assert.deepEqual(await ids(), ["A"]);
        await click("#redo");
        await paint();
        assert.deepEqual(await ids(), ["A", "B"]);
        await releaseBox(await beginBox(from, to));
        assert.deepEqual(await ids(), ["A", "B"]);
        assert.equal(await index(), 1);

        await drag(insideA, 8, async () => {
            assert.equal(await preview(), undefined);
            assert.deepEqual(await evaluate(() => [...window.curveMapProbe.editor!.dragPreview!.nodes.keys()].sort()), ["A", "B"]);
        });
        assert.deepEqual(await ids(), ["A", "B"]);
        assert.notDeepEqual(await authored(), source);
        await page.undo();
        assert.deepEqual(await authored(), source);

        await click("[data-geo-node=A]");
        const [x, y] = pixels(await frame(), insideB);
        await pointer("mousePressed", [x, y], 8);
        await pointer("mouseMoved", [x + 2, y], 8);
        await releaseBox([x + 2, y]);
        assert.deepEqual(await ids(), ["A", "B"]);
        await page.undo();
        assert.deepEqual(await ids(), ["A"]);

        await click("[data-tab=layers]");
        await click("input[data-layer=geoNodes]");
        await click("[data-tab=terrain]");
        await tapLayer([-30, -13], "vertex", "A");
        const vertex = (await paths())[0];
        assert.equal(vertex.at(-1)?.kind, "vertex");
        const end = await beginBox([18, 16], [26, 8], 0);
        assert.deepEqual(await paths(), [vertex]);
        assert.deepEqual((await preview())?.paths.map(path => [path[0].id, path.at(-1)]), [["B", { kind: "vertex", nodeId: "2" }]]);
        await releaseBox(end, 0);
        assert.deepEqual(await ids(), ["A", "B"]);
        assert.deepEqual((await paths()).map(path => path.at(-1)?.kind), ["vertex", "vertex"]);
    }, design);
}