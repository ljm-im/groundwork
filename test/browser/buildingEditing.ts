import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { findElementBase, type Design, type Point } from "../../src/core/design/v5.ts";
import { setElementGrading } from "../../src/core/edit/geoNodes.ts";
import { Project } from "../../src/core/project.ts";
import { mapColors, overlay } from "../../src/render/palette.ts";
import { addLayer, fixtureCurve, openCurve, rect, syntheticDesign } from "../scenarios.ts";
import { withCurveMap } from "./curveMapFixture.ts";

function slopeDesign(): Design {
    const d = syntheticDesign("ground");
    d.geoNodes.push(addLayer(d, "slope", rect(-44, -42, 44, 42),
        { type: "slope", kind: "radial", center: [0, -40], lines: [], radius: 0, value: 0, rate: .25 }));
    return d;
}

export function checkBuildingEditing(url: string): Promise<void> {
    return withCurveMap(url, "round55-building", async page => {
        const { authored, click, evaluate, frame, key, paint, pixels, pointer, saved, tap, undo } = page;
        const row = "[data-element=building-1]", grade = "[data-building-grading]", tab = "[data-property-tab=building]";
        const hashes = (): ReturnType<NonNullable<Window["terrainFieldHashes"]>> => evaluate(() => window.terrainFieldHashes!());
        const before = await authored(), original = await hashes();
        const start = async (id: string): Promise<void> => {
            await click("[data-tab=objects]");
            await click("#panel button[data-tip='新建物件']");
            await click(".creation-menu [data-option=" + id + "]");
        };
        await start("buildingRect");
        const view = await frame();
        await pointer("mousePressed", pixels(view, [-9, 4]), 2);
        await pointer("mouseMoved", pixels(view, [12, 17]), 2);
        await pointer("mouseReleased", pixels(view, [12, 17]), 2);
        await saved();
        await paint();
        const on = await authored(), building = on.elements[0], base = findElementBase(on, building.id);
        assert.equal(on.elements.length, 1);
        assert.deepEqual(on.geoNodes.slice(0, -1), before.geoNodes);
        assert.deepEqual(on.geoNodes.at(-1), base);
        assert(building.object.type === "building");
        assert.match(await page.text(row), /建筑 1/);
        const gradeOn = await hashes(), node = new Project(on);
        assert.notDeepEqual(gradeOn.fields, original.fields);
        assert.deepEqual(gradeOn.fields, Object.fromEntries(Object.entries(node.terrain.fields).map(([id, { values, defined }]) => [
            id, { values: createHash("sha256").update(new Uint8Array(values.buffer)).digest("hex"),
                defined: createHash("sha256").update(defined).digest("hex") }
        ])));
        assert.equal(await evaluate(() => JSON.stringify([...window.curveMapProbe.editor!.project.terrain.buildingGrades])),
            JSON.stringify([...node.terrain.buildingGrades]));
        const site = await evaluate(() => Array.from(document.querySelectorAll("[data-building-site] .read-only-value"), row => parseFloat(row.textContent!)));
        assert(site.length === 3 && site.every(value => value > 0), JSON.stringify(site));
        const strokes = await evaluate(() => window.curveMapProbe.pathStrokes);
        assert(strokes.some(s => s.color === mapColors.light.buildingEdge && Math.abs(s.width - 1.5) < 1e-6));

        await undo();
        assert.deepEqual(await authored(), before);
        await click("#redo");
        await saved();
        await click("[data-tab=terrain]");
        assert.match(await page.text("[data-base-of=building-1]"), /建筑底座/);
        await click("[data-base-of=building-1]");
        await click(tab);
        await click(grade);
        await saved();
        assert.deepEqual((await hashes()).fields, original.fields);
        await undo();
        assert.deepEqual((await hashes()).fields, gradeOn.fields);
        await click("#redo");
        await saved();
        assert.deepEqual((await hashes()).fields, original.fields);
        await undo();

        await click("[data-tab=objects]");
        await click(row);
        await key("Escape");
        const inside: Point = [-5, 7];
        await tap(inside);
        assert.deepEqual((await frame()).selectionPath, [{ kind: "element", id: building.id }]);
        await tap(inside);
        assert.deepEqual((await frame()).selectionPath?.at(-1), { kind: "holder", group: "outlines", index: 0 });
        await tap(inside);
        assert.deepEqual((await frame()).selectionPath?.at(-1), { kind: "geometry", id: building.object.outlines[0].curve });
        await click(row);
        await page.drag(inside, 2);
        const moved = (await authored()).elements[0].object;
        assert(moved.type === "building" && (moved.outlines[0].offset?.[0] ?? 0) > 0);
        assert.notDeepEqual((await hashes()).fields, gradeOn.fields);

        await start("buildingPen");
        await tap([17, 3], 2);
        await tap([24, 3], 2);
        await tap([23, 12], 2);
        await key("Enter");
        await saved();
        assert.equal((await authored()).elements.length, 2);
    }, slopeDesign());
}

