import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { displayReading } from "../../src/core/design/display.ts";
import { findElementBase, type Point } from "../../src/core/design/v5.ts";
import { Project } from "../../src/core/project.ts";
import { mapColors, overlay } from "../../src/render/palette.ts";
import { addLayer, fixtureRoad, openCurve, rect, syntheticDesign } from "../scenarios.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export function checkRoadEditing(url: string): Promise<void> {
    const design = syntheticDesign("ground");
    const arc = openCurve([{ p: [-20, 15] }, { p: [5, 21] }, { p: [26, 15] }], "auto");
    arc.nodes[0].bulge = .35;
    design.geometry.open = { label: "开放曲线", independent: true, curve: arc };
    design.geometry.closed = { label: "闭合曲线", independent: true, ...rect(-3, -3, 3, 3).outlines[0] };
    return withCurveMap(url, "round53-road-editing", async page => {
        const { authored, cdp, click, evaluate, frame, key, paint, penMode, pixels, pointer, saved, tap, text, undo } = page;
        const roadPanel = "[data-tab=objects]", roadTab = "[data-property-tab=road]";
        const width = "[data-parameter='elements.0.object.width']";
        const first = (): Promise<{ id: string; object: import("../../src/core/design/v5.ts").RoadObject<import("../../src/core/design/v5.ts").Expression, "authored"> }> =>
            authored().then(d => ({ id: d.elements[0].id, object: fixtureRoad(d.elements[0].object) }));
        const profile = (): Promise<string[]> => evaluate(() => [...document.querySelectorAll("[data-road-profile] .read-only-value")].map(row => row.textContent ?? ""));
        const pixel = (p: Point): Promise<number[]> => evaluate(point => {
            const map = window.curveMapProbe.editor!.map;
            const [x, y] = map.screen(point);
            return [...map.ctx.getImageData(Math.floor(x * devicePixelRatio), Math.floor(y * devicePixelRatio), 1, 1).data];
        }, p);
        async function draw(y: number): Promise<void> {
            await click(roadPanel);
            await click("#panel button[data-tip='新建物件']");
            assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".creation-menu [data-option]")].map(item => item.textContent?.trim())), ["道路", "建筑（矩形）", "建筑（钢笔）"]);
            await click(".creation-menu [data-option=road]");
            assert.equal(await penMode(), "自动平滑");
            await tap([-20, y]);
            await tap([20, y]);
            await key("Enter");
            await saved();
            await paint();
        }
        const before = await authored();
        await draw(0);
        const { id, object } = await first();
        const row = "[data-element=" + id + "]";
        assert.equal((await frame()).selection?.kind, "element");
        assert.match(await text(row), /道路 1/);
        assert.equal((await profile()).length, 4);
        assert((await profile()).every(value => value && value !== "–"));
        await undo();
        assert.deepEqual(await authored(), before);
        await click("#redo");
        await saved();
        await paint();

        const at: Point = [-9, 3], narrow = await pixel(at);
        await click(roadTab);
        await click(width + " .numeric-face");
        await key("a", 2);
        await cdp("Input.insertText", { text: "8" });
        await key("Enter");
        await saved();
        await paint();
        assert.equal((await first()).object.width, 8);
        assert.notDeepEqual(await pixel(at), narrow);

        await tap([0, -20]);
        await key("Escape");
        await paint();
        assert.equal((await frame()).selection, null);
        await tap([-9, 0]);
        assert.equal((await frame()).selectionPath?.length, 1);
        await tap([-9, 0]);
        assert.deepEqual((await frame()).selectionPath?.at(-1), { kind: "holder", group: "centerline", index: 0 });
        await tap([-9, 0]);
        assert.deepEqual((await frame()).selectionPath?.at(-1), { kind: "geometry", id: object.centerline.curve });
        assert(await evaluate(() => !!document.querySelector("[data-property-tab=geometry]")));
        await key("Escape");
        await paint();
        assert.equal((await frame()).selectionPath?.at(-1)?.kind, "holder");
        await key("Escape");
        await paint();
        assert.equal((await frame()).selectionPath?.length, 1);

        const original = (await authored()).geometry[object.centerline.curve];
        const length = (await profile())[0];
        await page.drag([-20, 0], 2);
        assert.notEqual((await profile())[0] ?? "", length);
        await undo();
        await click(row);
        await click(roadTab);
        await page.drag([-10, 2.5], 2);
        assert.deepEqual((await authored()).geometry[object.centerline.curve], original);
        const offset = (await first()).object.centerline.offset;
        assert(offset && offset[0] > 0 && offset[1] === 0);
        await undo();

        await click(row);
        await click(roadTab);
        await click("#property-content .geometry-reference");
        assert(await evaluate(() => !!document.querySelector(".reference-menu [data-option='curve:open']")));
        assert(!(await evaluate(() => document.querySelector(".reference-menu [data-option='curve:closed']"))));
        await click(".reference-menu [data-option='curve:open']");
        await saved();
        await paint();
        const designWithArc = await authored();
        assert.equal(fixtureRoad(designWithArc.elements[0].object).centerline.curve, "open");
        const expected = JSON.stringify(new Project(designWithArc).objects);
        assert.equal(await evaluate(() => JSON.stringify(window.curveMapProbe.editor!.project.objects)), expected);
        await undo();

        await click(roadPanel);
        await click(row);
        await tap([-10, 2.5], 0, "right");
        assert.equal(await text(".context-menu [data-option=copy]"), "复制道路");
        assert.equal(await text(".context-menu [data-option=delete]"), "删除道路");
        await click(".context-menu [data-option=copy]");
        await saved();
        assert.equal((await authored()).elements.length, 2);
        await key("Delete");
        await saved();
        assert.equal((await authored()).elements.length, 1);

        await click(row);
        await click("[data-tab=layers]");
        await click("input[data-layer=objects]");
        await paint();
        const selected = await pixel(at);
        await tap([35, -20]);
        assert.notDeepEqual(await pixel(at), selected);
        assert.deepEqual(await pixel(at), narrow);
        await click("[data-tab=layers]");
        await click("input[data-layer=objects]");

        await draw(14);
        assert.equal((await authored()).elements.length, 2);
        const view = await frame(), start = pixels(view, [-28, 22]), end = pixels(view, [29, -8]);
        await pointer("mousePressed", start, 8);
        await pointer("mouseMoved", end, 8);
        await pointer("mouseReleased", end, 8);
        await paint();
        assert.equal((await frame()).selectionPaths.length, 2);
        const group = await authored();
        await page.drag([-10, 2.5], 2);
        const moved = await authored();
        assert.deepEqual(moved.geometry, group.geometry);
        const offsets = moved.elements.map(element => fixtureRoad(element.object).centerline.offset);
        assert(offsets[0] && offsets[0][0] > 0);
        assert.deepEqual(offsets[0], offsets[1]);
        await undo();
        assert.equal((await frame()).selectionPaths.length, 2);
        await key("Delete");
        await saved();
        assert.deepEqual((await authored()).elements, []);
        assert.deepEqual((await authored()).geoNodes, before.geoNodes);
    }, design);
}

