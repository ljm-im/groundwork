import { newGeometryName } from "../../src/app/state/defaultNames.ts";
import { resolveDesign } from "../../src/core/design/parameters.ts";
import assert from "node:assert/strict";
import { parseDesign, serializeDesign } from "../../src/core/design/model.ts";
import { geometryPath, type GeoControl, type GeometryTarget } from "../../src/core/edit/geoControls.ts";
import { defaultFunction } from "../../src/core/edit/geoNodes.ts";
import { setNodeMode, setSegment } from "../../src/core/edit/paths.ts";
import { type Design, type Point, type ResolvedGeoNode, type Curve } from "../../src/core/design/v5.ts";
import { distance } from "../../src/core/math/geometry.ts";
import { mapColors, overlay } from "../../src/render/palette.ts";
import { fixtureSection, withNodeSlope, addLayer, openCurve, rect, syntheticDesign, fixtureCurve } from "../scenarios.ts";
import { startChromium, type Chromium } from "./chromium.ts";
import { installPickers } from "./filePickers.ts";

type View = import("../../src/render/map.ts").MapView;
type Selection = import("../../src/core/edit/types.ts").Selection;
export type Stroke = {
    points: Point[];
    dash: number[];
    color: string;
    width: number;
    alpha: number;
};
type Arc = {
    point: Point;
    radius: number;
};
export type Reading = {
    text: string;
    y: number;
    top: number;
    bottom: number;
    baseline: string;
    align: string;
};
type Frame = {
    origin: Point;
    localOrigin: Point;
    scale: number;
    selection: Selection | null;
    selectionPath: View["selectionPaths"][number] | null;
    selectionPaths: View["selectionPaths"];
    hoverPath?: View["hoverPath"];
    hovered?: Selection;
    geometry?: GeometryTarget;
    vertex?: GeoControl;
    outline?: number;
    hoverPart?: { role: GeoControl["role"] };
    section?: [Point, Point];
};
type Probe = {
    editor?: import("../../src/app/state/session.svelte.ts").Editor;
    frame?: Frame;
    strokes: Stroke[];
    pathStrokes: (Omit<Stroke, "points"> & { hits?: boolean[] })[];
    arcStrokes: (Arc & Omit<Stroke, "points">)[];
    pathChecks?: Point[];
    geometryFills: number[];
    dots: { point: Point; color: string }[];
    ticks: Reading[];
    mapText: string[];
    release?: () => void;
};
declare global {
    interface Window { curveMapProbe: Probe }
}

