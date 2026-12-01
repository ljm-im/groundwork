import { resolveDesign } from "../../src/core/design/parameters.ts";
import assert from "node:assert/strict";
import { type Point } from "../../src/core/design/v5.ts";
import { distance, mixPoint } from "../../src/core/math/geometry.ts";
import { sampleField } from "../../src/core/design/results.ts";
import { Project } from "../../src/core/project.ts";
import { interfaceColors, mapColors, sectionColors } from "../../src/render/palette.ts";
import { addLayer, fixtureSection, rect, syntheticDesign } from "../scenarios.ts";
import { withLayeredMap } from "./layeredMapFixture.ts";
import { withCurveMap, type Reading } from "./curveMapFixture.ts";

export async function checkSectionPlots(url: string): Promise<void> {
    await withLayeredMap(url, "custom-field-section", async ({ at, authored, click, drag, evaluate, fit, inMap, paint, panel, pickField, saved, screenshot, text }) => {
        const section = "[data-section=S]";
        console.log("section endpoints outside height and plots from the displayed field");
        await fit();
        await panel("marks");
        await click(section);
        const target: Point = [68, -27];
        assert(await inMap(target));
        const beforeSection = await authored();
        assert.equal(sampleField(new Project(beforeSection).terrain, "height", target), undefined);
        await drag(await at(resolveDesign(beforeSection).sections[0].points[1]), await at(target));
        await saved();
        assert(distance(resolveDesign(await authored()).sections[0].points[1], target) < .3);
        await paint();
        assert.equal(await text(".bottom-tabs small"), "高度 / m");
        const heightPlot = await evaluate(() => ({ ...window.layeredMapProbe.plots, terrain: window.layeredMapProbe.terrain }));
        const heightTicks = heightPlot.ticks.map(Number);
        assert(Math.min(...heightTicks) < 3 && Math.max(...heightTicks) > 3 && heightPlot.fills === 1);
        await panel("layers");
        await pickField("F");
        const fieldPlot = await evaluate(() => ({ ...window.layeredMapProbe.plots, terrain: window.layeredMapProbe.terrain }));
        assert.equal(await text(".bottom-tabs small"), "基质 / %");
        const fieldTicks = fieldPlot.ticks.map(Number);
        assert(Math.min(...fieldTicks) < .47 && Math.max(...fieldTicks) > .47);
        assert(fieldPlot.ticks.every(tick => /^0\.\d\d$/.test(tick)));
        assert.equal(fieldPlot.fills, 1);
        assert.equal(fieldPlot.terrain, heightPlot.terrain);
        assert(fieldPlot.clears > heightPlot.clears);
        await screenshot("custom-field-section");
        await pickField("U");
        assert.equal(await text(".bottom-tabs small"), "场 U");
    });
    await withCurveMap(url, "section-baselines", async ({ evaluate, paint, saved, screenshot, tap, text, tool }) => {
        for (const [name, points] of [["section-flat", [[-52, -40], [48, -40]]], ["section-relief", [[-52, 2], [48, 2]]]] as [string, [Point, Point]][]) {
            await tool("标记", "section");
            for (const point of points) await tap(point);
            await saved();
            await paint();
            assert.doesNotMatch(await text("#plots .plot-title"), /—/);
            const result = await evaluate(() => {
                const canvas = document.querySelector<HTMLCanvasElement>("#plots canvas")!, box = document.querySelector("#plots")!.getBoundingClientRect();
                const ticks = window.curveMapProbe.ticks, low = ticks.find(t => t.baseline === "middle")!, zero = ticks.find(t => t.baseline === "alphabetic" && t.align === "left")!;
                const ctx = canvas.getContext("2d")!, x = Math.round(canvas.width / 2);
                const inside = ctx.getImageData(x, Math.round(low.y - 2), 1, 1).data;
                const below = ctx.getImageData(x, Math.round(low.y + 2), 1, 1).data[3];
                return { low, zero, inside: [...inside].slice(0, 3), below, clip: { x: box.x, y: box.y, width: box.width, height: box.height } };
            });
            assert(result.zero.top - result.low.bottom >= 4);
            assert.equal(result.inside.map(n => n.toString(16).padStart(2, "0")).join(""), sectionColors.ground.slice(1));
            assert.equal(result.below, 0);
            await screenshot(name, result.clip);
        }
    });
    await checkSectionReadings(url);
}

