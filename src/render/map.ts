import { findElementBase, isBaseConstruction, type PlacedGeoNode, type ResolvedGeoNode, type Curve, type Design, type Element, type Mark, type TextMark, type Point, type Section } from "../core/design/v5.ts";
import { geometryAt, samePointSource, type curveGraph } from "../core/design/curveReferences.ts";
import { displaySteps, markParameters } from "../core/design/functionTable.ts";
import { fieldPrecision, fieldSettings, heightId } from "../core/design/defaults.ts";
import { sampleField, type Issue, type Terrain } from "../core/design/results.ts";
import { type GeoDraft, type Handle, type PointChoice, type Selection } from "../core/edit/types.ts";
import { type ProjectView } from "../core/project.ts";
import { type GridDisplay, type layerDefaults, type SectionRange, pixelGridSpacing, visibleSectionRange } from "../core/edit/display.ts";
import { type Box } from "../core/math/geometry.ts";
import { bounds, clamp, distance, mixPoint, nearest } from "../core/math/geometry.ts";
import { objectIssues } from "../core/checks/issues.ts";
import { displayCurveTolerance, hitCurveVertex, hitGeoControl, hitPointHandle, parameterPoints, pathEntries, pointHandleHitRadius,
    type ControlPreview, type GeoControl } from "../core/edit/geoControls.ts";
import { nearestSegment } from "../core/edit/paths.ts";
import { commonSelectionLength, geometrySelectionPath, holderForTarget, holderLayer, holderTarget, includesSelection, placementSelection, sameSelection, selectionLayers, selectionPlacement, selectionPrefix,
    selectionType, withCurvePart, type HolderLayer, type SelectionPath, type SelectionType } from "../core/edit/selection.ts";
import { flattenPath, flattenSegment, type Segment } from "../core/design/path.ts";
import { insidePolygon, polygonArea } from "../core/math/polygon.ts";
import { contourLabels, fieldContours } from "./fieldContours.ts";
import { constrainCurveLabel, constrainGeoLabel, constrainSectionLabel, geoLabelPoint, midpoint } from "./labelLayout.ts";
import { drawDerivedLine, drawDerivedPoint, drawGeoOverlay, drawHandle, drawParameterGeometry, drawSnapGuides, hasOutlinePreview, showsParameterGeometry,
    strokeHighlight, visibleControlCurves, type HighlightState } from "./geoOverlay.ts";
import { baseMap, canvasText, contourStyle, interfaceColors, mapColors, overlay, type MapColors, type Theme } from "./palette.ts";
import { displayReading } from "../core/design/display.ts";
import { spineStations } from "../core/terrain/roadProfile.ts";
import { sectionHandles } from "../core/edit/controls.ts";
import { type SnapGuide } from "../core/edit/snapping.ts";
import { relief } from "./relief.ts";
import { fieldFill } from "./fieldFill.ts";
import { regionOutline, tracePaths } from "./regionOutline.ts";
import { layoutText, textGap } from "./textLayout.ts";
import { paintRoadBand, roadBandBounds, roadWidth, roadEdgeWidth } from "./roads.ts";

import { outlineData, rasterRegion, rebuildShape, shapeData, type Region, type RegionShape } from "../core/design/regions.ts";

type Context = CanvasRenderingContext2D;
export type LabelTarget = { kind: "geoNode" | "section" | "element"; id: string };
type LabelHit = LabelTarget & { point: Point; box: Box };
type MarkHit = { mark: Handle; box: Box; drawnBox: Box; anchor?: Point };
type ScreenText = { key: string; text: string; at: Point; left?: boolean; bold?: boolean; maxWidth?: number };
type MapTextCandidate = ScreenText & { box: Box; priority: number; label?: LabelHit; mark?: MarkHit };
type TextFade = { entry: ScreenText; world: Point; from: number; start: number; visible: boolean };
type MarkLayout = { text: string; width: number; box: Box; drawnBox: Box } &
    ({ ruler: number; baseline?: never } | { ruler?: never; baseline: number });
export type LabelPreview = LabelTarget & { offset: Point };
export type MapHit = { path: SelectionPath; control?: GeoControl; handle?: Handle; pointCurve?: { placement: SelectionPath; offset?: Point } };
export type SelectionBox = { box: Box; paths: readonly SelectionPath[] };
type ClickHit = MapHit & { fullPath: SelectionPath; normalPath?: SelectionPath };
type HitPurpose = "select" | "drag" | "point" | "menu";
export type CurvePlacement = { id: string; curve: Curve; offset?: Point };
export type CurveChoice = { key: string; placements: readonly CurvePlacement[] };

const sectionHitRadius = 5, endpointHitRadius = 9, curveHitRadius = 5;
const textFadeDuration = 150;

function sectionLineHit(points: Section<"resolved">["points"], point: Point, scale: number): { distance: number; segment: number; t: number; } | undefined {
    const hit = nearest(...point, points);
    if (hit.distance * scale <= sectionHitRadius && points.every(end => distance(end, point) * scale >= endpointHitRadius))
        return hit;
}

type DisplayedCurve = { tolerance: number; edges: Segment[]; points: Point[]; box: Box; area?: number };
const hitCurves = new WeakMap<Curve, DisplayedCurve>();

function nearBox([x, y]: Point, [left, bottom, right, top]: Box, margin: number): boolean {
    return x >= left - margin && x <= right + margin && y >= bottom - margin && y <= top + margin;
}

function containsBox(outer: Box, [left, top, right, bottom]: Box): boolean {
    return left <= right && top <= bottom && nearBox([left, top], outer, 0) && nearBox([right, bottom], outer, 0);
}

function padBox([left, top, right, bottom]: Box, padding: number): Box {
    return [left - padding, top - padding, right + padding, bottom + padding];
}

function hitsMark({ box, anchor }: MarkHit, screen: Point): boolean {
    return nearBox(screen, box, 0) || !!anchor && hitPointHandle(anchor, screen, 1);
}

function segmentBounds(edges: readonly Segment[]): Box {
    return bounds(edges.flatMap(({ a, b }) => [a, b]));
}

const regionBounds = new WeakMap<RegionShape, Box>();

function drawnRegionBounds(shape: RegionShape): Box {
    let box = regionBounds.get(shape);
    if (!box) {
        box = segmentBounds(shape.boundary().flat());
        regionBounds.set(shape, box);
    }
    return box;
}

function selectionPlacementKey(view: MapView, path: SelectionPath): string {
    const { root, holder, leaf, geometry, part } = selectionLayers(path);
    if (root && (leaf?.kind === "geometry" || part)) {
        const placement = root.kind === "geometry" ? undefined : selectionPlacement(view.authored, view.curves, root, holder);
        const id = geometry?.id ?? placement?.id;
        if (id !== undefined) return JSON.stringify([leaf?.kind, id, part?.nodeId, ...(placement?.offset ?? [0, 0])]);
    }
    return JSON.stringify(path);
}

type CurveHit = {
    edge: { edge: Segment; point: Point; distance: number; } | undefined;
    fill: boolean;
    area: () => number;
};

function displayedCurve(curve: Curve, scale: number, tolerance: number): DisplayedCurve | undefined {
    tolerance = displayCurveTolerance(tolerance, scale);
    let cached = hitCurves.get(curve);
    if (cached?.tolerance !== tolerance) {
        const edges = flattenPath(curve, tolerance), points = edges.map(s => s.a);
        const last = edges.at(-1);
        if (!last) return;
        cached = { tolerance, edges, points, box: bounds([...points, last.b]) };
        hitCurves.set(curve, cached);
    }
    return cached;
}

function hitCurve(curve: Curve, point: Point, scale: number, tolerance: number, pixels = curveHitRadius): CurveHit | undefined {
    const cached = displayedCurve(curve, scale, tolerance);
    if (!cached) return;
    const margin = pixels / scale;
    if (!nearBox(point, cached.box, margin)) return;
    const inside = curve.closed && insidePolygon(cached, point), hit = nearestSegment(cached.edges, point);
    const edge = hit && hit.distance <= margin ? hit : undefined;
    if (inside || edge) return { edge, fill: inside, area: () => cached.area ??= polygonArea(cached.points) };
}

function segmentControl(curve: Curve, index: number, edge: NonNullable<ReturnType<typeof hitCurve>>["edge"]): GeoControl | undefined {
    if (edge) return { role: "segment", path: index, index: curve.nodes.findIndex(node => node.id === edge.edge.from), point: edge.point };
}

export function hitsCurveControl(hit: MapHit): boolean {
    const role = hit.control?.role;
    return role === "vertex" || role === "in" || role === "out" || role === "arc";
}

function hitFaceOutlines(shape: RegionShape | undefined, point: Point): number[] | undefined {
    if (!shape) return;
    if (!shape.containingOutlines) return shape.contains(point) ? [] : undefined;
    const [left, bottom, right, top] = shape.box, [x, y] = point;
    if (x < left || x > right || y < bottom || y > top) return;
    const outlines = shape.containingOutlines(point);
    if (outlines.length) return outlines;
}

type OutlineHit = { outline: number; curve: Curve; hit: CurveHit };

function terrainOutlineHits(node: PlacedGeoNode, shape: RegionShape | undefined, point: Point, scale: number,
    hitAt: (curve: Curve) => CurveHit | undefined, boundary: boolean, selectedOutline?: number): OutlineHit[] {
    if (node.construction.type !== "outline" || shape && selectedOutline === undefined && !nearBox(point, shape.box, 7 / scale)) return [];
    return outlineHits(node.construction.outlines, hitAt, boundary);
}

function outlineHits(outlines: Curve[], hitAt: (curve: Curve) => CurveHit | undefined, boundary: boolean): OutlineHit[] {
    return outlines.flatMap((curve, outline) => {
        const hit = hitAt(curve);
        return hit && (hit.fill || boundary) ? [{ outline, curve, hit }] : [];
    });
}

function nearestOutline(hits: OutlineHit[]): OutlineHit | undefined {
    let edge: OutlineHit | undefined, face: OutlineHit | undefined;
    for (const entry of hits) {
        if (entry.hit.edge && (!edge || entry.hit.edge.distance <= edge.hit.edge!.distance)) edge = entry;
        if (entry.hit.fill && (!face || entry.hit.area() < face.hit.area())) face = entry;
    }
    return edge ?? face;
}

export function nextMapHit(hits: Iterable<MapHit>, selection: SelectionPath | null, alternate = false): ClickHit | undefined {
    let first: MapHit | undefined, normalPath: SelectionPath | undefined;
    for (const hit of hits) {
        first ??= hit;
        if (hit.pointCurve && !alternate) return { ...hit, fullPath: hit.path };
        if (normalPath) return { path: selectionPrefix(hit.path, 1), fullPath: hit.path, normalPath };
        if (!selection) break;
        const shared = commonSelectionLength(hit.path, selection);
        if (!shared) continue;
        const path = hitsCurveControl(hit) ? hit.path : selectionPrefix(hit.path, shared + 1);
        if (!alternate) return { ...hit, path, fullPath: hit.path };
        normalPath = path;
    }
    if (first) return { path: selectionPrefix(first.path, 1), fullPath: first.path, normalPath };
}