async function observeCurveMap(): Promise<void> {
    const probe: Probe = { strokes: [], pathStrokes: [], arcStrokes: [], dots: [], ticks: [], mapText: [], geometryFills: [] };
    window.curveMapProbe = probe;
    const mapModule = "/src/render/map.ts", editorModule = "/src/app/state/session.svelte.ts", selectionModule = "/src/core/edit/selection.ts";
    const { holderTarget, selectionLayers } = await import(selectionModule) as typeof import("../../src/core/edit/selection.ts");
    const { ProjectMap } = await import(mapModule) as typeof import("../../src/render/map.ts");
    const { Editor } = await import(editorModule) as typeof import("../../src/app/state/session.svelte.ts");
    const reconcile = Editor.prototype.reconcileProject;
    Editor.prototype.reconcileProject = function (...args) {
        probe.editor = this;
        return reconcile.apply(this, args);
    };
    const ctx = CanvasRenderingContext2D.prototype;
    const { beginPath, moveTo, lineTo, arc, fill, stroke, clearRect, fillText } = ctx;
    let points: Point[] = [], circle: Arc | undefined;
    ctx.beginPath = function () {
        if (this.canvas.id === "map") {
            points = [];
            circle = undefined;
        }
        beginPath.call(this);
    };
    ctx.moveTo = function (x, y) {
        if (this.canvas.id === "map") points.push([x, y]);
        moveTo.call(this, x, y);
    };
    ctx.lineTo = function (x, y) {
        if (this.canvas.id === "map") points.push([x, y]);
        lineTo.call(this, x, y);
    };
    ctx.arc = function (x, y, r, start, end, ccw) {
        if (this.canvas.id === "map") circle = { point: [x, y], radius: r };
        arc.call(this, x, y, r, start, end, ccw);
    };
    ctx.fill = function (...args: [path?: Path2D | CanvasFillRule, rule?: CanvasFillRule]) {
        if (this.canvas.id === "map" && !args.length && circle) probe.dots.push({ point: circle.point, color: String(this.fillStyle) });
        if (this.canvas.id === "map" && args[0] === "evenodd") probe.geometryFills.push(this.globalAlpha);
        Reflect.apply(fill, this, args);
    };
    ctx.stroke = function (...args: [Path2D?]) {
        if (this.canvas.id === "map") {
            if (args.length) {
                probe.pathStrokes.push({ color: String(this.strokeStyle), width: this.lineWidth * this.getTransform().a / devicePixelRatio,
                    alpha: this.globalAlpha, dash: this.getLineDash(),
                    hits: probe.pathChecks?.map(([x, y]) => this.isPointInStroke(args[0]!, x * devicePixelRatio, y * devicePixelRatio)) });
            }
            else if (points.length >= 2 || circle) {
                const style = { dash: this.getLineDash(), color: String(this.strokeStyle), width: this.lineWidth, alpha: this.globalAlpha };
                if (points.length >= 2) probe.strokes.push({ points: points.slice(), ...style });
                else if (circle) probe.arcStrokes.push({ ...circle, ...style });
            }
        }
        Reflect.apply(stroke, this, args);
    };
    ctx.clearRect = function (...args) {
        if (this.canvas.closest("#plots")) probe.ticks = [];
        clearRect.apply(this, args);
    };
    ctx.fillText = function (text, x, y, width) {
        if (this.canvas.id === "map") probe.mapText.push(text);
        if (this.canvas.closest("#plots")) {
            const metrics = this.measureText(text);
            probe.ticks.push({ text, y, top: y - metrics.actualBoundingBoxAscent, bottom: y + metrics.actualBoundingBoxDescent,
                baseline: this.textBaseline, align: this.textAlign });
        }
        if (width === undefined) fillText.call(this, text, x, y);
        else fillText.call(this, text, x, y, width);
    };
    const draw = ProjectMap.prototype.draw;
    ProjectMap.prototype.draw = function (view, theme) {
        probe.strokes = [];
        probe.pathStrokes = [];
        probe.arcStrokes = [];
        probe.dots = [];
        probe.mapText = [];
        probe.geometryFills = [];
        draw.call(this, view, theme);
        const localOrigin = this.screen([0, 0]), box = this.canvas.getBoundingClientRect();
        const selectionPath = view.selectionPaths.length === 1 ? view.selectionPaths[0] : null;
        const { root, holder, leaf } = selectionLayers(selectionPath), hover = selectionLayers(view.hoverPath);
        const target = (selection: typeof root, placed: typeof holder): GeometryTarget | undefined => {
            const owner = selection?.kind === "geoNode" && view.project.design.geoNodes.find(n => n.id === selection.id);
            return owner && placed ? holderTarget(owner, placed) : undefined;
        };
        const geometry = target(root, holder), hoverKind = target(hover.root, hover.holder)?.kind;
        const endpoint = (selection: typeof root, holder: typeof hover.holder): import("../../src/app/types.ts").Selection | undefined => selection?.kind === "section" && holder ?
            { ...selection, index: holder.index, role: "vertex" } : selection;
        const hoverRole = view.hoverHandle ?? hover.part?.kind ?? (hover.leaf?.kind === "holder" ? hoverKind : undefined);
        probe.frame = {
            localOrigin, origin: [box.left + localOrigin[0], box.top + localOrigin[1]], scale: this.scale,
            selection: endpoint(root, holder) ?? null, hovered: endpoint(hover.root, hover.holder),
            selectionPath, selectionPaths: view.selectionPaths, hoverPath: view.hoverPath,
            geometry, vertex: probe.editor?.vertex, outline: leaf?.kind === "holder" && holder?.group === "outlines" ? holder.index : undefined,
            hoverPart: hoverRole ? { role: hoverRole } : undefined,
            section: view.project.design.sections.find(section => section.id === "Q")?.points
        };
    };
}

