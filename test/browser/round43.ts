import assert from "node:assert/strict";
import { type Design, type Point } from "../../src/core/design/v5.ts";
import { segmentType, type SegmentType } from "../../src/core/design/path.ts";
import { setSegment } from "../../src/core/edit/paths.ts";
import { holderLayer } from "../../src/core/edit/selection.ts";
import { mapColors, overlay } from "../../src/render/palette.ts";
import { distance } from "../../src/core/math/geometry.ts";
import { terrainNode, addLayer, fixtureCurve, fixtureMark, literalCurve, openCurve, rect, syntheticDesign, withNodeSlope } from "../scenarios.ts";
import { withCurveMap, type Stroke } from "./curveMapFixture.ts";

export function checkClosedCurveMenus(url: string): Promise<void> {
    const design = syntheticDesign("ground"), region = rect(-35, -20, -9, 13), independent = rect(10, -20, 32, 13).outlines[0].curve;
    setSegment(region.outlines[0].curve, 0, "arc");
    setSegment(independent, 0, "arc");
    region.outlines.push(rect(-37, 21, -24, 34).outlines[0]);
    const node = addLayer(design, "A", region, { type: "flat", amount: 1 });
    design.geoNodes.push(node);
    design.geometry.B = { label: "闭合曲线 B", independent: true, curve: independent };
    assert(node.construction.type === "outline" && "curve" in node.construction.outlines[0]);
    const held = node.construction.outlines[0].curve;
    return withCurveMap(url, "round46-closed-curve-menus", async ({ authored, click, evaluate, frame, saved, tap, undo }) => {
        const groups = (): Promise<string[][]> => evaluate(() => [...document.querySelectorAll(".context-menu .menu-column")].map(column =>
            [...column.querySelectorAll(".group-name")].map(title => title.textContent)));
        const type = async (id: string): Promise<SegmentType | undefined> => segmentType(literalCurve(await authored(), id), 0);
        const allLines = ".context-menu [data-option=curve-line]";
        await tap([-22, -4], 0, "right");
        assert.equal((await frame()).selectionPath?.at(-1)?.kind, "geometry");
        assert.deepEqual(await groups(), [["闭合曲线"], ["轮廓 1", "区域", "地件"]]);
        assert.equal(await type(held), "arc");
        await click(allLines);
        await saved();
        assert.equal(await type(held), "line");
        await undo();
        assert.equal(await type(held), "arc");

        await click("[data-tab=layers]");
        await click("input[data-layer=geometry]");
        await click("[data-tab=inputs]");
        await tap([21, -4], 0, "right");
        assert.deepEqual((await frame()).selectionPath, [{ kind: "geometry", id: "B" }]);
        assert.deepEqual(await groups(), [["闭合曲线"], ["曲线"]]);
        assert.equal(await type("B"), "arc");
        await click(allLines);
        await saved();
        assert.equal(await type("B"), "line");
        await undo();
        assert.equal(await type("B"), "arc");
    }, design);
}

export function checkSelectionChangesRefreshHover(url: string): Promise<void> {
    const p: Point = [-30, -5];
    return withCurveMap(url, "round46-selection-hover", async ({ frame, key, pixels, pointer, saved, tap, wait }) => {
        await pointer("mouseMoved", pixels(await frame(), p), 0, "none");
        const hover = (id: string, depth: number): Promise<void> => wait(({ id, depth }) => {
            const path = window.curveMapProbe.frame?.hoverPath;
            return path?.length === depth && path[0].id === id;
        }, { id, depth });
        await hover("A", 1);
        await tap(p);
        await tap(p);
        assert.equal((await frame()).selectionPath?.at(-1)?.kind, "holder");
        await key("Escape");
        await hover("A", 2);
        assert.equal((await frame()).selectionPath?.length, 1);
        await key("Escape");
        await hover("A", 1);
        assert.equal((await frame()).selectionPath, null);
        await tap(p);
        await key("Delete");
        await saved();
        await hover("G", 1);
        await key("z", 2);
        await saved();
        await hover("A", 2);
        assert.deepEqual((await frame()).selectionPath, [{ kind: "geoNode", id: "A" }]);
    });
}