export function mapHoverHit(hits: Iterable<MapHit>, selection: SelectionPath | null, paused: SelectionPath | undefined, alternate = false): { hit: ClickHit | undefined; paused: undefined; } | { hit: ClickHit | undefined; paused: SelectionPath; } {
    const hit = nextMapHit(hits, selection, alternate);
    const path = alternate ? hit?.normalPath : hit?.path;
    if (!hit || !paused || !path || path.length !== paused.length || !includesSelection(path, paused) ||
        !alternate && hitsCurveControl(hit)) return { hit, paused: undefined };
    return { hit: alternate ? hit : undefined, paused };
}

export function dragMapHit(hits: Iterable<MapHit>, selection: SelectionPath | null): MapHit | undefined {
    let first: MapHit | undefined;
    for (const hit of hits) {
        first ??= hit;
        if (hit.handle?.kind === "section" && (hit === first || selection && includesSelection(hit.path, selectionPrefix(selection, 1))))
            return hit;
        if (!selection) break;
        if (hitsCurveControl(hit) && (hit.pointCurve || includesSelection(hit.path, geometrySelectionPath(selection)))) return hit;
        if (includesSelection(hit.path, selection)) return { ...hit, path: selection };
    }
    if (first) return { ...first, path: selectionPrefix(first.path, 1) };
}

export function mapControlDrag(hit: MapHit, view: MapView, world: Point): { selection: Selection; control: GeoControl; offset?: Point } | undefined {
    const { root, holder, geometry, leaf, part } = selectionLayers(hit.path);
    if (!root || !leaf) return;
    let control: GeoControl | undefined, selection = root;
    if (part) control = hit.control;
    else if (leaf.kind === "geoNode" || leaf.kind === "element") control = { role: "body", path: 0, index: 0, point: world };
    else if (holder?.group === "centerline" && leaf.kind === "holder") control = { role: "curve", path: -1, index: 0, point: world };
    else if (leaf.kind === "holder" && holder) {
        const node = view.project.design.geoNodes.find(n => n.id === root.id), target = node && holderTarget(node, holder);
        if (target) control = { role: target.kind === "parameter" ? "pointHolder" : target.kind, path: target.index, index: 0,
            point: target.kind === "parameter" ? hit.control?.point ?? world : world };
    }
    else if (geometry) {
        const item = geometryAt(view.authored, geometry.id);
        if (item && "curve" in item) {
            selection = { kind: "geometry", id: geometry.id };
            control = { role: "curve", path: -1, index: 0, point: world };
        }
        else if (item) control = hit.control ?? { role: "parameter", path: 0, index: 0, point: hit.handle?.point ?? item.point };
    }
    if (control) return { selection, control, ...(hit.pointCurve?.offset && { offset: hit.pointCurve.offset }) };
}

export type MapView = Readonly<{
    project: Readonly<ProjectView>;
    layers: Readonly<typeof layerDefaults>;
    grid: Readonly<GridDisplay>;
    displayField: string;
    authored: Design;
    curves: ReturnType<typeof curveGraph>;
    selectionPaths: readonly SelectionPath[];
    hoverPath?: SelectionPath;
    hoverHandle?: "in" | "out" | "arc";
    hoverSelected?: boolean;
    selectionBox?: SelectionBox;
    referenceCurves?: readonly CurvePlacement[];
    referencePoints?: readonly Point[];
    curveChoices?: readonly CurveChoice[];
    hoveredCurveChoice?: string;
    draft?: Readonly<GeoDraft>;
    dragNode?: PlacedGeoNode;
    dragGeometries?: ControlPreview["geometries"];
    dragNodes?: ControlPreview["nodes"];
    dragElements?: ControlPreview["elements"];
    dragControl?: GeoControl;
    dragControlPath?: SelectionPath;
    dragCommitting?: boolean;
    dragSection?: Readonly<{ id: string; index?: number }>;
    sectionRanges?: ReadonlyMap<string, SectionRange>;
    sectionReading?: Readonly<{ section: string; s: number }>;
    profileReading?: Readonly<{ road: string; s: number }>;
    snapGuides?: readonly SnapGuide[];
    dragMark?: Readonly<{ id: string; point: Point }>;
    dragLabel?: Readonly<LabelPreview>;
    selectedIssues?: readonly Issue[];
    issueStart?: number;
}>;

export function showsObject(view: Pick<MapView, "layers" | "selectionPaths" | "hoverPath">, id: string): boolean {
    return view.layers.objects || view.selectionPaths.some(([root]) => root.kind === "element" && root.id === id) ||
        view.hoverPath?.[0].kind === "element" && view.hoverPath[0].id === id;
}

type ResolvedElement = Element<number, "resolved">;
type Building = Extract<ResolvedElement["object"], { type: "building" }>;

function roadLabelOrigin(curve: Curve, edges: readonly Segment[]): Point {
    return midpoint(edges) ?? curve.nodes[0].p;
}

const labelFont = (bold = false): string => (bold ? canvasText.semibold : canvasText.regular) + " " + canvasText.sm + "px " + canvasText.font;
const issueColor = (colors: MapColors, issue: Issue): MapColors["danger" | "warning"] => issue.severity === "error" ? colors.danger : colors.warning;
const line = (ctx: Context, points: Point[], closed = false): void => {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
    if (closed) ctx.closePath();
};

function stroke(ctx: Context, points: Point[], color: string, width: number, dash: number[] = []): void {
    line(ctx, points);
    ctx.strokeStyle = color;
    ctx.lineWidth = width!;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
}

function previewOutline(c: PlacedGeoNode["construction"], tolerance: number): Path2D | undefined {
    if (c.type !== "outline") return;
    const outline = new Path2D();
    for (const path of c.outlines) {
        const edges = flattenPath(path, tolerance);
        if (!edges.length) continue;
        outline.moveTo(...edges[0].a);
        for (const { b } of edges) outline.lineTo(...b);
        outline.closePath();
    }
    return outline;
}

function drawRegionArea(ctx: Context, { path, closed }: ReturnType<typeof regionOutline>, color: string): void {
    if (closed) {
        ctx.fillStyle = color;
        ctx.fill(path, "evenodd");
    }
}

function circle(ctx: Context, x: number, y: number, r: number, fill: string | null, outline?: string | null, width = 1): void {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
    }
    if (outline) {
        ctx.strokeStyle = outline;
        ctx.lineWidth = width!;
        ctx.stroke();
    }
}

function mapText(ctx: Context, colors: MapColors, text: string, x: number, y: number, bold = false, maxWidth?: number): void {
    ctx.font = labelFont(bold);
    ctx.lineJoin = "round";
    ctx.lineWidth = overlay.labelHalo;
    ctx.strokeStyle = colors.bgPanel;
    ctx.strokeText(text, x, y, maxWidth);
    ctx.fillStyle = colors.text;
    ctx.fillText(text, x, y, maxWidth);
}

function textOpacity(fade: TextFade, now: number): number {
    const fraction = clamp((now - fade.start) / textFadeDuration);
    return fade.from + (Number(fade.visible) - fade.from) * fraction;
}

function offsetBox([left, top, right, bottom]: Box, [x, y]: Point): Box {
    return [x + left, y + top, x + right, y + bottom];
}

const sampledTerrains = new WeakMap<Terrain, boolean>();
export function hasSamples(terrain: Terrain): boolean {
    const known = sampledTerrains.get(terrain);
    if (known !== undefined) return known;
    const sampled = Object.values(terrain.fields).some(field => field.defined.some(Boolean));
    sampledTerrains.set(terrain, sampled);
    return sampled;
}

export function showsGeoBoundary(node: PlacedGeoNode, layers: MapView["layers"], empty: boolean): boolean {
    return !isBaseConstruction(node.construction) && (empty || !node.disabled && !!(layers.geoNodes || node.outline));
}

export function showsGeoRegion(node: PlacedGeoNode, layers: MapView["layers"], empty: boolean): boolean {
    return !isBaseConstruction(node.construction) && (showsGeoBoundary(node, layers, empty) || !node.disabled && !!node.fill);
}

export function clampMarkPoint([x, y]: Point, [left, top, right, bottom]: Box, width: number, height: number, obstacles: readonly Box[] = []): Point {
    const fit = (value: number, low: number, high: number): number => low <= high ? clamp(value, low, high) : (low + high) / 2;
    const fitX = (v: number): number => fit(v, -left, width - right), fitY = (v: number): number => fit(v, -top, height - bottom);
    let best: Point = [fitX(x), fitY(y)];
    // Expand the obstacles by the mark's footprint so placement can compare anchor positions.
    const blocked = obstacles.map(([l, t, r, b]): Box => [l - right, t - bottom, r - left, b - top]);
    if (!blocked.some(([l, t, r, b]) => best[0] > l && best[0] < r && best[1] > t && best[1] < b)) return best;
    const xs = [best[0], ...blocked.flatMap(([l, , r]) => [fitX(l), fitX(r)])];
    const ys = [best[1], ...blocked.flatMap(([, t, , b]) => [fitY(t), fitY(b)])];
    let leastCovered = Infinity, nearest = Infinity;
    for (const a of xs) for (const b of ys) {
        const covered = obstacles.reduce((area, [l, t, r, bottomEdge]) => area +
            Math.max(0, Math.min(r, a + right) - Math.max(l, a + left)) *
            Math.max(0, Math.min(bottomEdge, b + bottom) - Math.max(t, b + top)), 0);
        const gap = (a - x) ** 2 + (b - y) ** 2;
        if (covered < leastCovered || covered === leastCovered && gap < nearest) {
            leastCovered = covered;
            nearest = gap;
            best = [a, b];
        }
    }
    return best;
}

export class ProjectMap {
    readonly canvas: HTMLCanvasElement;
    readonly ctx: Context;
    scale = 1;
    referenceScale = 1;
    declare center: Point;
    declare width: number;
    declare height: number;
    declare dpr: number;
    private readonly cameraChanged: () => void;

    markObstacles: Box[] = [];
    textAnimating = false;
    private markBoxes: MarkHit[] = [];
    private labelBoxes: LabelHit[] = [];
    private contourText?: { contours: ReturnType<typeof fieldContours>; camera: readonly number[]; boxes: Box[]; placed: ReturnType<typeof contourLabels> };
    private readonly textFades = new Map<string, TextFade>();
    private readonly labelMetrics = new Map<string, { box: Box; width: number }>();
    private textField?: string;