function sample(): Design {
    const design: Design = syntheticDesign(), mountain = defaultFunction(design, "mountain", newGeometryName);
    assert(mountain.type === "mountain");
    const line = openCurve(([[-40, 25], [-30, 25], [-20, 31], [-10, 25], [0, 25], [10, 30], [20, 25], [30, 25]] as Point[])
        .map((p, i) => ({ p, h: 6 + i })));
    setNodeMode(line, 2, "auto");
    Object.assign(line.nodes[4], { mode: "manual", in: [-3, 0], out: [3, 0] });
    setSegment(line, 5, "arc");
    mountain.ridges.push(fixtureCurve(design, { curve: withNodeSlope(line, 1) }, ["h", "slope"]));
    const region = rect(-46, 18, 43, 40), hole = rect(33, 31, 38, 36).outlines[0];
    for (const node of hole.curve.nodes) node.id = "hole-" + node.id;
    region.outlines.push(hole);
    const ground = rect(-57, -45, 57, 16), upper = rect(48, 20, 57, 41).outlines[0];
    for (const node of upper.curve.nodes) node.id = "upper-" + node.id;
    ground.outlines.push(upper);
    design.geoNodes = [
        addLayer(design, "G", ground, { type: "ground", value: .2 }),
        addLayer(design, "A", rect(-37, -13, 3, 13), { type: "flat", amount: 1 }),
        addLayer(design, "B", rect(-12, -12, 25, 15), { type: "flat", amount: .4 }),
        addLayer(design, "M", region, mountain)
    ];
    design.sections = [fixtureSection(design, { id: "Q", label: "剖面线 Q", points: [[-28, 25], [26, 25]], showLabel: false })];
    return design;
}

type CurveMap = Chromium & {
    frame: () => Promise<Frame>;
    paint: () => Promise<void>;
    disk: () => Promise<string>;
    text: (selector: string) => Promise<string>;
    authored: () => Promise<Design>;
    owner: (d: Design, id: string) => ResolvedGeoNode;
    curve: () => Promise<Curve>;
    boundary: (d: Design, id: string) => Curve;
    undo: () => Promise<void>;
    penMode: () => Promise<string>;
    nodeTitles: () => Promise<string[]>;
    pixels: (f: Frame, [x, y]: Point, local?: boolean) => Point;
    tap: (p: Point, modifiers?: number, button?: string, count?: number) => Promise<void>;
    tapLayer: (p: Point, kind: View["selectionPaths"][number][number]["kind"], owner?: string) => Promise<void>;
    drag: (p: Point, modifiers?: number, preview?: () => Promise<void>) => Promise<void>;
    tool: (category: "\u5730\u4EF6" | "\u6807\u8BB0", id: string) => Promise<void>;
    open: (first?: boolean) => Promise<void>;
    translated: (before: Point[], after: Point[], dx: number) => void;
    assertSectionStroke: () => Promise<void>;
    moveOverMap: () => Promise<void>;
    pointer: (type: string, [x, y]: Point, modifiers?: number, button?: string, clickCount?: number) => Promise<void>;

};