export function checkDeepMapMenus(url: string): Promise<void> {
    const face: Point = [-24, -4];
    return withCurveMap(url, "round46-deep-map-menus", async ({ click, evaluate, frame, key, tap }) => {
        await click("[data-tab=layers]");
        await click("input[data-layer=geoNodes]");
        const firstGroup = (): Promise<string | undefined> => evaluate(() => document.querySelector(".context-menu .menu-column .group-name")?.textContent);
        const assertMenu = async (point: Point, kind: string, group: string, root: string): Promise<void> => {
            await tap(point, 0, "right");
            const path = (await frame()).selectionPath;
            assert.deepEqual([path?.[0].id, path?.at(-1)?.kind], [root, kind]);
            assert.equal(await firstGroup(), group);
            await key("Escape");
        };
        for (const clicks of [0, 1, 3]) {
            for (const [point, kind, group] of [
                [[-37, -13], "vertex", "节点类型"],
                [[-29, -13], "segment", "线段类型"],
                [face, "geometry", "闭合曲线"]
            ] satisfies [Point, string, string][]) {
                await evaluate(() => window.curveMapProbe.editor!.select(null));
                for (let i = 0; i < clicks; i++) await tap(face);
                await assertMenu(point, kind, group, "A");
            }
        }
        await evaluate(() => window.curveMapProbe.editor!.select(null));
        await assertMenu([-40, 25], "vertex", "节点类型", "M");
        await evaluate(() => window.curveMapProbe.editor!.select(null));
        await assertMenu([-35, 25], "segment", "线段类型", "M");
    });
}