    constructor(canvas: HTMLCanvasElement, cameraChanged: () => void) {
        this.canvas = canvas;
        this.ctx = canvas.getContext("2d")!;
        this.cameraChanged = cameraChanged;
    }
    frame(terrain: Terrain, reset = false): void {
        if (reset) {
            this.markHandoffs?.clear();
            this.textField = undefined;
        }
        if (reset || !this.center) this.fit(terrain);
    }
    resize(width: number, height: number, dpr: number): boolean {
        if (width === this.width && height === this.height && dpr === this.dpr) return false;
        this.markHandoffs?.clear();
        this.width = width;
        this.height = height;
        this.dpr = dpr;
        this.canvas.width = Math.round(width * dpr);
        this.canvas.height = Math.round(height * dpr);
        return true;
    }
    fit(terrain: Terrain, notify = true): void {
        const g = terrain.grid;
        let box: Box = [g.xMin, g.yMin, g.xMax, g.yMax];
        if (!hasSamples(terrain)) {
            const boxes = [...terrain.regions.values()].map(r => r.shape.box).filter(b => b.every(Number.isFinite));
            if (boxes.length) box = [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])),
                Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))];
        }
        this.center = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
        this.referenceScale = this.scale = Math.min(Math.max(1, this.width - 65) / Math.max(g.step, box[2] - box[0]),
            Math.max(1, this.height - 84) / Math.max(g.step, box[3] - box[1]));
        if (notify) this.cameraChanged();
    }
    zoomFactor(): number {
        return this.scale / this.referenceScale;
    }
    screen(p: Point): Point {
        return [(p[0] - this.center[0]) * this.scale + this.width / 2, (this.center[1] - p[1]) * this.scale + this.height / 2 + 9];
    }
    world(x: number, y: number): Point {
        return [this.center[0] + (x - this.width / 2) / this.scale, this.center[1] - (y - this.height / 2 - 9) / this.scale];
    }
    zoomAt(factor: number, x = this.width / 2, y = this.height / 2): void {
        const before = this.world(x, y);
        this.scale = this.referenceScale * clamp(this.zoomFactor() * factor, .05, 30);
        const after = this.world(x, y);
        this.center[0] += before[0] - after[0];
        this.center[1] += before[1] - after[1];
        this.cameraChanged();
    }
    revealBounds([left, bottom, right, top]: Box, offsets?: Box): void {
        if (![left, bottom, right, top].every(Number.isFinite)) return;
        const [x0, y0] = this.screen([left, top]), [x1, y1] = this.screen([right, bottom]);
        if (offsets) {
            const [l, t, r, b] = offsets;
            if (x0 + l >= 0 && y0 + t >= 0 && x1 + r <= this.width && y1 + b <= this.height) return;
            const margin = 12, width = right - left, height = top - bottom;
            this.scale = Math.min(this.scale,
                width > 0 ? Math.max(1, this.width - (r - l) - margin) / width : Infinity,
                height > 0 ? Math.max(1, this.height - (b - t) - margin) / height : Infinity);
            this.center = [(left + right) / 2 + (l + r) / (2 * this.scale), (bottom + top) / 2 - (9 + (t + b) / 2) / this.scale];
            this.cameraChanged();
        }
        else if (x0 > this.width || x1 < 0 || y0 > this.height || y1 < 0) {
            this.center = [(left + right) / 2, (bottom + top) / 2];
            this.cameraChanged();
        }
    }
    focusBounds([left, bottom, right, top]: Box): void {
        const base = this.referenceScale;
        this.center = [(left + right) / 2, (bottom + top) / 2];
        this.scale = base * clamp(Math.min(this.width * .80 / (base * Math.max(1, right - left)),
            this.height * .72 / (base * Math.max(1, top - bottom))), .5, 5);
        this.cameraChanged();
    }
    panTo(center: Point): void {
        this.center = center;
        this.cameraChanged();
    }
    issueHits(view: MapView, screen: Point): Issue[] {
        return view.layers.issues ? view.project.issues.filter(i => distance(this.screen(i.point), screen) <= 12)
            .sort((a, b) => distance(this.screen(a.point), screen) - distance(this.screen(b.point), screen)) : [];
    }
    private drawIssueShapes(ctx: Context, view: MapView, colors: MapColors): void {
        const chosen = view.selectedIssues?.filter(issue => view.project.issues.includes(issue)) ?? [], scale = this.scale;
        const related = objectIssues({ design: view.authored, issues: view.project.issues }, view.selectionPaths.length === 1 ? view.selectionPaths[0][0] : null);
        for (const issue of [...related.filter(i => !chosen.includes(i)), ...chosen]) {
            const active = chosen.includes(issue), elapsed = performance.now() - (view.issueStart ?? 0);
            ctx.save();
            ctx.globalAlpha = active ? (elapsed < 1500 ? .72 + .28 * Math.cos(elapsed * Math.PI / 250) : 1) : .42;
            circle(ctx, ...issue.point, 8 / scale, null, issueColor(colors, issue), 2 / scale);
            ctx.restore();
        }
    }
    private hoverFor(view: MapView, kind: Selection["kind"], id: string): SelectionPath | undefined {
        const hover = view.hoverPath;
        return hover?.[0].kind === kind && hover[0].id === id ? hover :
            view.selectionBox?.paths.find(([root]) => root.kind === kind && root.id === id);
    }
    private outlineState(view: MapView, kind: LabelTarget["kind"], id: string): HighlightState | undefined {
        const strip = view.draft?.strip;
        if (kind === "geoNode" && strip) {
            if (id === strip.along && strip.outline === undefined || id === strip.within) return "selected";
            if (strip.hovered?.kind === "geo" && strip.hovered.id === id) return "hovered";
            return;
        }
        const selected = view.selectionPaths.some(path => path.length === 1 && path[0].id === id && path[0].kind === kind);
        const hovered = this.hoverFor(view, kind, id)?.length === 1;
        if (hovered && (!selected || view.hoverSelected)) return "hovered";
        if (selected) return "selected";
    }
    sectionLineReading(view: MapView, screen: Point, sections: readonly Section<"resolved">[]): { section: string; s: number; } | undefined {
        if (!sections.length) return;
        const point = this.world(...screen);
        for (let i = sections.length - 1; i >= 0; i--) {
            const { id, points } = sections[i];
            if (!view.layers.sections && !view.selectionPaths.some(([root]) => root.kind === "section" && root.id === id)) continue;
            const hit = sectionLineHit(points, point, this.scale);
            if (hit) return { section: id, s: hit.t * distance(...points) };
        }
    }
    private readonly roadSpines = new WeakMap<Curve, { step: number; segments: Segment[]; stations: Float64Array }>();
    private roadSpine(curve: Curve, step: number): { segments: Segment[]; stations: Float64Array } {
        const cached = this.roadSpines.get(curve);
        if (cached?.step === step) return cached;
        const segments = flattenPath(curve, step / 8), spine = { step, segments, stations: spineStations(segments) };
        this.roadSpines.set(curve, spine);
        return spine;
    }
    roadLineReading(view: MapView, screen: Point, id: string): number | undefined {
        const { design } = view.project, object = design.elements.find(element => element.id === id)?.object;
        if (object?.type !== "road" || !showsObject(view, id)) return;
        const { segments, stations } = this.roadSpine(object.centerline, design.grid.step), point = this.world(...screen);
        const hit = nearestSegment(segments, point);
        if (!hit || hit.distance * this.scale > roadWidth(object.width, this.scale) / 2 + roadEdgeWidth) return;
        const i = segments.indexOf(hit.edge);
        return Math.min(stations[i + 1], stations[i] + distance(hit.edge.a, hit.point));
    }
    *objectHits(view: MapView, screen: Point, purpose: HitPurpose = "select"): Generator<MapHit> {
        const hits = this.hitsOnMap(view, screen, purpose);
        if (purpose !== "menu") {
            yield* hits;
            return;
        }
        const selected = view.selectionPaths.length === 1 ? view.selectionPaths[0][0] : undefined, point = this.world(...screen), covered: MapHit[] = [];
        if (selected) for (let next = hits.next(); !next.done; next = hits.next()) {
            const hit = next.value, root = hit.path[0];
            if (root.kind === selected.kind && root.id === selected.id) {
                yield this.deepestMenuHit(view, point, hit);
                break;
            }
            covered.push(hit);
        }
        for (const hit of covered) yield this.deepestMenuHit(view, point, hit);
        for (const hit of hits) yield this.deepestMenuHit(view, point, hit);
    }
    private *hitsOnMap(view: MapView, screen: Point, purpose: HitPurpose): Generator<MapHit> {
        const { authored, curves, project: { terrain, design }, selectionPaths } = view, scale = this.scale;
        const selectionPath = selectionPaths.at(-1), current = selectionPath ? [selectionPath] : [];
        const p = this.world(...screen), active = selectionLayers(selectionPath), pickingPoint = purpose === "point";
        const linkedSelection = !pickingPoint && active.part && !active.geometry;
        const linkedSection = linkedSelection && purpose === "drag" && active.root?.kind === "section" &&
            design.sections.find(section => section.id === active.root?.id);
        const sectionEnd = linkedSection && linkedSection.points.some(point => distance(point, p) * scale < endpointHitRadius);
        if (linkedSelection && !sectionEnd) {
            const control = this.curvePartHit(view, p, false, current);
            if (control) yield control;
        }
        if (!pickingPoint && active.root?.kind === "element") {
            const hit = this.curvePartHit(view, p, false, current);
            if (hit) yield hit;
        }
        if (pickingPoint) {
            if (view.layers.marks) for (const mark of design.marks.toReversed()) {
                if (mark.follow !== "map" || !hitPointHandle(mark.point, p, scale)) continue;
                const root = { kind: "mark", id: mark.id } as const;
                yield { path: placementSelection(authored, curves, root), handle: { ...root, role: "body", point: mark.point } };
            }
        }
        else for (const handle of this.markHits(...screen)) {
            const root = { kind: "mark", id: handle.id } as const;
            yield { path: placementSelection(authored, curves, root), handle };
        }
        for (const section of design.sections.toReversed()) {
            if (!view.layers.sections && !selectionPaths.some(([root]) => root.kind === "section" && root.id === section.id)) continue;
            const root = { kind: "section", id: section.id } as const;
            const index = distance(section.points[0], p) <= distance(section.points[1], p) ? 0 : 1;
            const endpoints = pickingPoint ? [index, 1 - index] : [index];
            for (const i of endpoints) {
                const point = section.points[i];
                if (distance(point, p) * scale >= endpointHitRadius) continue;
                const holder = holderLayer("endpoints", i);
                yield { path: placementSelection(authored, curves, root, holder), handle: { ...root, role: "vertex", index: i, point } };
            }
            if (!pickingPoint && sectionLineHit(section.points, p, scale)) yield { path: [root] };
        }
        const empty = !hasSamples(terrain), tolerance = design.grid.step / 8;
        const curveHit = (curve: Curve): CurveHit | undefined => {
            const hit = hitCurve(curve, p, scale, tolerance, purpose === "menu" ? pointHandleHitRadius : curveHitRadius);
            if (purpose !== "menu" || !hit?.edge || hit.edge.distance * scale <= curveHitRadius || hitCurveVertex(curve, p, scale)) return hit;
            if (hit.fill) return { ...hit, edge: undefined };
        };
        const controlHit = pickingPoint || linkedSelection ? undefined : this.curvePartHit(view, p, false, current);
        if (!pickingPoint && active.root?.kind === "geometry") {
            const item = geometryAt(design, active.root.id);
            if (controlHit) yield controlHit;
            else if (item) {
                const path: SelectionPath = [active.root];
                const hit = "curve" in item ? this.curveBranch(view, path, item.curve, p, -1, "curve", curveHit(item.curve)) :
                    hitPointHandle(item.point, p, scale) ? { path } : undefined;
                if (hit) yield hit;
            }
        }
        if (view.layers.geometry) for (const [id, item] of Object.entries(design.geometry).reverse()) {
            if (!item.independent || !pickingPoint && active.root?.kind === "geometry" && active.root.id === id) continue;
            const path: SelectionPath = [{ kind: "geometry", id }];
            if ("point" in item) {
                if (hitPointHandle(item.point, p, scale)) yield { path };
            }
            else if (!pickingPoint) {
                const hit = this.curveBranch(view, path, item.curve, p, -1, "curve", curveHit(item.curve));
                if (hit) yield hit;
            }
        }
        if (!pickingPoint) for (const type of ["building", "road"] as const) {
            for (const element of design.elements.toReversed()) {
                if (element.object.type !== type || !showsObject(view, element.id)) continue;
                const outline = active.root?.id === element.id && active.holder?.group === "outlines" ? active.holder.index : undefined;
                const hit = type === "building" ? this.hitBuilding(view, element, p, outline) : this.hitRoad(view, element, p);
                if (hit) yield hit;
            }
        }
        for (let i = design.geoNodes.length - 1; i >= 0; i--) {
            const node = design.geoNodes[i], root = { kind: "geoNode", id: node.id } as const;
            if (isBaseConstruction(node.construction)) continue;
            const selected = active.root?.kind === "geoNode" && active.root.id === node.id;
            if (selected && controlHit) {
                yield controlHit;
                continue;
            }
            let parameter: MapHit | undefined, selectedHolder: MapHit | undefined;
            function matches(holder: HolderLayer): boolean {
                return selected && active.holder?.group === holder.group && active.holder.index === holder.index;
            }
            if (showsParameterGeometry(view, node)) {
                for (const [index, point] of parameterPoints(node).reverse()) {
                    const holder = holderForTarget(node, { kind: "parameter", index });
                    if (!holder || !hitPointHandle(point, p, scale)) continue;
                    const hit = { path: placementSelection(authored, curves, root, holder), control: { role: "parameter", path: index, index: 0, point } } satisfies MapHit;
                    if (pickingPoint) yield hit;
                    else {
                        parameter ??= hit;
                        if (matches(holder)) selectedHolder = hit;
                    }
                }
                if (pickingPoint) continue;
                for (const [index, curve] of pathEntries(node).reverse()) {
                    if (index >= 0) continue;
                    const holder = holderForTarget(node, { kind: "curve", index });
                    if (!holder || parameter && !matches(holder)) continue;
                    const hasHit = curveHit(curve);
                    if (!hasHit) continue;
                    const path = placementSelection(authored, curves, root, holder);
                    const hit = this.curveBranch(view, path, curve, p, index, "curve", hasHit);
                    if (!hit) continue;
                    parameter ??= hit;
                    if (matches(holder)) selectedHolder = hit;
                }
            }
            if (pickingPoint) continue;
            const shape = terrain.regions.get(node.id)?.shape, enabled = !node.disabled || empty;
            const canHitBoundary = selected || showsGeoRegion(node, view.layers, empty);
            const selectedOutline = selected && active.holder?.group === "outlines" ? active.holder.index : undefined;
            const outlines = (selected || !parameter) && (enabled || canHitBoundary) ?
                terrainOutlineHits(node, shape, p, scale, curveHit, canHitBoundary, selectedOutline) : [];
            const current = outlines.find(entry => entry.outline === selectedOutline);
            if (current && (purpose === "drag" || current.hit.edge || !parameter)) {
                const path = placementSelection(authored, curves, root, holderLayer("outlines", current.outline));
                selectedHolder = this.curveBranch(view, path, current.curve, p, current.outline, "outline", current.hit);
            }
            const hit = selectedHolder ?? parameter;
            if (hit) yield hit;
            else {
                const nearest = nearestOutline(outlines);
                if (nearest) {
                    const path = placementSelection(authored, curves, root, holderLayer("outlines", nearest.outline));
                    yield this.curveBranch(view, path, nearest.curve, p, nearest.outline, "outline", nearest.hit)!;
                }
                else if (enabled && hitFaceOutlines(shape, p)) yield { path: [root] };
            }
        }
    }
    private hitBuilding(view: MapView, { id, object }: ResolvedElement, point: Point, active?: number): MapHit | undefined {
        if (object.type !== "building") return;
        const hits = outlineHits(object.outlines, curve => hitCurve(curve, point, this.scale, view.project.design.grid.step / 8), true);
        const edges = hits.filter(entry => entry.hit.edge);
        const filled = hits.filter(entry => entry.hit.fill);
        const entry = nearestOutline(edges) ?? (filled.length % 2 ?
            filled.find(entry => entry.outline === active) ?? nearestOutline(filled) : undefined);
        if (!entry) return;
        const root = { kind: "element", id } as const;
        const path = placementSelection(view.authored, view.curves, root, holderLayer("outlines", entry.outline));
        return this.curveBranch(view, path, entry.curve, point, entry.outline, "outline", entry.hit);
    }
    private hitRoad(view: MapView, { id, object }: ResolvedElement, point: Point): MapHit | undefined {
        if (object.type !== "road") return;
        const { centerline, width } = object, tolerance = view.project.design.grid.step / 8;
        const hit = hitCurve(centerline, point, this.scale, tolerance, Math.max(curveHitRadius, roadWidth(width, this.scale) / 2));
        if (!hit?.edge) return;
        const root = { kind: "element", id } as const;
        if (hit.edge.distance * this.scale > curveHitRadius) return { path: [root] };
        const path = placementSelection(view.authored, view.curves, root, holderLayer("centerline"));
        return this.curveBranch(view, path, centerline, point, -1, "curve", hit);
    }
    selectionHit(view: MapView, screen: Point, type: SelectionType, mode: "toggle" | "add" | "selected"): MapHit | undefined {
        let first: MapHit | undefined;
        for (const hit of this.hitsOfType(view, screen, type)) {
            const selected = view.selectionPaths.some(path => sameSelection(path, hit.path));
            if (mode === "add" ? !selected : selected) return hit;
            first ??= hit;
        }
        return mode === "toggle" ? first : undefined;
    }
    *hitsOfType(view: MapView, screen: Point, type: SelectionType): Generator<MapHit> {
        yield* this.selectionHits(view, type, { screen });
    }
    hitsInRect(view: MapView, box: Box, type: SelectionType, excludeSelected = false): SelectionPath[] {
        const seen = new Set(excludeSelected ? view.selectionPaths.map(path => selectionPlacementKey(view, path)) : []);
        const paths: SelectionPath[] = [];
        for (const { path } of this.selectionHits(view, type, { box })) {
            const key = selectionPlacementKey(view, path);
            if (seen.has(key)) continue;
            seen.add(key);
            paths.push(path);
        }
        return paths;
    }
    private *selectionHits(view: MapView, type: SelectionType, target: ({ screen: Point } | { box: Box })): Generator<MapHit> {
        const { authored, curves, project: { terrain, design }, selectionPaths } = view, scale = this.scale;
        const rect = "box" in target ? target.box : undefined;
        const point = "screen" in target ? this.world(...target.screen) : undefined;
        const worldBox = rect && bounds([this.world(rect[0], rect[1]), this.world(rect[2], rect[3])]);
        const tolerance = design.grid.step / 8, displayedTolerance = displayCurveTolerance(tolerance, scale);
        const hitsPoint = (at: Point, radius?: number): boolean => worldBox ? nearBox(at, worldBox, 0) :
            radius === undefined ? hitPointHandle(at, point!, scale) : distance(at, point!) * scale < radius;
        const ofType = (path: SelectionPath): SelectionPath | undefined => {
            for (let depth = path.length; depth > 0; depth--) {
                const prefix = selectionPrefix(path, depth);
                if (selectionType(authored, prefix) === type) return prefix;
            }
        };
        const curveHit = (curve: Curve): CurveHit | undefined => point &&
            hitCurve(curve, point, scale, tolerance, type === "vertex" ? pointHandleHitRadius : curveHitRadius);
        function* curveParts(path: SelectionPath, curve: Curve, index: number, role: "outline" | "curve", hit = curveHit(curve)): Generator<MapHit> {
            if (worldBox) {
                if (type === "vertex" || type === "segment") {
                    for (let i = curve.nodes.length - 1; i >= 0; i--) {
                        const { p, id } = curve.nodes[i];
                        if (type === "vertex" ? hitsPoint(p) : containsBox(worldBox, segmentBounds(flattenSegment(curve, i, displayedTolerance))))
                            yield { path: [...path, { kind: type, nodeId: id }] };
                    }
                }
                else {
                    const matching = ofType(path), box = matching && displayedCurve(curve, scale, tolerance)?.box;
                    if (matching && box && containsBox(worldBox, box)) yield { path: matching };
                }
                return;
            }
            if (!point || !hit) return;
            const vertex = type === "vertex" && hitCurveVertex(curve, point, scale);
            const part = vertex ? { ...vertex, path: index } : type === "segment" ? segmentControl(curve, index, hit.edge) : undefined;
            const matching = ofType(part ? withCurvePart(path, curve, part) : path);
            if (matching) yield { path: matching, control: part ?? { role, path: index, index: 0, point } };
        }
        const drawsRoot = ([root]: SelectionPath, kind: Selection["kind"], id: string): boolean => root.kind === kind && root.id === id;

        for (const hit of this.markBoxes.toReversed()) {
            if ("screen" in target && !hitsMark(hit, target.screen)) continue;
            const { mark: handle } = hit;
            const root = { kind: "mark", id: handle.id } as const;
            const path = ofType(placementSelection(authored, curves, root));
            if (!path) continue;
            const matches = rect ? path.length === 1 ? containsBox(rect, hit.drawnBox) :
                nearBox(hit.anchor ?? this.markScreen(design.marks.find(mark => mark.id === handle.id)!), rect, 0) :
                path.length === 1 || hitsPoint(handle.point);
            if (matches) yield { path, handle };
        }
        for (const section of design.sections.toReversed()) {
            if (!view.layers.sections && !selectionPaths.some(path => drawsRoot(path, "section", section.id))) continue;
            const root = { kind: "section", id: section.id } as const;
            if (type === "section") {
                if (rect ? this.sectionInRect(view, section, rect) :
                    sectionLineHit(section.points, point!, scale) || section.points.some(end => hitsPoint(end, endpointHitRadius)))
                    yield { path: [root] };
                continue;
            }
            const endpoints = point && distance(section.points[0], point) <= distance(section.points[1], point) ? [0, 1] : [1, 0];
            for (const index of endpoints) {
                const end = section.points[index];
                if (!hitsPoint(end, endpointHitRadius)) continue;
                const path = ofType(placementSelection(authored, curves, root, holderLayer("endpoints", index)));
                if (path) yield { path, handle: { ...root, role: "vertex", point: end, index } };
            }
        }
        if (type === "point" || type === "curve" || type === "vertex" || type === "segment")
            for (const [id, item] of Object.entries(design.geometry).reverse()) {
                if (!(view.layers.geometry && item.independent) && !selectionPaths.some(path => drawsRoot(path, "geometry", id))) continue;
                const path: SelectionPath = [{ kind: "geometry", id }];
                if ("curve" in item) yield* curveParts(path, item.curve, -1, "curve");
                else if (type === "point" && hitsPoint(item.point)) yield { path };
            }
        if (type === "building" || type === "outlines" || type === "curve" || type === "vertex" || type === "segment") {
            for (const element of design.elements.toReversed()) {
                const { id, object } = element;
                if (object.type !== "building" || !showsObject(view, id)) continue;
                const root = { kind: "element", id } as const;
                if (type === "building") {
                    if (worldBox) {
                        const box = this.buildingRegion(object, terrain).shape.box, edge = .75 / scale;
                        if (containsBox(worldBox, [box[0] - edge, box[1] - edge, box[2] + edge, box[3] + edge])) yield { path: [root] };
                    }
                    else if (point && this.hitBuilding(view, element, point)) yield { path: [root] };
                }
                else for (const [index, curve] of object.outlines.entries()) {
                    yield* curveParts(placementSelection(authored, curves, root, holderLayer("outlines", index)), curve, index, "outline");
                }
            }
        }
        if (type === "road" || type === "centerline" || type === "curve" || type === "vertex" || type === "segment") {
            for (const element of design.elements.toReversed()) {
                if (element.object.type !== "road" || !showsObject(view, element.id)) continue;
                const { centerline, width } = element.object, root = { kind: "element", id: element.id } as const;
                if (type === "road") {
                    if (rect) {
                        const edges = displayedCurve(centerline, scale, tolerance)?.edges ?? [];
                        const box = roadBandBounds(edges.map(({ a, b }) => ({ a: this.screen(a), b: this.screen(b) })), roadWidth(width, scale) / 2 + roadEdgeWidth);
                        if (box && containsBox(rect, box)) yield { path: [root] };
                    }
                    else if (point && this.hitRoad(view, element, point)) yield { path: [root] };
                }
                else yield* curveParts(placementSelection(authored, curves, root, holderLayer("centerline")), centerline, -1, "curve");
            }
        }
        if (type === "input" || type === "field" || type === "text" || type === "scale" || type === "section" || type === "endpoints" ||
            type === "road" || type === "building" || type === "centerline") return;
        const empty = !hasSamples(terrain);
        for (const node of design.geoNodes.toReversed()) {
            if (isBaseConstruction(node.construction)) continue;
            const root = { kind: "geoNode", id: node.id } as const;
            const shape = terrain.regions.get(node.id)?.shape, enabled = !node.disabled || empty;
            const visible = showsGeoRegion(node, view.layers, empty);
            const selected = selectionPaths.filter(path => drawsRoot(path, "geoNode", node.id));
            const parameters = showsParameterGeometry(view, node);
            if (rect && type === "geoNode") {
                if (this.landformInRect(node, rect, enabled || selected.length ? shape : undefined, parameters, tolerance))
                    yield { path: [root] };
                continue;
            }
            let hitParameter = false;
            if (parameters) {
                for (const [index, at] of parameterPoints(node).reverse()) {
                    if (!hitsPoint(at)) continue;
                    const holder = holderForTarget(node, { kind: "parameter", index });
                    if (!holder) continue;
                    const path = ofType(placementSelection(authored, curves, root, holder));
                    if (!path) continue;
                    hitParameter = true;
                    yield { path, control: { role: "parameter", path: index, index: 0, point: at } };
                    if (type === "geoNode") break;
                }
                if (type === "geoNode" && hitParameter) continue;
                for (const [index, curve] of pathEntries(node).reverse()) {
                    if (index >= 0) continue;
                    const holder = holderForTarget(node, { kind: "curve", index });
                    const path = holder && placementSelection(authored, curves, root, holder);
                    if (!path) continue;
                    for (const hit of curveParts(path, curve, index, "curve")) {
                        hitParameter = true;
                        yield hit;
                    }
                    if (type === "geoNode" && hitParameter) break;
                }
            }
            if (type === "geoNode" && hitParameter) continue;
            const outlineVisible = (holder: HolderLayer): boolean =>
                visible || selected.some(path => path.length === 1 || includesSelection(path, [root, holder]));
            if (rect) {
                if (node.construction.type === "outline") for (let i = node.construction.outlines.length - 1; i >= 0; i--) {
                    const holder = holderLayer("outlines", i);
                    if (outlineVisible(holder))
                        yield* curveParts(placementSelection(authored, curves, root, holder), node.construction.outlines[i], i, "outline");
                }
                continue;
            }
            if (!point) continue;
            const outlines = terrainOutlineHits(node, shape, point, scale, curveHit, visible || !!selected.length);
            outlines.sort((a, b) => (a.hit.edge?.distance ?? Infinity) - (b.hit.edge?.distance ?? Infinity) ||
                (a.hit.edge ? b.outline - a.outline : a.hit.area() - b.hit.area()));
            let hitOutline = false;
            for (const { outline, curve, hit } of outlines) {
                const holder = holderLayer("outlines", outline);
                if (!outlineVisible(holder) && !(type === "geoNode" && enabled && hit.fill)) continue;
                const part = curveParts(placementSelection(authored, curves, root, holder), curve, outline, "outline", hit).next().value;
                if (!part) continue;
                yield part;
                hitOutline = true;
                if (type === "geoNode") break;
            }
            if (type === "geoNode" && !hitOutline && enabled && hitFaceOutlines(shape, point)) yield { path: [root] };
        }
    }
    private labelInRect(kind: LabelTarget["kind"], id: string, rect: Box): boolean {
        const label = this.labelBoxes.find(label => label.kind === kind && label.id === id);
        return !label || containsBox(rect, label.box);
    }
    private landformInRect(node: ResolvedGeoNode, rect: Box, shape: RegionShape | undefined, parameters: boolean, tolerance: number): boolean {
        const parts: Box[] = [], scale = this.scale;
        if (shape) {
            const [left, bottom, right, top] = drawnRegionBounds(shape);
            if (left <= right && bottom <= top) parts.push([...this.screen([left, top]), ...this.screen([right, bottom])]);
        }
        if (parameters) {
            for (const [, at] of parameterPoints(node)) {
                const point = this.screen(at);
                parts.push(padBox([...point, ...point], overlay.handleRadius + overlay.handleOutline / 2));
            }
            for (const [index, curve] of pathEntries(node)) {
                if (index >= 0) continue;
                const box = displayedCurve(curve, scale, tolerance)?.box;
                if (box) parts.push([...this.screen([box[0], box[3]]), ...this.screen([box[2], box[1]])]);
            }
            if (node.function.type === "coast" && node.function.harbor.radius > 0) {
                const point = this.screen(node.function.harbor.center);
                parts.push(padBox([...point, ...point], node.function.harbor.radius * scale));
            }
        }
        return parts.length > 0 && parts.every(part => containsBox(rect, part)) && this.labelInRect("geoNode", node.id, rect);
    }
    private sectionInRect(view: MapView, section: Section<"resolved">, rect: Box): boolean {
        const points = section.points.map(point => this.screen(point));
        const handles = padBox(bounds(points), overlay.handleRadius + overlay.handleOutline / 2);
        return containsBox(rect, handles) && this.labelInRect("section", section.id, rect) &&
            this.sectionRangeTicks(view, section, points).every(tick => containsBox(rect, bounds(tick)));
    }
    private sectionRangeTicks(view: MapView, section: Section<"resolved">, [a, b]: Point[]): [Point, Point][] {
        const range = view.sectionRanges?.get(section.id), pixels = distance(a, b);
        if (!range || !pixels) return [];
        const length = distance(...section.points), [start, end] = visibleSectionRange(length, range);
        if (start === 0 && end === length) return [];
        const nx = (a[1] - b[1]) * 6 / pixels, ny = (b[0] - a[0]) * 6 / pixels;
        return [start, end].map(s => {
            const [x, y] = mixPoint(a, b, s / length);
            return [[x - nx, y - ny], [x + nx, y + ny]];
        });
    }
    private deepestMenuHit(view: MapView, point: Point, hit: MapHit): MapHit {
        const root = hit.path[0], { design } = view.project;
        if (hit.pointCurve || hit.control?.role === "parameter") return hit;
        const element = root.kind === "element" ? design.elements.find(item => item.id === root.id) : undefined;
        const owner = element ?? (
            root.kind === "geoNode" ? design.geoNodes.find(node => node.id === root.id) : root.kind === "geometry" ? geometryAt(design, root.id) : undefined);
        if (!owner || "point" in owner) return hit;
        let best = hit, priority = hitsCurveControl(hit) ? 0 : 1;
        let gap = priority === 0 ? distance(point, hit.control!.point) : Infinity;
        for (const [index, curve] of pathEntries(owner)) {
            const vertex = hitCurveVertex(curve, point, this.scale), rank = vertex ? 0 : 1;
            if (rank > priority) continue;
            const control = vertex ? { ...vertex, path: index } :
                segmentControl(curve, index, hitCurve(curve, point, this.scale, design.grid.step / 8)?.edge);
            if (!control) continue;
            const distanceToPart = distance(point, control.point);
            if (rank === priority && distanceToPart > gap) continue;
            const holder = "object" in owner ? holderLayer(index < 0 ? "centerline" : "outlines", Math.max(0, index)) :
                "curve" in owner ? undefined : holderForTarget(owner, { kind: index >= 0 ? "outline" : "curve", index });
            const path = placementSelection(view.authored, view.curves, root, holder);
            best = { path: withCurvePart(path, curve, control), control };
            priority = rank;
            gap = distanceToPart;
        }
        return best;
    }
    curvePartHit(view: MapView, point: Point, includeSegments = false, paths = view.selectionPaths): MapHit | undefined {
        const targets = visibleControlCurves(view, false, paths), tolerance = view.project.design.grid.step / 8;
        let best: { target: typeof targets[number]; control: GeoControl } | undefined, bestGap = Infinity;
        for (const target of targets) {
            const { curve, index, pointPlacement } = target;
            const handle = hitGeoControl({ label: "", curve }, point, this.scale);
            if (handle?.role === "vertex" && curve.nodes[handle.index].id === pointPlacement?.nodeId) continue;
            const hasHandle = best && best.control.role !== "segment";
            const control = handle ? { ...handle, path: index } : includeSegments && !hasHandle ?
                segmentControl(curve, index, hitCurve(curve, point, this.scale, tolerance)?.edge) : undefined;
            if (!control) continue;
            const gap = distance(point, control.point);
            if (handle && !hasHandle || gap <= bestGap) {
                best = { target, control };
                bestGap = gap;
            }
        }
        if (!best) return;
        const { target: { curve, path, pointPlacement }, control } = best;
        if (pointPlacement) {
            return { path: withCurvePart([{ kind: "geometry", id: pointPlacement.id }], curve, control), control,
                pointCurve: { placement: path, offset: pointPlacement.offset } };
        }
        return { path: withCurvePart(path, curve, control), control };
    }
    private curveBranch(view: MapView, path: SelectionPath, curve: Curve, point: Point, index: number,
        role: "outline" | "curve", hit: ReturnType<typeof hitCurve>): MapHit | undefined {
        if (!hit) return;
        const part = view.selectionPaths.some(active => includesSelection(active, path)) && segmentControl(curve, index, hit.edge);
        if (part) return { path: withCurvePart(path, curve, part), control: part };
        return { path, control: { role, path: index, index: 0, point } };
    }
    pickPoint(view: MapView, placements: readonly CurvePlacement[], point: Point, current: PointChoice["reference"]): PointChoice | undefined {
        for (const { path, control, handle } of this.objectHits(view, this.screen(point), "point")) {
            const { root, holder } = selectionLayers(path);
            if (!root) continue;
            const placement = selectionPlacement(view.authored, view.curves, root, holder);
            const item = root.kind === "geometry" ? geometryAt(view.authored, root.id) : undefined;
            const reference = placement?.point ?? (item && "point" in item ? { point: root.id } : undefined);
            const position = control?.point ?? handle?.point ?? (item && "point" in item ? item.point : undefined);
            if (reference && position && !samePointSource(reference, current))
                return { reference, point: position };
        }
        let best: PointChoice | undefined, gap = Infinity;
        for (const { id, curve, offset } of placements) {
            const control = hitCurveVertex(curve, point, this.scale, "node" in current && current.curve === id ? current.node : undefined);
            if (!control) continue;
            const distanceToNode = distance(point, control.point);
            if (distanceToNode >= gap) continue;
            gap = distanceToNode;
            best = { reference: { curve: id, node: curve.nodes[control.index].id, ...(offset?.some(Boolean) && { offset }) }, point: control.point };
        }
        return best;
    }
    pickCurve(choices: readonly CurveChoice[], point: Point, tolerance: number): string | undefined {
        let key: string | undefined, faceArea = Infinity, gap = Infinity;
        for (const choice of choices) for (const { curve } of choice.placements) {
            const hit = hitCurve(curve, point, this.scale, tolerance, curve.closed ? 5 : 8);
            if (!hit) continue;
            if (curve.closed) {
                const size = hit.area();
                if (size < faceArea) {
                    key = choice.key;
                    faceArea = size;
                }
            }
            else if (faceArea === Infinity && hit.edge && hit.edge.distance < gap) {
                key = choice.key;
                gap = hit.edge.distance;
            }
        }
        return key;
    }
    *terrainHits({ project: { design, terrain }, layers, draft }: MapView, point: Point, before = design.geoNodes.length): Generator<{ id: string; outline?: number }, void> {
        const empty = !hasSamples(terrain), tolerance = design.grid.step / 8, scale = this.scale;
        const hitAt = (curve: Curve): CurveHit | undefined => hitCurve(curve, point, scale, tolerance);
        for (let i = Math.min(before, design.geoNodes.length) - 1; i >= 0; i--) {
            const node = design.geoNodes[i], shape = terrain.regions.get(node.id)?.shape;
            if (isBaseConstruction(node.construction) || node.disabled && !empty) continue;
            const boundary = node.id === draft?.strip?.along || showsGeoRegion(node, layers, empty);
            const outline = nearestOutline(terrainOutlineHits(node, shape, point, scale, hitAt, boundary));
            const containing = outline ? undefined : hitFaceOutlines(shape, point);
            if (outline || containing) yield { id: node.id, outline: outline?.outline ?? containing?.[0] };
        }
    }
    private readonly baseOutlines = new WeakMap<RegionShape, ReturnType<typeof tracePaths>>();
    private drawObjectBases(view: MapView, colors: MapColors): void {
        const { ctx, dpr } = this, { regions } = view.project.terrain;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (const [root] of view.selectionPaths) {
            if (root.kind !== "element") continue;
            const base = findElementBase(view.authored, root.id);
            const shape = base && !base.disabled ? regions.get(base.id)?.shape : undefined;
            const data = shape && shapeData(shape);
            if (!shape || data?.type === "building" && !data.apron) continue;
            let outline = this.baseOutlines.get(shape);
            if (!outline) {
                outline = tracePaths(shape.boundary().flat(), view.project.terrain.grid.step / (8 * Math.SQRT2));
                this.baseOutlines.set(shape, outline);
            }
            drawDerivedLine(ctx, colors, () => {
                for (const { points, closed } of outline) {
                    ctx.moveTo(...this.screen(points[0]));
                    for (let i = 1; i < points.length; i++) ctx.lineTo(...this.screen(points[i]));
                    if (closed) ctx.closePath();
                }
            });
        }
        ctx.restore();
    }
    private roadLayer?: OffscreenCanvas;
    private drawRoads(view: MapView, colors: MapColors): void {
        const { design } = view.project, { ctx, dpr, scale } = this;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        for (const { id, object } of design.elements) {
            if (object.type !== "road" || !showsObject(view, id)) continue;
            const moved = view.dragElements?.get(id)?.object;
            const curve = moved?.type === "road" ? moved.centerline : object.centerline;
            const visible = displayedCurve(curve, scale, design.grid.step / 8);
            const width = roadWidth(object.width, scale);
            if (!visible || !nearBox(this.center, visible.box, (Math.max(this.width, this.height) + width) / scale)) continue;
            const edges = visible.edges.map(({ a, b }) => ({ a: this.screen(a), b: this.screen(b) }));
            const state = this.outlineState(view, "element", id);
            this.roadLayer ??= new OffscreenCanvas(1, 1);
            paintRoadBand(ctx, this.roadLayer, edges, width, dpr, colors, state);
        }
        ctx.restore();
    }
    private buildingRegions = new WeakMap<Building["outlines"], { grid: Terrain["grid"]; region: Region }>();
    private buildingRegion(object: Building, { grid }: Terrain): Region {
        const { outlines } = object, cached = this.buildingRegions.get(outlines);
        if (cached?.grid === grid) return cached.region;
        const tolerance = grid.step / 8, shape = rebuildShape(outlineData(outlines, tolerance), new Map(), tolerance);
        const region = rasterRegion(grid, shape);
        this.buildingRegions.set(outlines, { grid, region });
        return region;
    }
    private drawBuildings(view: MapView, colors: MapColors): void {
        const { ctx, scale } = this, { design } = view.project;
        const tolerance = displayCurveTolerance(design.grid.step / 8, scale);
        ctx.save();
        ctx.lineJoin = "round";
        for (const { id, object } of design.elements) {
            if (object.type !== "building" || !showsObject(view, id)) continue;
            const moved = view.dragElements?.get(id)?.object, outlines = moved?.type === "building" ? moved.outlines : object.outlines;
            const path = previewOutline({ type: "outline", outlines }, tolerance)!;
            if (outlines !== object.outlines && !view.dragCommitting) {
                ctx.strokeStyle = colors.dragOrigin;
                ctx.lineWidth = overlay.selectedWidth / scale;
                ctx.stroke(previewOutline({ type: "outline", outlines: object.outlines }, tolerance)!);
            }
            ctx.fillStyle = colors.building;
            ctx.fill(path, "evenodd");
            ctx.strokeStyle = colors.buildingEdge;
            ctx.lineWidth = 1.5 / scale;
            ctx.stroke(path);
            const state = this.outlineState(view, "element", id);
            if (state) strokeHighlight(ctx, colors, state, overlay.selectedWidth / scale, () => ctx.stroke(path));
        }
        ctx.restore();
    }
    draw(view: MapView, theme: Theme): void {
        if (!this.width || !this.center) return;
        const colors = mapColors[theme], base = baseMap[theme], contourColors = contourStyle[theme];
        const ctx = this.ctx,
            { terrain: t, design: d } = view.project,
            g = t.grid,
            scale = this.scale,
            origin = this.screen([0, 0]), empty = !hasSamples(t);
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.fillStyle = interfaceColors[theme].bgApp;
        ctx.fillRect(0, 0, this.width, this.height);
        ctx.save();
        ctx.translate(...origin);
        ctx.scale(scale, -scale);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const samples = Object.hasOwn(t.fields, view.displayField) && t.fields[view.displayField];
        const raster = view.displayField === heightId ? relief(t, theme) : samples && fieldFill(g, samples, theme);
        if (raster) {
            ctx.save();
            ctx.translate(g.xMin, g.yMax);
            ctx.scale(1, -1);
            ctx.drawImage(raster, 0, 0, g.xMax - g.xMin, g.yMax - g.yMin);
            ctx.restore();
        }
        if (view.layers.grid) this.drawGrid(ctx, view, scale, base);
        const { dragNodes, selectionPaths, selectionBox } = view, hovered = view.hoverPath?.[0];
        const draggedRegions = new Set(selectionPaths.flatMap(path =>
            path.length === 1 && path[0].kind === "geoNode" && hasOutlinePreview(dragNodes?.get(path[0].id)?.paths) ? [path[0].id] : []));
        const movedOutlines = dragNodes && new Map<string, Path2D>();
        for (const n of d.geoNodes) {
            if (isBaseConstruction(n.construction) || n.disabled && !empty) continue;
            const preview = dragNodes?.get(n.id), moved = preview && hasOutlinePreview(preview.paths) ?
                previewOutline(preview.node.construction, g.step / 8) : undefined;
            if (!moved && !showsGeoRegion(n, view.layers, empty)) continue;
            const region = t.regions.get(n.id)!;
            if (moved) movedOutlines!.set(n.id, moved);
            if (n.fill && !empty) {
                if (moved) {
                    ctx.fillStyle = n.fill;
                    ctx.fill(moved, "evenodd");
                }
                else drawRegionArea(ctx, regionOutline(region, g.step), n.fill);
            }
            if (!draggedRegions.has(n.id) && (moved || showsGeoBoundary(n, view.layers, empty))) {
                ctx.strokeStyle = moved ? colors.accentHover : base.boundary;
                ctx.lineWidth = overlay.boundaryWidth / scale;
                ctx.stroke(moved ?? regionOutline(region, g.step).path);
            }
        }
        const contours = view.layers.contours && samples ? fieldContours(g, samples, fieldPrecision(fieldSettings(d.fields, view.displayField)), scale) : undefined;
        contours?.paths.forEach((path, rank) => {
            if (!path) return;
            ctx.strokeStyle = contourColors.lines[rank] ?? contourColors.zero;
            ctx.lineWidth = (contourStyle.lines[rank]?.width ?? contourStyle.zeroWidth) / scale;
            ctx.stroke(path);
        });
        const outlined = new Set<string>();
        for (const [root] of selectionPaths) if (root.kind === "geoNode") outlined.add(root.id);
        const strip = view.draft?.strip;
        if (strip) for (const id of [strip.along, strip.within, strip.hovered?.kind === "geo" ? strip.hovered.id : undefined])
            if (id !== undefined) outlined.add(id);
        if (hovered?.kind === "geoNode") outlined.add(hovered.id);
        for (const [root] of selectionBox?.paths ?? []) if (root.kind === "geoNode") outlined.add(root.id);
        for (const id of outlined) {
            const r = t.regions.get(id), state = this.outlineState(view, "geoNode", id);
            const shape = r && shapeData(r.shape);
            if (!r || !state || shape && isBaseConstruction(shape)) continue;
            const outline = regionOutline(r, g.step);
            strokeHighlight(ctx, colors, state, overlay.selectedWidth / scale, () => {
                if (draggedRegions.has(id) && !view.dragCommitting) {
                    ctx.strokeStyle = colors.dragOrigin;
                    ctx.stroke(outline.path);
                    ctx.strokeStyle = colors.accent;
                }
                ctx.stroke(movedOutlines?.get(id) ?? outline.path);
            });
        }
        this.drawObjectBases(view, colors);
        this.drawRoads(view, colors);
        this.drawBuildings(view, colors);
        this.drawIssueShapes(ctx, view, colors);
        ctx.restore();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        drawParameterGeometry(this, view, colors);
        ctx.save();
        ctx.lineCap = "round";
        for (const sec of d.sections) {
            if (!view.layers.sections && !this.hoverFor(view, "section", sec.id) &&
                !selectionPaths.some(([root]) => root.kind === "section" && root.id === sec.id)) continue;
            const points = sec.points.map(p => this.screen(p)), state = this.outlineState(view, "section", sec.id);
            if (state) strokeHighlight(ctx, colors, state, overlay.selectedWidth, () => {
                line(ctx, points);
                ctx.stroke();
            });
            else stroke(ctx, points, base.sectionLine, .85, [...overlay.dash]);
            const ticks = this.sectionRangeTicks(view, sec, points);
            if (ticks.length) drawDerivedLine(ctx, colors, () => {
                for (const [a, b] of ticks) {
                    ctx.moveTo(...a);
                    ctx.lineTo(...b);
                }
            });
        }
        const sectionReading = view.sectionReading;
        const readingLine = sectionReading && d.sections.find(section => section.id === sectionReading.section);
        if (readingLine) {
            const length = distance(...readingLine.points);
            if (length) drawDerivedPoint(ctx, colors, ...this.screen(mixPoint(...readingLine.points, clamp(sectionReading.s / length))));
        }
        const profile = view.profileReading, road = profile && d.elements.find(element => element.id === profile.road)?.object;
        if (profile && road?.type === "road") {
            const { segments, stations } = this.roadSpine(road.centerline, g.step);
            const next = stations.findIndex((s, i) => i > 0 && s >= profile.s);
            const i = next < 0 ? segments.length - 1 : next - 1, { a, b } = segments[i];
            const span = stations[i + 1] - stations[i];
            drawDerivedPoint(ctx, colors, ...this.screen(mixPoint(a, b, span ? clamp((profile.s - stations[i]) / span) : 0)));
        }
        ctx.restore();
        this.drawOverlays(view, colors);
        drawGeoOverlay(this, view, colors);
        this.drawMapText(ctx, view, colors, view.layers.contourLabels ? contours : undefined);
        if (view.snapGuides?.length) drawSnapGuides(this, view.snapGuides, colors.accent);
        if (selectionBox) {
            const [left, top, right, bottom] = selectionBox.box.map(Math.round);
            ctx.save();
            ctx.fillStyle = ctx.strokeStyle = colors.accent;
            ctx.globalAlpha = .1;
            ctx.fillRect(left + .5, top + .5, right - left, bottom - top);
            ctx.globalAlpha = 1;
            ctx.lineWidth = 1;
            ctx.strokeRect(left + .5, top + .5, right - left, bottom - top);
            ctx.restore();
        }
    }
    private contourLabels(contours: ReturnType<typeof fieldContours>, boxes: Box[]): ScreenText[] {
        const { base, lines } = contours, camera = [...this.center, this.width, this.height] as const;
        const cached = this.contourText;
        if (cached?.contours !== contours || !cached.camera.every((value, i) => value === camera[i]) ||
            cached.boxes.length !== boxes.length || !cached.boxes.every((box, i) => box.every((value, k) => value === boxes[i][k]))) {
            const placed = contourLabels(lines, this.width, this.height, point => this.screen(point),
                value => this.measureLabel(displayReading(value, base)).box, boxes);
            this.contourText = { contours, camera, boxes, placed };
        }
        return this.contourText!.placed.map(({ id, point, value }) => {
            const text = displayReading(value, base);
            return { key: "contour:" + text + ":" + id, text, at: point };
        });
    }
    private drawMapText(ctx: Context, view: MapView, colors: MapColors, contours?: ReturnType<typeof fieldContours>): void {
        const reset = this.textField !== view.displayField;
        if (this.textField === undefined) this.labelMetrics.clear();
        this.textField = view.displayField;
        if (reset) this.textFades.clear();
        this.textAnimating = false;
        this.labelBoxes = [];
        this.markBoxes = [];
        const candidates = this.collectLabels(view), obstacles: Box[] = [], fixed: ScreenText[] = [];
        this.drawMarks(ctx, view, colors, candidates, obstacles, fixed);
        const fixedHits = this.markBoxes;
        this.markBoxes = [];
        const placed = layoutText(candidates, obstacles, textGap);
        for (let i = placed.length - 1; i >= 0; i--) {
            const { label, mark } = placed[i];
            if (label) this.labelBoxes.push(label);
            if (mark) this.markBoxes.push(mark);
        }
        this.markBoxes.push(...fixedHits);
        const visible: ScreenText[] = [...placed];
        if (contours) visible.push(...this.contourLabels(contours, [...obstacles, ...placed.map(entry => entry.box)]));
        const visibleKeys = new Set(visible.map(entry => entry.key));
        const instant = new Set(candidates.filter(entry => entry.priority === 0).map(entry => entry.key));
        for (const entry of fixed) this.textFades.delete(entry.key);
        const now = performance.now();
        const paint = (entry: ScreenText, at: Point, alpha: number): void => {
            ctx.textAlign = entry.left ? "left" : "center";
            ctx.textBaseline = entry.bold ? "alphabetic" : "middle";
            ctx.globalAlpha = alpha;
            mapText(ctx, colors, entry.text, ...at, entry.bold, entry.maxWidth);
        };
        ctx.save();
        for (const [key, fade] of this.textFades) {
            if (visibleKeys.has(key)) continue;
            const alpha = textOpacity(fade, now);
            if (instant.has(key) || alpha <= 0) {
                this.textFades.delete(key);
                continue;
            }
            if (fade.visible) {
                fade.visible = false;
                fade.from = alpha;
                fade.start = now;
            }
            this.textAnimating = true;
            paint(fade.entry, this.screen(fade.world), alpha);
        }
        for (const entry of visible) {
            let fade = this.textFades.get(entry.key);
            const world = this.world(...entry.at);
            if (!fade?.visible || instant.has(entry.key)) {
                fade = { entry, world, from: reset || instant.has(entry.key) ? 1 : fade ? textOpacity(fade, now) : 0, start: now, visible: true };
                this.textFades.set(entry.key, fade);
            }
            else {
                fade.entry = entry;
                fade.world = world;
            }
            const alpha = textOpacity(fade, now);
            this.textAnimating ||= alpha < 1;
            if (alpha > 0) paint(entry, entry.at, alpha);
        }
        for (const entry of fixed) paint(entry, entry.at, 1);
        ctx.restore();
    }
    private drawGrid(ctx: Context, view: MapView, scale: number, colors: typeof baseMap[Theme]): void {
        const { mode, meters, pixels } = view.grid;
        const step = mode === "meters" ? meters : pixelGridSpacing(scale, pixels);
        const [left, bottom] = this.world(0, this.height), [right, top] = this.world(this.width, 0);
        const lines = (spacing: number, color: string, fine = false): void => {
            // Subpixel lines cannot show useful spacing and could require millions of strokes.
            if (spacing * scale < 2 || !Number.isFinite(spacing)) return;
            const firstX = Math.ceil(left / spacing), lastX = Math.floor(right / spacing);
            const firstY = Math.ceil(bottom / spacing), lastY = Math.floor(top / spacing);
            if (![firstX, lastX, firstY, lastY].every(Number.isSafeInteger)) return;
            ctx.beginPath();
            for (let i = firstX; i <= lastX; i++) {
                if (fine && i % 5 === 0) continue;
                ctx.moveTo(i * spacing, bottom);
                ctx.lineTo(i * spacing, top);
            }
            for (let i = firstY; i <= lastY; i++) {
                if (fine && i % 5 === 0) continue;
                ctx.moveTo(left, i * spacing);
                ctx.lineTo(right, i * spacing);
            }
            ctx.lineWidth = .65 / scale;
            ctx.strokeStyle = color;
            ctx.stroke();
        };
        if (view.layers.fineGrid) lines(step / 5, colors.fineGrid, true);
        lines(step, colors.mainGrid);
    }
    private measureLabel(text: string): { box: Box; width: number; } {
        const known = this.labelMetrics.get(text);
        if (known) return known;
        const ctx = this.ctx, halo = overlay.labelHalo / 2;
        ctx.font = labelFont();
        ctx.textAlign = "center";
        const metrics = ctx.measureText(text), box: Box = [
            -metrics.actualBoundingBoxLeft - halo, -metrics.actualBoundingBoxAscent - halo,
            metrics.actualBoundingBoxRight + halo, metrics.actualBoundingBoxDescent + halo
        ];
        const measure = { box, width: metrics.width };
        this.labelMetrics.set(text, measure);
        return measure;
    }
    private collectLabels(view: MapView): MapTextCandidate[] {
        const { design: d, terrain } = view.project;
        const entries: MapTextCandidate[] = [];
        const add = (target: LabelTarget, name: string, point: Point, dragging: boolean): void => {
            if (!name) return;
            const [x, y] = this.screen(point);
            const section = target.kind === "section", at: Point = section ? [x + 7, y - 8] : [x, y];
            const metrics = this.measureLabel(name), box = offsetBox(metrics.box, section ? [at[0] + metrics.width / 2, at[1]] : at);
            const selected = view.selectionPaths.some(([root]) => root.kind === target.kind && root.id === target.id);
            entries.push({ key: target.kind + ":" + target.id, text: name, at, left: section, box,
                priority: dragging ? 0 : selected ? 1 : section ? 3 : target.kind === "element" ? 4 : 5, label: { ...target, point, box } });
        };
        if (view.layers.labels) for (const n of d.geoNodes.toReversed()) if (!isBaseConstruction(n.construction) && n.showLabel && !n.disabled) {
            const target = { kind: "geoNode", id: n.id } as const, region = terrain.regions.get(n.id);
            const origin = region && geoLabelPoint(region, terrain.grid);
            if (origin && region) {
                const drag = view.dragLabel;
                const dragging = drag?.kind === target.kind && drag.id === n.id;
                const offset = dragging ? drag.offset : n.labelOffset;
                const point = offset && constrainGeoLabel(region, addOffset(origin, offset), this.scale);
                add(target, n.label, point || origin, dragging || !!view.dragNodes?.has(n.id));
            }
        }
        if (view.layers.sections) for (const section of d.sections.toReversed()) if (section.showLabel !== false) {
            const target = { kind: "section", id: section.id } as const, drag = view.dragLabel;
            const dragging = drag?.kind === "section" && drag.id === section.id;
            const offset = dragging ? drag.offset : section.labelOffset;
            const point = offset ? constrainSectionLabel(section.points, addOffset(section.points[0], offset), this.scale) : section.points[0];
            add(target, section.label, point, dragging || view.dragSection?.id === section.id);
        }
        if (view.layers.objects) for (const { id, label, showLabel, labelOffset, object } of d.elements.toReversed()) {
            if (showLabel === false) continue;
            const moved = view.dragElements?.get(id)?.object, placed = moved ?? object;
            const drag = view.dragLabel, dragging = drag?.kind === "element" && drag.id === id;
            const offset = dragging ? drag.offset : labelOffset;
            let origin: Point, point: Point | undefined;
            if (placed.type === "building") {
                const region = this.buildingRegion(placed, terrain);
                origin = geoLabelPoint(region, terrain.grid) ?? placed.outlines[0].nodes[0].p;
                point = offset && constrainGeoLabel(region, addOffset(origin, offset), this.scale);
            }
            else {
                const edges = displayedCurve(placed.centerline, this.scale, d.grid.step / 8)?.edges ?? [];
                origin = roadLabelOrigin(placed.centerline, edges);
                point = offset && constrainCurveLabel(edges, addOffset(origin, offset), this.scale);
            }
            add({ kind: "element", id }, label, point || origin, dragging || !!moved);
        }
        return entries;
    }
    hitLabel(x: number, y: number): LabelHit | undefined {
        return this.labelBoxes.findLast(({ box: [left, top, right, bottom] }) => x >= left && x <= right && y >= top && y <= bottom);
    }
    labelOffset({ terrain, design }: ProjectView, target: LabelTarget, at: Point): LabelPreview | undefined {
        const region = target.kind === "geoNode" ? terrain.regions.get(target.id) : undefined;
        const object = target.kind === "element" ? design.elements.find(element => element.id === target.id)?.object : undefined;
        const origin = object?.type === "road" ?
            roadLabelOrigin(object.centerline, displayedCurve(object.centerline, this.scale, design.grid.step / 8)?.edges ?? []) :
            object?.type === "building" ? geoLabelPoint(this.buildingRegion(object, terrain), terrain.grid) ?? object.outlines[0].nodes[0].p :
                target.kind === "geoNode" ? region && geoLabelPoint(region, terrain.grid) : design.sections.find(section => section.id === target.id)?.points[0];
        if (origin) return { ...target, offset: [at[0] - origin[0], at[1] - origin[1]] };
    }

    markScreen(mark: Pick<Mark<number, "resolved">, "point" | "follow">): Point {
        return mark.follow === "screen" ? mark.point : this.screen(mark.point);
    }

    markCoordinate(screen: Point, follow: Mark["follow"]): Point {
        return follow === "screen" ? screen : this.world(...screen);
    }

    private markLayout(mark: Mark<number, "resolved">, view?: Pick<MapView, "project" | "displayField">, point = mark.point): MarkLayout {
        const ctx = this.ctx;
        const screen = mark.follow === "screen";
        ctx.save();
        ctx.font = labelFont(mark.kind === "text");
        if (mark.kind === "scale") {
            const target = Math.min(80, Math.max(1, (this.width - 15) / 2));
            const length = screen ? pixelGridSpacing(this.scale, target) : mark.length ?? Number(markParameters.scale.default);
            const ruler = length * this.scale, text = displayReading(length, displaySteps.length, markParameters.scale.unit);
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            const metrics = ctx.measureText(text), measured = metrics.width, halo = overlay.labelHalo / 2;
            const width = screen ? Math.min(measured, Math.max(1, this.width - ruler - 15)) : measured;
            const scale = measured ? width / measured : 1;
            const drawnBox: Box = [Math.min(-2, ruler + 6 - metrics.actualBoundingBoxLeft * scale - halo),
                Math.min(-6, -2 - metrics.actualBoundingBoxAscent - halo),
                Math.max(ruler + 2, ruler + 6 + metrics.actualBoundingBoxRight * scale + halo),
                Math.max(2, -2 + metrics.actualBoundingBoxDescent + halo)];
            ctx.restore();
            return { text, width, ruler, box: [-5, -12, ruler + 10 + width, 7], drawnBox };
        }
        const text = markReading(mark, view, point);
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        const metrics = ctx.measureText(text), halo = overlay.labelHalo / 2;
        const width = screen ? Math.min(metrics.width, Math.max(1, this.width - 2 * halo)) : metrics.width;
        const scale = metrics.width ? width / metrics.width : 1;
        const baseline = -6 - metrics.actualBoundingBoxDescent;
        const textBox: Box = [-metrics.actualBoundingBoxLeft * scale - halo, baseline - metrics.actualBoundingBoxAscent - halo,
            metrics.actualBoundingBoxRight * scale + halo, -6 + halo];
        const hit = pointHandleHitRadius;
        const box: Box = [Math.min(textBox[0], -hit), Math.min(textBox[1], -hit), Math.max(textBox[2], hit), hit];
        ctx.restore();
        return { text, width, baseline, box, drawnBox: textBox };
    }
    private markHandoffs?: Map<string, Point>;

    keepMarkScreenPosition(id: string, point: Point): void {
        (this.markHandoffs ??= new Map()).set(id, point);
    }
    visibleMarkPoint(mark: Mark<number, "resolved">, point = mark.point, box?: Box): Point {
        if (mark.follow === "map") return this.markScreen({ point, follow: mark.follow });
        const handoff = this.markHandoffs?.get(mark.id);
        if (handoff && distance(point, handoff) === 0) return point;
        return clampMarkPoint(point, box ?? this.markLayout(mark).box, this.width, this.height, this.markObstacles);
    }
    revealMark(mark: Mark<number, "resolved">, view?: Pick<MapView, "project" | "displayField">): void {
        const { box, ruler = 0 } = this.markLayout(mark, view);
        const [x, y] = mark.point, [l, t, r, b] = box;
        const right = mark.kind === "scale" ? x + (mark.length ?? Number(markParameters.scale.default)) : x;
        this.revealBounds([x, y, right, y], [l, t, r - ruler, b]);
    }

    private drawMarks(ctx: Context, view: MapView, colors: MapColors, candidates: MapTextCandidate[], obstacles: Box[], fixed: ScreenText[]): void {
        const texts: MapTextCandidate[] = [];
        for (const [id, point] of this.markHandoffs ?? []) {
            const mark = view.project.design.marks.find(m => m.id === id);
            if (mark?.follow !== "screen" || distance(mark.point, point) !== 0) this.markHandoffs!.delete(id);
        }
        for (const mark of view.project.design.marks) {
            const active = view.selectionPaths.find(([root]) => root.kind === "mark" && root.id === mark.id);
            const hover = this.hoverFor(view, "mark", mark.id), hovered = !!hover;
            const selected = !!active && !(view.hoverSelected && view.hoverPath && sameSelection(active, view.hoverPath));
            if (!view.layers.marks && !hovered) continue;
            const selectedPoint = selected && active?.[1]?.kind === "geometry";
            const hoveredPoint = hover?.[1]?.kind === "geometry";
            const dragging = view.dragMark?.id === mark.id;
            const point = dragging ? view.dragMark!.point : mark.point;
            const { text, width, ruler, box, baseline, drawnBox } = this.markLayout(mark, view, point);
            const screen = mark.follow === "screen";
            const [x, y] = this.visibleMarkPoint(mark, point, box);
            const selectedNode = selected && active?.[1]?.kind === "vertex";
            const hoveredNode = hover?.[1]?.kind === "vertex";
            const selectedMark = selected && !selectedPoint && !selectedNode, hoveredMark = hovered && !hoveredPoint && !hoveredNode;
            const handle: Handle = { kind: "mark", id: mark.id, role: "body", point: screen ? [x, y] : point };
            const ink = offsetBox(drawnBox, [x, y]);
            const hit: MarkHit = { mark: handle, box: ruler === undefined ? ink : offsetBox(box, [x, y]), drawnBox: ink,
                anchor: ruler === undefined ? [x, y] : undefined };
            if (ruler !== undefined) {
                if (!view.layers.marks) continue;
                ctx.save();
                ctx.textAlign = "left";
                const right = x + ruler, color = selectedMark ? colors.accent : hoveredMark ? colors.accentHover : colors.text;
                stroke(ctx, [[x, y - 4], [x, y], [right, y], [right, y - 4]], colors.bgPanel, 4);
                stroke(ctx, [[x, y - 4], [x, y], [right, y], [right, y - 4]], color, selectedMark ? overlay.selectedWidth : 1.7);
                mapText(ctx, colors, text, right + 6, y - 2, false, width);
                if (selectedMark || hoveredMark && (view.hoverSelected || view.selectionBox)) drawHandle(ctx, colors, x, y, selectedMark ? "selected" : "hovered");
                this.markBoxes.push(hit);
                obstacles.push(hit.box);
                ctx.restore();
            }
            else {
                if (view.layers.marks) {
                    const entry: ScreenText = { key: "mark:" + mark.id, text, at: [x, y + baseline], bold: true, maxWidth: width };
                    if (screen) {
                        fixed.push(entry);
                        this.markBoxes.push(hit);
                        obstacles.push(hit.box);
                    }
                    else texts.push({ ...entry, priority: dragging ? 0 : active ? 1 : 2, box: hit.box, mark: hit });
                }
                if (selectedMark || hoveredMark) drawHandle(ctx, colors, x, y, selectedMark ? "selected" : "hovered");
            }
            if (selectedPoint || hoveredPoint) drawHandle(ctx, colors, x, y, selectedPoint ? "selected" : "hovered");
        }
        candidates.push(...texts.reverse());
    }
    *markHits(x: number, y: number): Generator<Handle, void, unknown> {
        for (const hit of this.markBoxes.toReversed()) if (hitsMark(hit, [x, y])) yield hit.mark;
    }
    private drawOverlays(view: MapView, colors: MapColors): void {
        const ctx = this.ctx, active = view.selectionPaths.map(selectionLayers);
        if (view.layers.issues)
            for (const problem of view.project.issues) {
                const [x, y] = this.screen(problem.point);
                ctx.save();
                ctx.translate(x, y);
                ctx.rotate(Math.PI / 4);
                ctx.fillStyle = ctx.strokeStyle = issueColor(colors, problem);
                ctx.lineWidth = 1.3;
                ctx.fillRect(-2.8, -2.8, 5.6, 5.6);
                ctx.strokeRect(-2.8, -2.8, 5.6, 5.6);
                ctx.restore();
            }
        for (const h of this.sectionControls(view)) {
            const [x, y] = this.screen(h.point);
            if (x < -12 || y < -12 || x > this.width + 12 || y > this.height + 12) continue;
            const matches = (layers: ReturnType<typeof selectionLayers>): boolean => layers.root?.kind === "section" && layers.root.id === h.id && layers.holder?.index === h.index;
            const selected = active.some(matches) || view.dragSection?.id === h.id && view.dragSection.index === h.index;
            const hover = selectionLayers(this.hoverFor(view, "section", h.id)), hovered = matches(hover) || view.selectionBox?.paths.some(path => matches(selectionLayers(path)));
            const hoverSection = hover.leaf?.kind === "section" && hover.leaf.id === h.id && this.outlineState(view, "section", h.id) === "hovered";
            drawHandle(ctx, colors, x, y, selected && !(hovered && view.hoverSelected) ? "selected" : hovered || hoverSection ? "hovered" : "normal");
        }
        for (const issue of view.selectedIssues ?? []) {
            if (!view.project.issues.includes(issue)) continue;
            const [x, y] = this.screen(issue.point);
            circle(ctx, x, y, 10, null, issueColor(colors, issue), overlay.selectedWidth);
        }
    }
    private sectionControls(view: MapView): Handle[] {
        const focusses = [...view.selectionPaths.map(([root]) => root), view.hoverPath?.[0]].filter(root => root?.kind === "section");
        if (view.layers.sections) return sectionHandles(view.project.design, true);
        return sectionHandles(view.project.design, true).filter(handle => focusses.some(root => root?.id === handle.id));
    }
}

function addOffset([x, y]: Point, [dx, dy]: Point): Point {
    return [x + dx, y + dy];
}

function markReading(mark: TextMark<"resolved">, view: Pick<MapView, "project" | "displayField"> | undefined, point: Point): string {
    if (!view || !mark.showValue || mark.follow === "screen") return mark.label;
    const { project, displayField } = view, field = fieldSettings(project.design.fields, displayField);
    return displayReading(sampleField(project.terrain, displayField, point), fieldPrecision(field), field?.unit);
}