function curveMap(browser: Chromium, design: Design, name: string, url: string): CurveMap {
    const { cdp, click, evaluate, wait, saved, fileAction } = browser;
    const frame = (): Promise<Frame> => evaluate((): Frame => {
        const current = window.curveMapProbe.frame!, { left, top } = document.querySelector("#map")!.getBoundingClientRect();
        return { ...current, origin: [left + current.localOrigin[0], top + current.localOrigin[1]] };
    });
    const paint = (): Promise<void> => evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const disk = (): Promise<string> => evaluate(name => window.disk(name), name);
    const text = (selector: string): Promise<string> => evaluate(s => document.querySelector<HTMLElement>(s)?.innerText.trim() ?? "", selector);
    const authored = async (): Promise<Design> => parseDesign(await disk(), true);
    const owner = (d: Design, id: string): ResolvedGeoNode => resolveDesign(d).geoNodes.find(n => n.id === id)!;
    const curve = async (): Promise<Curve> => geometryPath(owner(await authored(), "M"), -1)!;
    const boundary = (d: Design, id: string): Curve => geometryPath(owner(d, id), 0)!;
    const undo = async (): Promise<void> => {
        await click("#undo");
        await saved();
        await paint();
    };
    const group = "[aria-label=单击放置的节点]";
    const penMode = (): Promise<string> => text(group + " [aria-pressed=true]");
    const nodeTitles = (): Promise<string[]> => evaluate(() => [...document.querySelectorAll("[data-curve-node] .subitem-label")].map(el => el.textContent));
    const pixels = (f: Frame, [x, y]: Point, local = false): Point => {
        const [a, b] = local ? f.localOrigin : f.origin;
        return [a + x * f.scale, b - y * f.scale];
    };
    async function mouse(type: string, [x, y]: Point, modifiers = 0, button = "left", clickCount = 1): Promise<void> {
        await cdp("Input.dispatchMouseEvent", { type, x, y, modifiers, button, clickCount,
            buttons: type === "mouseReleased" || button === "none" ? 0 : button === "right" ? 2 : 1 });
    }
    async function tap(p: Point, modifiers = 0, button = "left", count = 1): Promise<void> {
        const at = pixels(await frame(), p);
        await mouse("mousePressed", at, modifiers, button, count);
        await mouse("mouseReleased", at, modifiers, button, count);
        await paint();
    }
    async function tapLayer(p: Point, kind: View["selectionPaths"][number][number]["kind"], owner?: string): Promise<void> {
        for (let i = 0; i < 4; i++) {
            await tap(p);
            const path = (await frame()).selectionPath;
            if (path?.at(-1)?.kind === kind && (owner === undefined || path[0].id === owner)) return;
        }
        assert.fail("No " + kind + " layer at " + p.join(",") + " for " + (owner ?? "any object"));
    }
    async function drag(p: Point, modifiers = 0, preview?: () => Promise<void>): Promise<void> {
        const [x, y] = pixels(await frame(), p), to: Point = [x + 30, y];
        await mouse("mousePressed", [x, y], modifiers);
        await mouse("mouseMoved", to, modifiers);
        if (preview) {
            await paint();
            await preview();
        }
        await mouse("mouseReleased", to, modifiers);
        await saved();
        await paint();
    }
    async function open(first = false): Promise<void> {
        await cdp("Page.navigate", { url: url + "?scene=" + name + "&first=" + first });
        await wait(() => document.querySelector(".empty-state"));
        await evaluate(observeCurveMap);
        await evaluate(async ({ name, bytes }) => {
            window.probe.openName = name;
            if (!bytes) return;
            const root = await navigator.storage.getDirectory();
            const file = await root.getFileHandle(name, { create: true });
            const stream = await file.createWritable();
            await stream.write(bytes);
            await stream.close();
        }, { name, bytes: first ? serializeDesign(design) : undefined });
        await fileAction("open");
        await wait(name => document.querySelector("#filename")?.textContent === name, name);
        await saved();
        await click("#fit");
        await paint();
    }
    async function tool(category: "地件" | "标记", id: string): Promise<void> {
        await click(category === "地件" ? "[data-tab=terrain]" : "[data-tab=marks]");
        await click("button[aria-label=新建" + category + "]");
        await click(".creation-menu [data-option=" + id + "]");
    }
    function translated(before: Point[], after: Point[], dx: number): void {
        assert.equal(after.length, before.length);
        for (const [i, [x, y]] of before.entries()) assert(distance(after[i], [x + dx, y]) < .02, JSON.stringify({ before, after, dx }));
    }
    async function assertSectionStroke(): Promise<void> {
        const f = await frame(), endpoints = f.section!.map(p => pixels(f, p, true));
        const strokes = await evaluate(() => window.curveMapProbe.strokes);
        const lines = strokes.filter(s => s.points.length === 2 && s.color === mapColors.light.accent && s.width === overlay.selectedWidth &&
            s.points.every((p, i) => distance(p, endpoints[i]) < .01));
        assert.equal(lines.length, 1, "The section body is one stroke at its current position");
        assert.deepEqual(lines[0].dash, []);
    }
    async function moveOverMap(): Promise<void> {
        const center = await evaluate(() => {
            const box = document.querySelector("#map")!.getBoundingClientRect();
            return [box.left + box.width * .42, box.top + box.height * .4] as Point;
        });
        await mouse("mouseMoved", center, 0, "none");
        await wait(() => !document.querySelector<HTMLElement>("#position")?.hidden);
    }
    return { ...browser, frame, paint, disk, text, authored, owner, curve, boundary, undo, penMode, nodeTitles, pixels, tap, tapLayer, drag, tool, open, translated, assertSectionStroke, moveOverMap, pointer: mouse };
}

export async function withCurveMap(url: string, scene: string, check: (page: ReturnType<typeof curveMap>) => Promise<void>, design = sample(), platform?: string): Promise<void> {
    const browser = await startChromium(), page = curveMap(browser, design, scene + ".json", url);
    const { cdp } = browser;
    try {
        await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
        await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "(" + installPickers.toString() + ")()" });
        if (platform) await cdp("Page.addScriptToEvaluateOnNewDocument", {
            source: "Object.defineProperty(navigator, \"userAgentData\", { value: { platform: " + JSON.stringify(platform) + " } });"
        });
        await page.open(true);
        await check(page);
    }
    finally {
        await browser.close();
    }
}