export function checkSelectionHierarchy(url: string): Promise<void> {
    const design = syntheticDesign(), landform = design.geoNodes[1];
    assert(landform.construction.type === "outline");
    const secondOutline = rect(1, -32, 11, -20).outlines[0];
    landform.construction.outlines.push(fixtureCurve(design, secondOutline));
    const ridge = openCurve([{ p: [-25, 16], h: 8 }, { p: [-17, 22], h: 9 }, { p: [-9, 16], h: 8 }], "corner", "ridge-");
    const replacement = addLayer(design, "B", rect(10, 7, 28, 28), { type: "flat", amount: 2 });
    replacement.outline = true;
    design.geoNodes.push(
        addLayer(design, "M", rect(-33, 6, -4, 34), { type: "mountain", ridges: [{ curve: withNodeSlope(ridge, 2) }], valleys: [], peaks: [] }),
        replacement
    );
    design.marks.push(fixtureMark(design, { id: "P", label: "标记 A", kind: "text", point: [32, -12], follow: "map" }));
    const curveId = (d: Design, id: string): string => {
        const { construction } = terrainNode(d.geoNodes.find(n => n.id === id)!);
        assert(construction.type === "outline" && "curve" in construction.outlines[0]);
        return construction.outlines[0].curve;
    };
    return withCurveMap(url, "round43", async page => {
        const { authored, click, drag, evaluate, frame, key, paint, pointer, pixels, saved, screenshot, tap, text, undo } = page;
        const p: Point = [-14, -8], away: Point = [0, 54], row = "[data-outline] > .subitem-heading";
        const curveInput = "#properties .geometry-box[aria-label=曲线]", tab = "[data-property-tab=geometry]";
        const parts = "[data-curve-node], [data-curve-segment]";
        const move = async (point: Point): Promise<void> => {
            await pointer("mouseMoved", pixels(await frame(), point), 0, "none");
            await paint();
        };
        const active = (selector: string): Promise<string | null | undefined> => evaluate(s => document.querySelector(s)?.getAttribute("aria-pressed"), selector);
        const title = (): Promise<string | undefined> => evaluate(() => document.querySelector<HTMLInputElement>(".property-title input")?.value);
        const fills = (): Promise<number[]> => evaluate(() => window.curveMapProbe.geometryFills);
        const strokes = (): Promise<Stroke[]> => evaluate(() => window.curveMapProbe.strokes);
        const hoverStroke = async (width: number): Promise<void> => {
            const lines = (await strokes()).filter(s => s.alpha === overlay.segmentHoverOpacity);
            assert.deepEqual(lines.map(s => [s.color, s.width, s.dash]), [[mapColors.light.accent, width, []]]);
        };
        const depth = async (): Promise<number> => (await frame()).selectionPath?.length ?? 0;
        const outlineId = curveId(design, "T"), outline = literalCurve(design, outlineId), vertex = outline.nodes[0].p;
        const otherVertex = secondOutline.curve.nodes[0].p;
        const dotsAt = async (point: Point): Promise<string[]> => {
            const at = pixels(await frame(), point, true);
            return (await evaluate(() => window.curveMapProbe.dots)).filter(dot => distance(dot.point, at) < .02).map(dot => dot.color);
        };
        const resetLandform = async (): Promise<void> => {
            await click("[data-geo-node=T]");
            await paint();
            assert.equal(await depth(), 1);
        };
        const accentStroke = async (): Promise<Stroke | undefined> => {
            const start = pixels(await frame(), vertex, true);
            return (await strokes()).find(s => s.color === mapColors.light.accent && s.width === 4 &&
                s.points.some(point => distance(point, start) < .02));
        };
        await click("[data-tab=layers]");
        await click("input[data-layer=issues]");
        await move(p);
        await tap(p);
        assert.equal(await title(), "T");
        assert.equal(await depth(), 1);
        assert.equal((await frame()).hoverPath, undefined);
        await move(away);
        const landformFills = await fills();
        assert.deepEqual(await dotsAt(vertex), [mapColors.light.bgPanel]);
        assert.deepEqual(await dotsAt(otherVertex), [mapColors.light.bgPanel]);
        await screenshot("round43-fix2-landform");
        await move(vertex);
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "vertex");
        assert.deepEqual(await dotsAt(vertex), [mapColors.light.bgPanel, mapColors.light.accent]);

        const dx = 30 / (await frame()).scale, [x, y] = vertex, moved: Point = [x + dx, y];
        const landformPath = (await frame()).selectionPath;
        const propertyTab = (): Promise<string | null | undefined> => evaluate(() => document.querySelector("[data-property-tab][aria-pressed=true]")?.getAttribute("data-property-tab"));
        const landformTab = await propertyTab();
        const assertLandformSelected = async (): Promise<void> => {
            assert.deepEqual((await frame()).selectionPath, landformPath);
            assert.equal(await title(), "T");
            assert.equal(await propertyTab(), landformTab);
            assert.equal(await text(parts), "");
        };
        await drag(vertex, 2, async () => {
            await assertLandformSelected();
            assert.deepEqual(await dotsAt(moved), [mapColors.light.accent]);
            await screenshot("round43-fix5-dragging-node");
        });
        await assertLandformSelected();
        const { nodes } = literalCurve(await authored(), outlineId);
        assert(distance(nodes[0].p, moved) < .02);
        assert.deepEqual(nodes.slice(1), outline.nodes.slice(1));
        await move(away);
        assert.deepEqual(await dotsAt(moved), [mapColors.light.bgPanel]);
        await screenshot("round43-fix5-landform-after-drag");
        await undo();
        await assertLandformSelected();

        await tap(vertex);
        assert.equal(await depth(), 4);
        await tap(vertex, 0, "left", 2);
        await saved();
        await paint();
        assert.equal(literalCurve(await authored(), outlineId).nodes[0].mode, "auto");
        await undo();
        await resetLandform();

        await tap([-14, -14], 0, "left", 2);
        await saved();
        await paint();
        assert.equal(literalCurve(await authored(), outlineId).nodes.length, outline.nodes.length + 1);
        assert.equal(await depth(), 4);
        await undo();
        await resetLandform();

        await tap(p);
        assert.equal(await depth(), 2);
        assert.equal(await text(row), "轮廓 1");
        assert(await evaluate(s => !!document.querySelector(s)?.parentElement?.classList.contains("selected"), row));
        assert.equal(await active(curveInput), "false");
        assert.equal(await text(parts), "");
        assert.deepEqual((await accentStroke())?.dash, []);
        assert.equal((await frame()).hoverPath, undefined);
        assert.deepEqual(await fills(), landformFills);
        await move([-13, -8]);
        assert.equal((await frame()).hoverPath, undefined);
        assert.deepEqual(await fills(), landformFills);
        await move(away);
        assert.deepEqual(await fills(), landformFills);
        assert.deepEqual(await dotsAt(vertex), [mapColors.light.bgPanel]);
        assert.deepEqual(await dotsAt(otherVertex), []);
        await screenshot("round43-outline");
        await move(p);
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "geometry");
        assert.deepEqual(await fills(), []);
        await hoverStroke(4);
        await screenshot("round43-fix4-hovered-outline-curve");
        await tap(p);
        assert.equal(await depth(), 3);
        assert.equal(await active(tab), "true");
        assert.equal(await title(), design.geometry[curveId(design, "T")].label);
        assert.deepEqual((await accentStroke())?.dash, []);
        assert.deepEqual(await fills(), [.1]);
        assert.deepEqual(await dotsAt(vertex), [mapColors.light.bgPanel]);
        await tap(p);
        assert.equal(await depth(), 3);
        await move(away);
        await screenshot("round43-closed-curve");

        await tap(vertex);
        assert.equal(await text("[data-curve-node] .subitem-label"), "节点 1");
        await move(away);
        assert.deepEqual(await fills(), [.1]);
        const start = pixels(await frame(), vertex, true);
        const curveStrokes = (await strokes()).filter(s => distance(s.points[0], start) < .02);
        assert.deepEqual(curveStrokes.map(s => [s.width, s.color, s.alpha, s.dash]), [[2, mapColors.light.accent, 1, []]]);
        await screenshot("round43-fix5-selected-node");
        await move(p);
        assert.deepEqual(await fills(), [.1]);
        await move(outline.nodes[1].p);
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "vertex");
        await tap(outline.nodes[1].p);
        assert.equal(await text("[data-curve-node] .subitem-label"), "节点 2");
        await tap(p);
        assert.equal(await depth(), 3);

        await click("[data-property-tab=function]");
        await paint();
        assert.equal(await depth(), 1);
        assert.equal(await title(), "T");
        assert.equal(await active("[data-property-tab=function]"), "true");
        assert.equal(await accentStroke(), undefined);
        await tap(p);
        await tap(p);
        assert.equal(await depth(), 3);

        await click("[data-property-tab=region]");
        await paint();
        assert.equal(await depth(), 2);
        assert.equal(await active(curveInput), "false");
        assert(await evaluate(s => !!document.querySelector(s)?.parentElement?.classList.contains("selected"), row));
        await move(p);
        assert.deepEqual(await fills(), []);
        await hoverStroke(4);
        await click(curveInput);
        const pick = ".property-title button[aria-label=选取或重画轮廓]";
        await click(pick);
        await paint();
        assert.deepEqual(await fills(), [.1]);
        await move([18, 16]);
        assert.deepEqual(await fills(), [.1]);
        await hoverStroke(4);
        await move([21, 19]);
        assert.deepEqual(await fills(), [.1]);
        await hoverStroke(4);
        await tap([21, 19]);
        await saved();
        await paint();
        const d = await authored();
        assert.equal(curveId(d, "T"), curveId(d, "B"));
        assert.equal(await title(), d.geometry[curveId(d, "B")].label);
        assert.equal(await depth(), 3);
        await key("Delete");
        assert.match(await text("#remove-dialog"), /仍在使用/);
        await click("#remove-dialog button[value=cancel]");

        const ridgeNode = ridge.nodes[0].p;
        await tap(ridgeNode);
        assert.equal(await depth(), 1);
        assert.deepEqual(await dotsAt(ridgeNode), []);
        await tap(ridgeNode);
        assert.equal(await depth(), 2);
        assert.equal(await active("#properties .geometry-box[aria-label=山脊线]"), "false");
        assert.equal(await text(parts), "");
        await move(away);
        assert.deepEqual(await dotsAt(ridgeNode), [mapColors.light.bgPanel]);
        await screenshot("round43-fix2-ridge");
        await tap(ridgeNode);
        assert.equal(await depth(), 4);
        assert.equal(await text("[data-curve-node] .part-title"), "山脊 1");
        assert.equal(await text("[data-curve-node] .subitem-label"), "节点 1");
        const height = (): Promise<number> => evaluate(point => {
            const { terrain } = window.curveMapProbe.editor!.project;
            return terrain.fields.height.values[terrain.grid.index(...point)];
        }, ridgeNode);
        const before = await height();
        await click("[data-curve-node] .parameter-row:has(.numeric-face[aria-label=高度]) button.step[aria-label^=增大]");
        await saved();
        await paint();
        assert(await height() > before);
        await evaluate(() => document.querySelector<HTMLCanvasElement>("#map")!.focus());
        for (const after of [3, 2, 1, 0]) {
            await key("Escape");
            await paint();
            assert.equal(await depth(), after);
        }

        const mark: Point = [32, -12];
        await tap(mark);
        await tap(mark);
        assert.equal((await frame()).selectionPath?.[1]?.kind, "geometry");
        const at = pixels(await frame(), mark, true);
        const handles = (await evaluate(() => window.curveMapProbe.arcStrokes))
            .filter(arc => arc.color === mapColors.light.accent && distance(arc.point, at) < .02);
        assert.deepEqual(handles.map(arc => [arc.radius, arc.width, arc.alpha]), [[overlay.handleRadius, overlay.handleOutline, 1]]);
    }, design);
}