type ChartProbe = {
    line: Point[];
    bottom: Point[];
    samples: number;
    widthPairs: [number, number][];
    dot?: Point;
};
declare global {
    interface Window { chartProbe: ChartProbe }
}

function observeChart({ border, ground }: { border: string; ground: string }): void {
    const ctx = CanvasRenderingContext2D.prototype, { beginPath, moveTo, lineTo, clearRect, stroke, fill, arc, roundRect, fillText } = ctx;
    const isPlot = (target: CanvasRenderingContext2D): boolean => !!target.canvas.closest("#plots");
    let points: Point[] = [], readoutWidth: number | undefined;
    window.chartProbe = { line: [], bottom: [], samples: 0, widthPairs: [] };
    ctx.clearRect = function (...args) {
        if (isPlot(this)) {
            window.chartProbe = { line: [], bottom: [], samples: 0, widthPairs: [] };
            readoutWidth = undefined;
        }
        clearRect.apply(this, args);
    };
    ctx.beginPath = function () {
        if (isPlot(this)) points = [];
        beginPath.call(this);
    };
    ctx.moveTo = function (x, y) {
        if (isPlot(this)) points.push([x, y]);
        moveTo.call(this, x, y);
    };
    ctx.lineTo = function (x, y) {
        if (isPlot(this)) points.push([x, y]);
        lineTo.call(this, x, y);
    };
    ctx.stroke = function (...args: [Path2D?]) {
        if (isPlot(this) && this.strokeStyle === border && points.length) window.chartProbe.line = points.slice();
        Reflect.apply(stroke, this, args);
    };
    ctx.fill = function (...args: [CanvasFillRule?] | [Path2D, CanvasFillRule?]) {
        if (isPlot(this) && this.fillStyle === ground) {
            window.chartProbe.samples += points.length - 2;
            window.chartProbe.bottom = points.slice(-2);
        }
        Reflect.apply(fill, this, args);
    };
    ctx.arc = function (x, y, r, ...angles) {
        if (isPlot(this) && r === 3) window.chartProbe.dot = [x, y];
        arc.call(this, x, y, r, ...angles);
    };
    ctx.roundRect = function (...args) {
        if (isPlot(this)) readoutWidth = args[2];
        roundRect.apply(this, args);
    };
    ctx.fillText = function (text, ...args) {
        if (isPlot(this) && readoutWidth !== undefined) {
            window.chartProbe.widthPairs.push([readoutWidth, this.measureText(text).width]);
            readoutWidth = undefined;
        }
        fillText.call(this, text, ...args);
    };
}