export function checkRoadGrading(url: string): Promise<void> {
    const design = syntheticDesign("ground"), area = rect(-43, -40, 43, 40);
    design.geoNodes.push(addLayer(design, "hill", area, { type: "slope", kind: "radial", center: [0, -8], lines: [], radius: 12, value: 22, rate: -.45 }),
        addLayer(design, "terrace", rect(-9, -6, 3, 6), { type: "flat", amount: 6 }));
    return withCurveMap(url, "round54-road-grading", async page => {
        const { authored, click, evaluate, frame, key, paint, pointer, saved, tap, undo } = page;
        const grade = "[data-road-grading]", row = "[data-base-of=road-1]", roadTab = "[data-property-tab=road]";
        const road = { kind: "element", id: "road-1" };
        const readings = (): Promise<(string | null)[]> => evaluate(() => [...document.querySelectorAll("[data-road-profile] .read-only-value")].map(el => el.textContent));
        const relief = (): Promise<number[]> => evaluate(() => {
            const { map } = window.curveMapProbe.editor!, a = map.screen([-13, 2.5]), b = map.screen([14, -2.5]);
            return Array.from(map.ctx.getImageData(Math.floor(a[0] * devicePixelRatio), Math.floor(a[1] * devicePixelRatio),
                Math.floor((b[0] - a[0]) * devicePixelRatio), Math.floor((b[1] - a[1]) * devicePixelRatio)).data);
        });
        const boundaryStroke = async (): Promise<boolean> => (await evaluate(() => window.curveMapProbe.strokes)).some(s =>
            s.width === overlay.derivedWidth && s.color === mapColors.light.derivedGeometry && s.dash.length > 0 && s.points.length > 12);
        const fields = (): ReturnType<NonNullable<Window["terrainFieldHashes"]>> => evaluate(() => window.terrainFieldHashes!());
        const toggle = async (): Promise<void> => {
            await click(grade);
            await saved();
            await paint();
        };
        const showRoad = async (): Promise<void> => {
            await click("[data-tab=objects]");
            await click("[data-element=road-1]");
            await click(roadTab);
            await paint();
        };

        const original = await fields(), originalDocument = await authored();
        await click("[data-tab=objects]");
        await click("#panel button[data-tip='新建物件']");
        await click(".creation-menu [data-option=road]");
        await tap([-24, 0]);
        await tap([26, 0]);
        await key("Enter");
        await saved();
        await paint();
        const graded = await authored(), base = findElementBase(graded, road.id)!;
        assert.deepEqual(graded.geoNodes.at(-1), base);
        assert.deepEqual((await frame()).selectionPath, [road]);
        const on = await fields(), onReadings = await readings(), onPixels = await relief();
        assert.notDeepEqual(on.fields, original.fields);
        assert(await boundaryStroke());
        assert.deepEqual(on.fields, Object.fromEntries(Object.entries(new Project(graded).terrain.fields).map(([id, { values, defined }]) => [
            id, { values: createHash("sha256").update(new Uint8Array(values.buffer)).digest("hex"),
                defined: createHash("sha256").update(defined).digest("hex") }
        ])));
        assert.equal(await evaluate(() => JSON.stringify([...window.curveMapProbe.editor!.project.terrain.roadProfiles])),
            JSON.stringify([...new Project(graded).terrain.roadProfiles]));
        await undo();
        assert.deepEqual(await authored(), originalDocument);
        await click("#redo");
        await saved();
        await showRoad();

        await toggle();
        const off = await authored(), offReadings = await readings(), offPixels = await relief();
        assert.deepEqual(off.geoNodes.at(-1), { ...base, disabled: true });
        assert.deepEqual((await fields()).fields, original.fields);
        assert.notDeepEqual(onPixels, offPixels);
        assert(!await boundaryStroke());
        assert.equal(await evaluate(() => document.querySelector("[data-parameter='elements.0.object.shoulder']") !== null), false);
        const offRoad = fixtureRoad(new Project(off).objects[0]);
        assert.deepEqual(offReadings, [displayReading(offRoad.length, .1, "m"), displayReading(offRoad.startHeight, .1, "m"),
            displayReading(offRoad.endHeight, .1, "m"), displayReading(offRoad.maxGrade! * 100, .1) + " %"]);
        assert.deepEqual(onReadings.slice(0, 3), offReadings.slice(0, 3));
        assert.notEqual(onReadings[3], offReadings[3]);
        assert.deepEqual((await frame()).selectionPath, [road]);

        await toggle();
        assert.deepEqual(await authored(), graded);
        assert.deepEqual((await fields()).fields, on.fields);
        assert(await boundaryStroke());
        await undo();
        assert.deepEqual(await authored(), off);
        assert.deepEqual((await frame()).selectionPath, [road]);
        assert(!await boundaryStroke());
        await click("#redo");
        await saved();
        await paint();
        assert.deepEqual((await fields()).fields, on.fields);

        await click("[data-tab=terrain]");
        assert.equal(await evaluate(() => document.querySelector("[data-geo-node]")?.getAttribute("data-base-of")), road.id);
        const point = await evaluate(s => {
            const rect = document.querySelector(s)!.getBoundingClientRect();
            return [rect.x + rect.width / 2, rect.y + rect.height / 2] as Point;
        }, row);
        await click("[data-geo-node=terrace]");
        await pointer("mousePressed", point, 2);
        await pointer("mouseReleased", point, 2);
        await paint();
        assert.deepEqual((await frame()).selectionPath, [{ kind: "geoNode", id: "terrace" }]);
        await pointer("mouseMoved", point, 0, "none");
        await paint();
        assert.deepEqual((await frame()).hoverPath, [road]);
        await pointer("mousePressed", point, 0, "right");
        await pointer("mouseReleased", point, 0, "right");
        await paint();
        assert.deepEqual((await frame()).selectionPath, [road]);
        assert(await evaluate(() => !!document.querySelector(".context-menu [data-option=delete]")));
        await key("Escape");
        await click(row);
        assert.deepEqual((await frame()).selectionPath, [road]);
        assert.equal(await evaluate(() => window.curveMapProbe.editor!.tab), "terrain");
        assert.equal(await evaluate(() => window.curveMapProbe.editor!.rowSelected("geoNode", "base1")), true);
        assert(await boundaryStroke());
        await evaluate(() => {
            const source = document.querySelector("[data-base-of=road-1]")!.closest("[data-stack-row]")!;
            const target = document.querySelector("[data-geo-node=hill]")!.closest("[data-stack-row]")!;
            const box = target.getBoundingClientRect(), dataTransfer = new DataTransfer();
            const move = { bubbles: true, clientX: box.left + 10, clientY: box.bottom - 2, dataTransfer };
            source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
            if (!dataTransfer.types.length) throw Error("Road base drag did not start");
            target.dispatchEvent(new DragEvent("dragover", move));
            target.dispatchEvent(new DragEvent("drop", move));
            source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
        });
        await saved();
        await paint();
        const moved = await authored();
        assert(moved.geoNodes.findIndex(n => n.id === base.id) < moved.geoNodes.findIndex(n => n.id === "hill"));
        assert.deepEqual((await frame()).selectionPath, [road]);
        await click(row);
        await key("Delete");
        await saved();
        assert.equal((await authored()).elements.length, 0);
        assert(!(await authored()).geoNodes.some(n => n.id === base.id));
    }, design);
}