export function checkHoverStyles(url: string): Promise<void> {
    const design = syntheticDesign("ground");
    const point: Point = [-31, 29], peak: Point = [-28, -12];
    const points: Point[] = [[-27, 14], [-18, 20], [-9, 14]];
    const open = openCurve(points.map(p => ({ p })), "corner", "open-");
    const ridge = openCurve(points.map(([x, y]) => ({ p: [x + 1, y - 19], h: 8 })), "corner", "ridge-");
    const closed = rect(12, 15, 25, 27).outlines[0].curve;
    const outline = rect(10, -19, 23, -7).outlines[0].curve;
    design.geometry.freePoint = { label: "独立点", point, independent: true };
    design.geometry.freeOpen = { label: "独立开放曲线", curve: open, independent: true };
    design.geometry.freeClosed = { label: "独立闭合曲线", curve: closed, independent: true };
    design.geoNodes.push(
        addLayer(design, "M", rect(-37, -23, -3, 5), {
            type: "mountain", ridges: [{ curve: withNodeSlope(ridge, 2) }], valleys: [],
            peaks: [{ at: peak, height: 11, radius: 8, noise: 0, scale: 1 }]
        }),
        addLayer(design, "T", rect(10, -19, 23, -7), { type: "flat", amount: 2 })
    );
    const { construction } = design.geoNodes.find(n => n.id === "T")!;
    assert(construction.type === "outline" && "curve" in construction.outlines[0]);
    const outlineId = construction.outlines[0].curve;
    return withCurveMap(url, "round43-hover-styles", async ({ click, evaluate, frame, key, paint, pixels, pointer, screenshot, tap }) => {
        const { accent, bgPanel } = mapColors.light, alpha = overlay.segmentHoverOpacity;
        const move = async (p: Point): Promise<void> => {
            await pointer("mouseMoved", pixels(await frame(), p), 0, "none");
            await paint();
        };
        const moveTo = async (selector: string): Promise<void> => {
            const target = await evaluate(selector => {
                const element = document.querySelector(selector)!;
                element.scrollIntoView({ block: "nearest" });
                const { x, y, width, height } = element.getBoundingClientRect();
                return [x + width / 2, y + height / 2] as Point;
            }, selector);
            await pointer("mouseMoved", target, 0, "none");
            await paint();
        };
        const capture = async (name: string, p: Point, width: number, height: number): Promise<void> => {
            const [x, y] = pixels(await frame(), p);
            await screenshot("round43-fix5-" + name, { x: Math.round(x - width / 2), y: Math.round(y - height / 2), width, height });
        };
        const verifyPoint = async (p: Point): Promise<void> => {
            const at = pixels(await frame(), p, true);
            const { dots, arcs } = await evaluate(() => ({ dots: window.curveMapProbe.dots, arcs: window.curveMapProbe.arcStrokes }));
            assert.deepEqual(dots.filter(dot => distance(dot.point, at) < .02).map(dot => dot.color), [bgPanel, bgPanel, accent]);
            assert.deepEqual(arcs.filter(arc => distance(arc.point, at) < .02)
                .map(arc => [arc.color, arc.radius, arc.width, arc.alpha, arc.dash]),
            Array.from({ length: 2 }, () => [accent, overlay.handleRadius, overlay.handleOutline, 1, []]));
        };
        const verifyCurve = async (start: Point, width: number, base: "solid" | "dashed" | "outline" = "solid"): Promise<void> => {
            const at = pixels(await frame(), start, true);
            const { geometryFills, strokes } = await evaluate(() => {
                const { geometryFills, strokes } = window.curveMapProbe;
                return { geometryFills, strokes };
            });
            const traces = strokes.filter(stroke => distance(stroke.points[0], at) < .02);
            const expected = base === "outline" ? [] :
                [[mapColors.light.parameterGeometry, overlay.parameterWidth, 1, base === "dashed" ? [...overlay.dash] : []]];
            assert.deepEqual(traces.map(trace => [trace.color, trace.width, trace.alpha, trace.dash]), [...expected, [accent, width, alpha, []]]);
            assert.deepEqual(geometryFills, []);
        };
        const landform = async (id: string, tab: string): Promise<void> => {
            await click("[data-tab=terrain]");
            await click("[data-geo-node=" + id + "]");
            await click("[data-property-tab=" + tab + "]");
            await paint();
        };
        const fill: Point = [18.5, 21], inside: Point = [16.5, -13];
        const pointRow = ".subitem:has([aria-label=删除山峰])", ridgeRow = ".subitem:has([aria-label=删除山脊])";
        const outlineRow = "#properties [data-outline]";
        const referenceOption = (id: string): string => ".reference-menu [data-option=" + JSON.stringify("curve:" + id) + "]";

        await click("[data-tab=layers]");
        await click("input[data-layer=geometry]");
        await click("input[data-layer=geoNodes]");
        await click("input[data-layer=issues]");
        await click("input[data-layer=contours]");
        await click("input[data-layer=grid]");
        await move(point);
        assert.deepEqual((await frame()).hoverPath, [{ kind: "geometry", id: "freePoint" }]);
        await verifyPoint(point);
        await capture("point-independent", point, 106, 90);
        await move([-22.5, 17]);
        await verifyCurve(open.nodes[0].p, 2);
        await capture("open-independent", [-18, 17], 236, 115);
        await move(fill);
        await verifyCurve(closed.nodes[0].p, 4);
        await capture("closed-independent", fill, 208, 168);

        await click("[data-tab=inputs]");
        await moveTo("[data-select-geometry=freeOpen]");
        assert.deepEqual((await frame()).hoverPath, [{ kind: "geometry", id: "freeOpen" }]);
        await verifyCurve(open.nodes[0].p, 2);
        await screenshot("round43-fix5-variable-hover");

        await landform("M", "function");
        await move(peak);
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "holder");
        await verifyPoint(peak);
        await capture("point-peak-holder", peak, 106, 90);
        await click(pointRow + " .subitem-toggle");
        await moveTo(pointRow + " .geometry-box");
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "geometry");
        await verifyPoint(peak);
        await click(ridgeRow + " .subitem-toggle");
        await moveTo(ridgeRow + " .geometry-box");
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "geometry");
        await verifyCurve(ridge.nodes[0].p, 2, "dashed");
        await capture("open-ridge", [-17, -2], 236, 115);

        await landform("T", "region");
        await moveTo(outlineRow + " .geometry-box");
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "geometry");
        await verifyCurve(outline.nodes[0].p, 4, "outline");

        await click(outlineRow + " .geometry-reference");
        await moveTo(referenceOption("freeClosed"));
        await verifyCurve(closed.nodes[0].p, 4);
        await key("Escape");
        await click(outlineRow + " .geometry-redraw");
        await move(fill);
        await verifyCurve(closed.nodes[0].p, 4);
        await key("Escape");
        await tap([0, 54]);

        await landform("M", "region");
        await click(outlineRow + " .geometry-reference");
        await moveTo(referenceOption(outlineId));
        await verifyCurve(outline.nodes[0].p, 4, "outline");
        await capture("closed-outline", inside, 208, 168);
        await key("Escape");
    }, design);
}