async function checkSectionReadings(url: string): Promise<void> {
    const design = syntheticDesign("ground"), ends: [Point, Point] = [[-43, -20], [43, -20]];
    design.geoNodes.push(addLayer(design, "A", rect(-41, -25, -27, -15), { type: "flat", amount: 20 }));
    design.sections = [
        fixtureSection(design, { id: "Q", label: "剖面线 A", points: ends, showLabel: false }),
        fixtureSection(design, { id: "R", label: "剖面线 B", points: [[-42, 12], [42, 12]], showLabel: false })
    ];
    await withCurveMap(url, "section-readings", async ({ authored, click, evaluate, frame, paint, pixels, pointer, saved, screenshot, tap, wait }) => {
        const colors = mapColors.light;
        async function drag(from: Point, to: Point, preview?: () => Promise<void>): Promise<void> {
            await pointer("mousePressed", from, 2);
            await pointer("mouseMoved", to, 2);
            await paint();
            await preview?.();
            await pointer("mouseReleased", to, 2);
            await paint();
        }
        async function move(p: Point): Promise<void> {
            await pointer("mouseMoved", p, 0, "none");
            await paint();
        }
        const resolve = async (): Promise<[Point, Point]> => resolveDesign(await authored()).sections[0].points;
        const group = [{ kind: "section", id: "Q" }];
        await drag(pixels(await frame(), ends[0]), pixels(await frame(), [-38, -20]), async () => {
            assert.deepEqual((await frame()).selectionPath, group);
            const at = pixels(await frame(), [-38, -20], true);
            const dots = await evaluate(() => window.curveMapProbe.dots);
            assert(dots.some(dot => distance(dot.point, at) < 1 && dot.color === colors.accent));
        });
        await saved();
        const moved = await resolve();
        assert(distance(moved[0], [-38, -20]) < .2);
        assert.deepEqual(moved[1], ends[1]);
        await tap(moved[0]);
        const endpoint = (await frame()).selectionPath;
        assert.equal(endpoint?.at(-1)?.kind, "holder");
        await drag(pixels(await frame(), moved[1]), pixels(await frame(), [41, -20]));
        await saved();
        assert.deepEqual((await frame()).selectionPath, endpoint);
        const points = await resolve();
        assert.deepEqual(points[0], moved[0]);
        assert(distance(points[1], [41, -20]) < .2);
        const len = distance(...points);

        await tap([52, 44]);
        await evaluate(observeChart, { border: interfaceColors.light.border, ground: sectionColors.ground });
        await click("[data-tab=marks]");
        await click("[data-section=Q]");
        await wait(() => window.chartProbe.line.length > 0);
        const bounds = (): Promise<{
            left: number;
            right: number;
            top: number;
            bottom: number;
            x: number;
            y: number;
        }> => evaluate(() => {
            const { line } = window.chartProbe, box = document.querySelector("#plots canvas")!.getBoundingClientRect();
            return { left: line[0][0], right: line[1][0], top: line.at(-1)![1], bottom: line[0][1], x: box.left, y: box.top };
        });
        const chart = await bounds(), width = chart.right - chart.left;
        const target = (t: number): Point => [chart.x + chart.left + width * t, chart.y + (chart.top + chart.bottom) / 2];
        function near(value: number, expected: number, tolerance = 1e-5): void {
            assert(Math.abs(value - expected) <= tolerance, value + " differs from " + expected);
        }
        const ticks = (): Promise<Reading[]> => evaluate(() => window.curveMapProbe.ticks);
        const reading = (): Promise<{ section: string; s: number; source: "plot" | "map"; } | undefined> => evaluate(() => window.curveMapProbe.editor!.sectionReading);
        const ranges = (): Promise<[string, import("../../src/core/edit/display.ts").SectionRange][]> => evaluate(() => [...window.curveMapProbe.editor!.sectionRanges]);
        const range = async (): Promise<import("../../src/core/edit/display.ts").SectionRange> => (await ranges()).find(([id]) => id === "Q")?.[1] ?? [0, len] as const;
        const originalY = (await ticks()).filter(t => t.align === "right" && t.baseline === "middle").map(t => Number(t.text));
        await move(target(.01));
        assert.equal((await reading())?.source, "plot");
        assert.equal((await reading())?.section, "Q");
        near((await reading())!.s, len * .01, .15);
        const readings = await ticks();
        assert(readings.some(t => t.align === "center" && t.baseline === "middle" && t.text === "24.0 m"));
        assert(!readings.some(t => t.text === "0"));
        await screenshot("round45-section-plot-to-map");
        const cross = (await evaluate(() => window.curveMapProbe.strokes)).find(s =>
            s.color === colors.derivedGeometry && s.width === 1.5 && !s.dash.length && s.points.length === 4);
        assert(cross);
        near(distance(cross.points[0], cross.points[1]), 8);
        const point = mixPoint(...points, (await reading())!.s / len);
        assert(distance(mixPoint(cross.points[0], cross.points[1], .5), pixels(await frame(), point, true)) < .02);

        await move(pixels(await frame(), mixPoint(...points, .55)));
        assert.equal((await reading())?.source, "map");
        near((await reading())!.s, len * .55, .15);
        assert(await evaluate(() => window.chartProbe.dot));
        assert(!(await evaluate(() => window.curveMapProbe.strokes)).some(s => s.color === colors.derivedGeometry && !s.dash.length));
        await screenshot("round45-section-map-to-plot");
        await move(pixels(await frame(), [5, 9]));
        assert.equal(await reading(), undefined);
        assert.deepEqual((await ticks()).filter(t => t.align === "right" && t.baseline === "middle").map(t => Number(t.text)), originalY);

        const center = target(.68);
        const wheel = async (dx: number, dy: number, options: WheelEventInit = {}): Promise<void> => {
            assert(await evaluate(({ dx, dy, options, x, y }) => {
                const event = new WheelEvent("wheel", { clientX: x, clientY: y, deltaX: dx, deltaY: dy, cancelable: true, ...options });
                document.querySelector("#plots canvas")!.dispatchEvent(event);
                return event.defaultPrevented;
            }, { dx, dy, options, x: center[0], y: center[1] }));
            await paint();
        };
        const reset = async (): Promise<void> => {
            await evaluate(() => document.querySelector("#plots canvas")!.dispatchEvent(new MouseEvent("dblclick")));
            await paint();
            assert.deepEqual(await ranges(), []);
        };
        const span = async (): Promise<number> => {
            const [a, b] = await range();
            return b - a;
        };
        await move(center);
        const anchor = (await reading())!.s;
        const beforeZoom = await authored();
        const history = (): Promise<number> => evaluate(() => window.curveMapProbe.editor!.history.index);
        const index = await history();
        await wheel(0, -100);
        await wheel(0, -100);
        near(await span(), len / Math.exp(.3));
        near((await reading())!.s, anchor, .1);
        await reset();
        await wheel(-100, 0, { shiftKey: true });
        await wheel(-100, 0, { shiftKey: true });
        near(await span(), len / Math.exp(.075));
        await reset();
        await wheel(0, -100, { ctrlKey: true });
        near(await span(), len / Math.exp(1.2));
        const zoomed = await range(), zoomSpan = await span();
        await wheel(6.25, 4.5, { shiftKey: true });
        near(await span(), zoomSpan);
        near((await range())[0], zoomed[0] + 10.75 * .25 * zoomSpan / width);
        near((await reading())!.s, (await range())[0] + zoomSpan * .68, .15);
        assert.equal(await history(), index);
        assert.deepEqual(await authored(), beforeZoom);
        const afterY = (await ticks()).filter(t => t.align === "right" && t.baseline === "middle").map(t => Number(t.text));
        assert(Math.max(...afterY) < Math.max(...originalY));
        const [start, end] = await range();
        const xTicks = (await ticks()).filter(t => t.baseline === "alphabetic");
        assert(xTicks.some(tick => tick.text === start.toFixed(2) + " m") && xTicks.some(tick => tick.text === end.toFixed(2) + " m"));
        assert(xTicks.some(t => t.align === "center"));
        const probe = await evaluate(() => window.chartProbe);
        assert.equal(probe.samples, width);
        assert(probe.bottom.every(([, y]) => y === chart.bottom));
        const marks = (await evaluate(() => window.curveMapProbe.strokes)).find(s => s.color === colors.derivedGeometry && s.dash.join(",") === "1.5,3");
        assert(marks && marks.points.length === 4);
        for (const i of [0, 2]) near(distance(marks.points[i], marks.points[i + 1]), 12);
        await screenshot("round45-section-zoomed");

        const cursor = (): Promise<string> => evaluate(() => getComputedStyle(document.querySelector("#plots canvas")!).cursor);
        assert.equal(await cursor(), "grab");
        const beforePan = await range();
        await drag(target(.08), target(.92), async () => {
            assert.equal(await cursor(), "grabbing");
            const [start, end] = await range(), readout = await reading();
            assert(readout?.source === "plot" && readout.section === "Q");
            near(readout.s, start + (end - start) * .92, .15);
            assert(Math.abs(readout.s - (beforePan[0] + zoomSpan * .92)) > .1);
            const { dot, widthPairs } = await evaluate(() => window.chartProbe);
            assert(dot);
            assert.equal(widthPairs.length, 2);
            for (const [box, label] of widthPairs) near(box, label + 16);
            const marker = (await evaluate(() => window.curveMapProbe.strokes)).find(s =>
                s.color === colors.derivedGeometry && s.width === 1.5 && !s.dash.length && s.points.length === 4);
            assert(marker);
            const point = mixPoint(...points, readout.s / len);
            assert(distance(mixPoint(marker.points[0], marker.points[1], .5), pixels(await frame(), point, true)) < .02);
            await screenshot("round46-section-drag-reading");
        });
        for (let i = 1; i < 4; i++) await drag(target(.08), target(.92));
        near((await range())[0], 0);
        near(await span(), zoomSpan);
        for (let i = 0; i < 4; i++) await drag(target(.92), target(.08));
        near((await range())[1], len);
        await reset();
        assert.equal(await cursor(), "auto");

        await wheel(0, -100, { ctrlKey: true });
        const [savedStart, savedEnd] = await range();
        const cutEnd = mixPoint(...points, (savedEnd - 4) / len);
        await drag(pixels(await frame(), points[1]), pixels(await frame(), cutEnd));
        await saved();
        const newLen = distance(...await resolve());
        near((await range())[0], savedStart);
        near((await range())[1], newLen);
    }, design);
}