export function checkRoadProfilePlot(url: string): Promise<void> {
    const design = slopeDesign();
    const line = fixtureCurve(design, { curve: openCurve([{ p: [-27, -18] }, { p: [-4, -14] }, { p: [24.5, -15] }], "corner") });
    assert("curve" in line);
    design.elements.push({ id: "road-1", label: "坡上道路", object: { type: "road", centerline: line, width: 5 } });
    setElementGrading(design, "road-1", true);
    return withCurveMap(url, "round55-road-profile", async page => {
        const { cdp, click, evaluate, frame, key, paint, pixels, pointer, saved, text, wait } = page;
        const canvas = "[data-road-profile-plot]";
        await click("[data-tab=objects]");
        await click("[data-element=road-1]");
        assert(await evaluate(() => document.querySelector("[data-bottom-tab=sections]")?.classList.contains("current")));
        await click("[data-bottom-tab=profiles]");
        await wait(() => document.querySelector("[data-road-profile-plot]") && window.curveMapProbe.ticks.length > 0);
        assert.equal(await text(".bottom-tabs small"), "高度 / m");
        assert.match(await text(".profile-title"), /坡上道路\s*设计路面\s*整平前地面/);
        const plot = await evaluate((): Point => {
            const box = document.querySelector("[data-road-profile-plot]")!.getBoundingClientRect();
            return [box.left + box.width * .55, box.top + box.height / 2];
        });
        const move = async (at: Point): Promise<void> => {
            await pointer("mouseMoved", at, 0, "none");
            await paint();
        };
        const source = (): Promise<"plot" | "map" | undefined> => evaluate(() => window.curveMapProbe.editor!.profileReading?.source);
        const hasGrade = (): Promise<boolean> => evaluate(() => window.curveMapProbe.ticks.some(tick => / m -?\d+\.\d%$/.test(tick.text)));
        await move(plot);
        await wait(() => window.curveMapProbe.editor!.profileReading?.source === "plot");
        assert.equal(await source(), "plot");
        assert(await hasGrade());
        const cross = (await evaluate(() => window.curveMapProbe.strokes)).find(s =>
            s.color === mapColors.light.derivedGeometry && s.width === overlay.derivedWidth && !s.dash.length && s.points.length === 4);
        assert(cross);
        await move(pixels(await frame(), [-12.5, -15.5]));
        await wait(() => window.curveMapProbe.editor!.profileReading?.source === "map");
        assert.equal(await source(), "map");
        assert(await hasGrade());

        const [x, y] = plot;
        await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: -390 });
        await paint();
        assert(await evaluate(() => window.curveMapProbe.editor!.profileRanges.has("road-1")));
        await evaluate(() => document.querySelector("[data-road-profile-plot]")!.dispatchEvent(new MouseEvent("dblclick")));
        await paint();
        assert(await evaluate(() => !window.curveMapProbe.editor!.profileRanges.has("road-1")));
        await click("[data-property-tab=road]");
        await click("[data-road-grading]");
        await saved();
        assert.equal(await text(".profile-legend"), "");
        assert(await evaluate(s => !!document.querySelector(s), canvas));
        await click("[data-element=road-1]");
        await key("Escape");
        await paint();
        assert.equal(await text("#plots .list-empty"), "选中一条道路后在这里显示纵断面");
    }, design);
}