export function checkVisibleCurvePicker(url: string): Promise<void> {
    const design = syntheticDesign();
    const other = addLayer(design, "B", rect(-34, 8, -12, 30), { type: "flat", amount: 3 });
    other.outline = true;
    design.geoNodes.push(other);
    const free = rect(16, 14, 30, 27).outlines[0].curve;
    design.geometry.freeClosed = { label: "独立闭合曲线", curve: free, independent: true };
    return withCurveMap(url, "round43-visible-picker", async ({ authored, click, disk, evaluate, frame, key, paint, pixels, pointer, saved, screenshot, tap, text }) => {
        const pick = ".property-title button[aria-label=选取或重画轮廓]", freePoint: Point = [21, 20];
        const move = async (p: Point): Promise<void> => {
            await pointer("mouseMoved", pixels(await frame(), p), 0, "none");
            await paint();
        };
        const openOutline = async (): Promise<void> => {
            await click("[data-tab=terrain]");
            await click("[data-geo-node=T]");
            await click("[data-property-tab=region]");
            await click("#properties .geometry-box[aria-label=曲线]");
            await pointer("mouseMoved", [16, 18], 0, "none");
            await paint();
        };
        const hovered = (): Promise<string | undefined> => evaluate(() => window.curveMapProbe.editor!.geoDraft?.curve?.pick?.hovered);
        const canvasImage = (): Promise<string> => evaluate(() => document.querySelector<HTMLCanvasElement>("#map")!.toDataURL());
        const verifyHighlight = async (): Promise<void> => {
            const strokes = await evaluate(() => window.curveMapProbe.strokes);
            assert.deepEqual(strokes.filter(s => s.alpha === overlay.segmentHoverOpacity).map(s => [s.width, s.color, s.dash]),
                [[4, mapColors.light.accent, []]]);
            assert.deepEqual(await evaluate(() => window.curveMapProbe.geometryFills), [.1]);
        };

        await openOutline();
        const original = await disk();
        await click(pick);
        await move(freePoint);
        assert.equal(await hovered(), undefined);
        await tap(freePoint);
        assert.match(await text(".drawing-status strong"), /^重画“/);
        assert.equal(await evaluate(() => window.curveMapProbe.editor!.geoDraft?.nodes.length), 1);
        await key("Escape");
        assert.equal(await disk(), original);

        await click("[data-tab=layers]");
        await click("input[data-layer=geometry]");
        await openOutline();
        const before = await canvasImage();
        await screenshot("round43-fix6-before-picking");
        await click(pick);
        await paint();
        assert.match(await text(".drawing-status strong"), /^选取或重画/);
        assert.equal(await hovered(), undefined);
        assert((await canvasImage()) === before, "Entering the picker preserves the canvas pixel for pixel");
        await screenshot("round43-fix6-picking-idle");

        await move([-21, 19]);
        assert(await hovered());
        await verifyHighlight();
        await screenshot("round43-fix6-picking-hovered");

        await move(freePoint);
        assert.equal(await hovered(), "curve:freeClosed");
        await verifyHighlight();
        await tap(freePoint);
        await saved();
        await paint();
        const selected = terrainNode((await authored()).geoNodes.find(n => n.id === "T")!).construction;
        assert(selected.type === "outline" && "curve" in selected.outlines[0]);
        assert.equal(selected.outlines[0].curve, "freeClosed");
    }, design);
}

export function checkBranchHoverPause(url: string): Promise<void> {
    const design = syntheticDesign("ground");
    const ridge = openCurve([{ p: [-26, 6], h: 9 }, { p: [-12, 6], h: 8 }]);
    const mountain = addLayer(design, "M", rect(-33, -6, -6, 22), {
        type: "mountain", ridges: [{ curve: withNodeSlope(ridge, 3) }], valleys: [], peaks: []
    });
    mountain.outline = true;
    design.geoNodes.push(mountain);
    return withCurveMap(url, "round43-branch-hover", async ({ click, evaluate, frame, paint, pixels, pointer, screenshot, tap }) => {
        const face: Point = [-19, 1], edge: Point = [-19, -6], line: Point = [-19, 6];
        const root = { kind: "geoNode", id: "M" } as const;
        const outline = [root, holderLayer("outlines")], ridgePath = [root, holderLayer("ridges")];
        const move = async (p: Point): Promise<void> => {
            await pointer("mouseMoved", pixels(await frame(), p), 0, "none");
            await paint();
        };
        await move(face);
        await tap(face);
        assert.deepEqual((await frame()).selectionPath, [root]);
        assert.equal((await frame()).hoverPath, undefined);
        await move([-18, 1]);
        assert.equal((await frame()).hoverPath, undefined);

        await move(line);
        assert.deepEqual((await frame()).hoverPath, ridgePath);
        const start = pixels(await frame(), ridge.nodes[0].p, true);
        const strokes = (await evaluate(() => window.curveMapProbe.strokes)).filter(s => distance(s.points[0], start) < .02);
        assert.deepEqual(strokes.map(s => [s.width, s.color, s.alpha, s.dash]),
            [[2, mapColors.light.parameterGeometry, 1, [...overlay.dash]],
                [4, mapColors.light.accent, overlay.segmentHoverOpacity, [...overlay.dash]]]);
        await screenshot("round43-fix6-ridge-hover");

        await move(edge);
        await tap(edge);
        assert.deepEqual((await frame()).selectionPath, outline);
        await move(face);
        assert.equal((await frame()).hoverPath, undefined);
        await move(line);
        assert.deepEqual((await frame()).hoverPath, ridgePath);
        await move(face);
        assert.equal((await frame()).hoverPath?.at(-1)?.kind, "geometry");

        await tap([0, 53]);
        assert.equal((await frame()).selectionPath, null);
        await click("[data-tab=layers]");
        await click("input[data-layer=geoNodes]");
        await move(line);
        await tap(line);
        assert.deepEqual((await frame()).selectionPath, [root]);
        assert.deepEqual((await frame()).hoverPath, ridgePath);
        await move([-18, 6]);
        assert.deepEqual((await frame()).hoverPath, ridgePath);
        await move(face);
        assert.deepEqual((await frame()).hoverPath, outline);
        await move(line);
        await tap(line);
        await paint();
        assert.deepEqual((await frame()).selectionPath, ridgePath);
        assert(!(await evaluate(() => window.curveMapProbe.strokes))
            .some(stroke => distance(stroke.points[0], start) < .02 && stroke.color === mapColors.light.parameterGeometry));
    }, design);
}

export function checkMapHints(url: string): Promise<void> {
    return withCurveMap(url, "round43-map-hints", async ({ cdp, evaluate, moveOverMap, paint, pointer, screenshot, wait }) => {
        const bar = "#mode-hint", popup = "[data-mode-hint-details]";
        const primaries = ["逐层选中", "加选或取消选中", "拖动框选"];
        const all = [...primaries, "退回一层", "切换重叠的对象", "打开菜单", "拖动平移", "缩放"];
        const texts = (selector: string): Promise<string[]> => evaluate(s => [...document.querySelectorAll(s + " .hint-text")].map(el => el.textContent), selector);
        const hoverBar = async (): Promise<void> => {
            const at = await evaluate(s => {
                const box = document.querySelector(s + " .hint-entry")!.getBoundingClientRect();
                return [box.left + box.width / 2, box.top + box.height / 2] as Point;
            }, bar);
            await pointer("mouseMoved", at, 0, "none");
            await wait(s => document.querySelector(s + ":popover-open"), popup);
        };
        const clip = (selectors: string[]): Promise<{ x: number; y: number; width: number; height: number; }> => evaluate(selectors => {
            const boxes = selectors.map(s => document.querySelector(s)!.getBoundingClientRect());
            const x = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.left))) - 8);
            const y = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.top))) - 8);
            return { x, y, width: Math.ceil(Math.max(...boxes.map(b => b.right))) + 8 - x,
                height: Math.ceil(Math.max(...boxes.map(b => b.bottom))) + 8 - y };
        }, selectors);

        await wait(({ bar, count }) => document.querySelectorAll(bar + " > .hint-entry").length === count, { bar, count: primaries.length });
        assert.deepEqual(await texts(bar), primaries);
        const accessibility = await evaluate(({ bar, popup }) => {
            const hint = document.querySelector<HTMLElement>(bar)!, details = document.querySelector(popup)!;
            return { description: hint.getAttribute("aria-describedby") === details.id, label: hint.getAttribute("aria-label"),
                focusable: hint.tabIndex >= 0 || !!hint.querySelector("button, [tabindex]") };
        }, { bar, popup });
        assert.deepEqual(accessibility, { description: true, label: "更多操作", focusable: false });
        assert(!await evaluate(s => document.querySelector(s)?.matches(":popover-open"), popup));
        await moveOverMap();
        await evaluate(() => window.curveMapProbe.editor!.toast = null);
        await screenshot("round43-fix3-hints-wide");
        await hoverBar();
        assert.deepEqual(await texts(popup), all);
        const symbols = await evaluate(s => {
            const panel = document.querySelector(s)!;
            return {
                keys: [...panel.querySelectorAll("kbd")].map(el => [el.textContent, el.getBoundingClientRect().height]),
                mice: [...panel.querySelectorAll(".hint-mouse")].map(el => {
                    const svg = el.querySelector("svg")!;
                    return [el.querySelector(".mouse-name")?.textContent, svg.getAttribute("viewBox"), getComputedStyle(svg).width];
                })
            };
        }, popup);
        assert.deepEqual(symbols.keys, [["Shift", 18], ["Shift", 18], ["Esc", 18], ["Alt", 18], ["Space", 18]]);
        assert.deepEqual([...new Map(symbols.mice.map(([name, ...appearance]) => [name, appearance]))], [
            ["左键", ["0 0 18 18", "14px"]], ["右键", ["0 0 18 18", "14px"]],
            ["中键", ["0 0 18 18", "14px"]], ["滚轮", ["0 0 18 18", "14px"]]
        ]);
        const popupBox = await clip([bar, popup]);
        await screenshot("round43-fix3-hints-details", popupBox);
        await pointer("mouseMoved", [popupBox.x + 15, popupBox.y + 15], 0, "none");
        assert(await evaluate(s => document.querySelector(s)?.matches(":popover-open"), popup));
        await moveOverMap();
        await wait(s => !document.querySelector(s)?.matches(":popover-open"), popup);

        let truncated = false;
        for (const width of [960, 375]) {
            await cdp("Emulation.setDeviceMetricsOverride", { width, height: 960, deviceScaleFactor: 1, mobile: false });
            await moveOverMap();
            await paint();
            const visible = await texts(bar);
            assert(visible.length > 0 && visible.length <= primaries.length);
            truncated ||= visible.length < primaries.length;
            assert.deepEqual(visible, primaries.slice(0, visible.length));
            const layout = await evaluate(s => {
                const chip = document.querySelector<HTMLElement>(s)!, box = chip.getBoundingClientRect();
                const position = document.querySelector("#position")!.getBoundingClientRect();
                const zoom = document.querySelector(".zoom-tools")!.getBoundingClientRect();
                const surface = document.querySelector(".map-wrap")!.getBoundingClientRect();
                const area = chip.parentElement!.getBoundingClientRect();
                const style = getComputedStyle(chip);
                const first = chip.querySelector(".hint-entry")!.getBoundingClientRect().width +
                    [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce((sum, v) => sum + parseFloat(v), 0);
                return { whole: chip.scrollWidth <= chip.clientWidth && style.textOverflow === "clip",
                    sameRow: box.bottom === zoom.bottom && box.right <= position.left, mapWidth: surface.width,
                    above: box.bottom < position.top && box.right === zoom.right,
                    room: area.width, first };
            }, bar);
            assert(layout.whole && layout.mapWidth < 680);
            if (width === 375) {
                assert(layout.above && layout.room < layout.first);
                await screenshot("round43-fix3-hints-narrow");
            }
            else {
                assert(layout.sameRow && layout.room >= layout.first);
                await screenshot("round43-fix3-hints-compact");
            }
            await hoverBar();
            assert.deepEqual(await texts(popup), all);
            await pointer("mouseMoved", [2, 2], 0, "none");
            await wait(s => !document.querySelector(s)?.matches(":popover-open"), popup);
        }
        assert(truncated);
    });
}