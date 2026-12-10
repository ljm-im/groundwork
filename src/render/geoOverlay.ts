import { geometryAt, translateCurve } from "../core/design/curveReferences.ts";
import { geometrySelectionPath, holderLayer, holderTarget, includesSelection, partControl, placementSelection, sameSelection, selectionLayers, selectionPlacement,
    type SelectionPath } from "../core/edit/selection.ts";
import { type MapView, type ProjectMap, type CurvePlacement } from "./map.ts";
import { displayCurveTolerance, geoControls, geometryPath, parameterPoints, pathEntries, type GeometryTarget } from "../core/edit/geoControls.ts";
import { flattenPath, flattenSegment } from "../core/design/path.ts";
import { isBaseConstruction, type Curve, type Element, type Point, type PlacedGeoNode } from "../core/design/v5.ts";
import { type Segment } from "../core/design/regions.ts";
import { overlay, type MapColors } from "./palette.ts";
import { type SnapGuide } from "../core/edit/snapping.ts";
import { type StripDraft } from "../core/edit/types.ts";

export type HighlightState = "hovered" | "selected";
type HandleState = "normal" | HighlightState;

function strokeDerived(ctx: CanvasRenderingContext2D, colors: MapColors, dashed: boolean): void {
    ctx.save();
    ctx.lineCap = "round";
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = colors.bgPanel;
    ctx.stroke();
    if (dashed) ctx.setLineDash([...overlay.dots]);
    ctx.lineWidth = overlay.derivedWidth;
    ctx.strokeStyle = colors.derivedGeometry;
    ctx.stroke();
    ctx.restore();
}

export function drawDerivedLine(ctx: CanvasRenderingContext2D, colors: MapColors, path: () => void): void {
    ctx.beginPath();
    path();
    strokeDerived(ctx, colors, true);
}

export function drawDerivedPoint(ctx: CanvasRenderingContext2D, colors: MapColors, x: number, y: number): void {
    const half = 4 * Math.SQRT1_2;
    ctx.beginPath();
    ctx.moveTo(x - half, y - half);
    ctx.lineTo(x + half, y + half);
    ctx.moveTo(x - half, y + half);
    ctx.lineTo(x + half, y - half);
    strokeDerived(ctx, colors, false);
}

export function drawSnapGuides(map: ProjectMap, guides: readonly SnapGuide[], accent: string): void {
    const { ctx } = map;
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.lineCap = "butt";
    for (const guide of guides) {
        ctx.beginPath();
        if (guide.kind === "point") ctx.arc(...map.screen(guide.point), 6, 0, 2 * Math.PI);
        else {
            const from = map.screen(guide.from), to = map.screen(guide.to);
            ctx.setLineDash([4, 4]);
            ctx.moveTo(...from);
            ctx.lineTo(...to);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            for (const [x, y] of [from, to]) {
                ctx.moveTo(x - 2, y - 2);
                ctx.lineTo(x + 2, y + 2);
                ctx.moveTo(x - 2, y + 2);
                ctx.lineTo(x + 2, y - 2);
            }
        }
        ctx.stroke();
    }
    ctx.restore();
}

export function drawHandle(ctx: CanvasRenderingContext2D, colors: MapColors, x: number, y: number, state: HandleState = "normal", control = false): void {
    ctx.beginPath();
    ctx.arc(x, y, control ? overlay.controlRadius : overlay.handleRadius, 0, Math.PI * 2);
    ctx.fillStyle = state === "selected" ? colors.accent : colors.bgPanel;
    ctx.fill();
    if (state === "hovered") {
        const alpha = ctx.globalAlpha;
        ctx.globalAlpha = alpha * overlay.segmentHoverOpacity;
        ctx.fillStyle = colors.accent;
        ctx.fill();
        ctx.globalAlpha = alpha;
    }
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = overlay.handleOutline;
    ctx.stroke();
}

export function strokeHighlight(ctx: CanvasRenderingContext2D, colors: MapColors, state: HighlightState, width: number,
    paint: () => void, dashed = false): void {
    ctx.save();
    if (state === "hovered") ctx.globalAlpha *= overlay.segmentHoverOpacity;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = width;
    ctx.setLineDash(dashed ? [...overlay.dash] : []);
    paint();
    ctx.restore();
}

export function showsParameterGeometry(view: Pick<MapView, "layers" | "selectionPaths">, node: PlacedGeoNode): boolean {
    return !isBaseConstruction(node.construction) && (view.layers.geoNodes && !node.disabled ||
        view.selectionPaths.some(([root]) => root.kind === "geoNode" && root.id === node.id));
}

export function hasOutlinePreview(paths?: ReadonlySet<number>): boolean {
    if (!paths) return false;
    return [...paths].some(i => i >= 0);
}

function traceEdges(map: ProjectMap, segments: Segment[]): void {
    const ctx = map.ctx;
    ctx.beginPath();
    let last: Point | undefined;
    for (const { a, b } of segments) {
        if (!last || a[0] !== last[0] || a[1] !== last[1]) ctx.moveTo(...map.screen(a));
        ctx.lineTo(...map.screen(b));
        last = b;
    }
}

function strokeEdges(map: ProjectMap, segments: Segment[], color: string, width: number, dashed = false): void {
    const ctx = map.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dashed ? [...overlay.dash] : []);
    traceEdges(map, segments);
    ctx.stroke();
    ctx.setLineDash([]);
}

function fillCurveFace(map: ProjectMap, edges: Segment[], colors: MapColors): void {
    if (!edges.length) return;
    const { ctx } = map;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(...map.screen(edges[0].a));
    for (const { b } of edges) ctx.lineTo(...map.screen(b));
    ctx.closePath();
    ctx.fillStyle = colors.parameterGeometry;
    ctx.globalAlpha *= overlay.geometryFill;
    ctx.fill("evenodd");
    ctx.restore();
}

type CurveLayer = ({
    kind: "geometry" | "parentCurve";
} | {
    kind: "holder";
    dashed: boolean;
} | {
    kind: "segment";
    dashed: boolean;
    index: number;
});

function drawCurveHighlight(map: ProjectMap, curve: Curve, colors: MapColors, state: HighlightState, tolerance: number, layer: CurveLayer): void {
    const edges = layer.kind === "segment" ? flattenSegment(curve, layer.index, tolerance) : flattenPath(curve, tolerance);
    const geometry = layer.kind === "geometry" || layer.kind === "parentCurve";
    if (geometry && curve.closed && state === "selected") fillCurveFace(map, edges, colors);
    const width = layer.kind === "parentCurve" || geometry && !curve.closed ? overlay.selectedWidth : overlay.segmentWidth;
    strokeHighlight(map.ctx, colors, state, width, () => {
        traceEdges(map, edges);
        map.ctx.stroke();
    }, "dashed" in layer && layer.dashed);
}

function drawingDraft(view: MapView): Readonly<import("../core/edit/types.ts").GeoDraft> | undefined {
    return view.draft?.curve?.pick || view.draft?.point ? undefined : view.draft;
}

function hoveredCurvePlacements(view: MapView): readonly CurvePlacement[] {
    return view.draft?.curve?.pick ? view.curveChoices?.find(choice => choice.key === view.hoveredCurveChoice)?.placements ?? [] :
        view.referenceCurves ?? [];
}

function focusedTarget(path: SelectionPath | null | undefined, node: PlacedGeoNode): GeometryTarget | undefined {
    const { root, holder } = selectionLayers(path);
    return root?.kind === "geoNode" && root.id === node.id && holder ? holderTarget(node, holder) : undefined;
}

export function drawParameterGeometry(map: ProjectMap, view: MapView, colors: MapColors): void {
    const ctx = map.ctx, scale = map.scale, d = view.project.design;
    const tolerance = displayCurveTolerance(d.grid.step / 8, scale);
    const drawing = drawingDraft(view);
    ctx.save();
    for (const owner of d.geoNodes) {
        const visible = showsParameterGeometry(view, owner), preview = view.dragNodes?.get(owner.id);
        if (!visible && (!preview || owner.disabled)) continue;
        const n = preview?.node ?? owner;
        const selected = drawing ? [] : view.selectionPaths.filter(path => !isHighlightedSelection(view, path)).map(path => focusedTarget(path, n));
        for (const [i, curve] of pathEntries(n)) {
            if (i >= 0 || !visible && !preview?.paths.has(i) ||
                selected.some(target => target?.kind === "curve" && target.index === i)) continue;
            strokeEdges(map, flattenPath(curve, tolerance), colors.parameterGeometry, overlay.parameterWidth, true);
        }
        if (!visible) continue;
        for (const [i, point] of parameterPoints(n)) {
            if (selected.some(target => target?.kind === "parameter" && target.index === i)) continue;
            drawHandle(ctx, colors, ...map.screen(point));
        }
        if (n.function.type === "coast" && owner.function.type === "coast" && owner.function.harbor.radius > 0) {
            const { center } = n.function.harbor, { radius } = owner.function.harbor;
            drawDerivedLine(ctx, colors, () => ctx.arc(...map.screen(center), radius * scale, 0, Math.PI * 2));
        }
    }
    ctx.restore();
}

function placedNode(view: MapView, id: string, preview: boolean): PlacedGeoNode | undefined {
    return (preview ? view.dragNodes?.get(id)?.node : undefined) ?? view.project.design.geoNodes.find(n => n.id === id);
}

function placedElement(view: MapView, id: string, preview: boolean): Element<number, "resolved"> | undefined {
    return (preview ? view.dragElements?.get(id) : undefined) ?? view.project.design.elements.find(element => element.id === id);
}

function shapeAt(view: MapView, path: SelectionPath, preview: boolean): ({ index: number } & ({ curve: Curve; pointPlacement?: { id: string; nodeId: string; offset?: Point } } | { point: Point })) | undefined {
    const { root, holder, part, geometry } = selectionLayers(path);
    if (root && part?.kind === "vertex" && !geometry) {
        const placement = selectionPlacement(view.authored, view.curves, root, holder);
        const item = placement && geometryAt(view.authored, placement.id);
        if (placement && item && "curve" in item) {
            const edited = preview && view.dragGeometries?.get(placement.id);
            const curve = edited && "curve" in edited ? edited.curve : item.curve;
            return { index: -1, curve: translateCurve(curve, placement.offset ?? [0, 0]),
                pointPlacement: { id: placement.id, nodeId: part.nodeId, offset: placement.offset } };
        }
    }
    if (root?.kind === "geometry") {
        const item = preview && view.dragGeometries?.get(root.id) || geometryAt(view.project.design, root.id);
        if (item) return "curve" in item ? { index: -1, curve: item.curve } : { index: -1, point: item.point };
    }
    if (root?.kind === "element") {
        const element = placedElement(view, root.id, preview);
        const index = holder?.group === "outlines" ? holder.index : -1;
        const curve = element && geometryPath(element, index);
        if (curve) return { index, curve };
    }
    if (root?.kind !== "geoNode" || !holder) return;
    const n = placedNode(view, root.id, preview);
    const target = n && holderTarget(n, holder);
    if (!n || !target) return;
    const index = target.index;
    if (target.kind === "parameter") {
        const point = parameterPoints(n).find(([i]) => i === index)?.[1];
        return point && { index, point };
    }
    const curve = geometryPath(n, index);
    return curve && { index, curve };
}

type ControlCurve = {
    curve: Curve;
    index: number;
    path: SelectionPath;
    pointPlacement?: { id: string; nodeId: string; offset?: Point };
};

export function visibleControlCurves(view: MapView, preview = false, paths = view.selectionPaths): ControlCurve[] {
    if (drawingDraft(view)) return [];
    const targets: ControlCurve[] = [];
    for (const path of paths) {
        const { root, holder } = selectionLayers(path);
        if (root?.kind === "geoNode" && !holder) {
            const construction = placedNode(view, root.id, preview)?.construction;
            if (construction?.type === "outline") construction.outlines.forEach((curve, index) => {
                targets.push({ curve, index, path: placementSelection(view.authored, view.curves, root, holderLayer("outlines", index)) });
            });
        }
        else if (root?.kind === "element" && !holder) {
            const element = placedElement(view, root.id, preview);
            if (!element) continue;
            for (const [index, curve] of pathEntries(element)) {
                const layer = index < 0 ? holderLayer("centerline") : holderLayer("outlines", index);
                targets.push({ index, curve, path: placementSelection(view.authored, view.curves, root, layer) });
            }
        }
        else {
            const shape = shapeAt(view, path, preview);
            const parent = root && geometrySelectionPath(placementSelection(view.authored, view.curves, root, holder));
            if (parent && shape && "curve" in shape && !targets.some(target => sameSelection(target.path, parent))) targets.push({ ...shape, path: parent });
        }
    }
    return targets;
}

function drawSelection(map: ProjectMap, view: MapView, path: SelectionPath, colors: MapColors, state: HighlightState, tolerance: number, paintParent = true): void {
    const { leaf, part, root } = selectionLayers(path), selected = state === "selected";
    const shape = shapeAt(view, path, selected);
    if (!leaf || !shape || leaf.kind === "element") return;
    const { ctx } = map;
    if ("point" in shape) {
        drawHandle(ctx, colors, ...map.screen(shape.point), state);
        return;
    }
    const { curve, index } = shape, parameter = root?.kind === "geoNode" && index < 0;
    if (selected && (view.dragGeometries?.size || view.dragNodes?.size || view.dragElements?.size) && !view.dragCommitting) {
        const origin = shapeAt(view, path, false);
        if (origin && "curve" in origin && origin.curve !== curve)
            strokeEdges(map, flattenPath(origin.curve, tolerance), colors.dragOrigin, overlay.parameterWidth, leaf.kind === "holder" && parameter);
    }
    if (leaf.kind === "holder") {
        drawCurveHighlight(map, curve, colors, state, tolerance, { kind: "holder", dashed: parameter });
    }
    else if (leaf.kind === "geometry") {
        drawCurveHighlight(map, curve, colors, state, tolerance, { kind: "geometry" });
    }
    else if (part) {
        const control = partControl(curve, part, index, selected ? part.kind : view.hoverHandle ?? part.kind);
        if (!control) return;
        if (selected && paintParent) drawCurveHighlight(map, curve, colors, state, tolerance, { kind: "parentCurve" });
        if (control.role === "segment" && !(selected && isHighlightedSelection(view, path))) {
            drawCurveHighlight(map, curve, colors, state, tolerance, { kind: "segment", dashed: parameter, index: control.index });
        }
        else if (!selected) drawHandle(ctx, colors, ...map.screen(control.point), state, control.role === "in" || control.role === "out");
    }
}

function isHighlightedSelection(view: MapView, path: SelectionPath): boolean {
    return !!view.hoverSelected && !!view.hoverPath && sameSelection(path, view.hoverPath);
}

function drawSelectedControls(map: ProjectMap, view: MapView, colors: MapColors): void {
    const hover = selectionLayers(view.hoverPath), dragging = view.dragControl;
    for (const { curve, path, index } of visibleControlCurves(view, true)) {
        const parts = view.selectionPaths.filter(active => includesSelection(active, path)).map(active => selectionLayers(active).part);
        const hoverPart = view.hoverPath && includesSelection(view.hoverPath, path) ? hover.part : undefined;
        const controls = geoControls({ label: "", curve });
        for (const c of controls) if (c.role === "in" || c.role === "out") {
            const node = curve.nodes[c.index];
            strokeEdges(map, [{ a: node.p, b: c.point }], colors.accent, overlay.controlLine, node.mode === "auto");
        }
        for (const c of controls) {
            const node = curve.nodes[c.index], tangent = c.role === "in" || c.role === "out";
            const selected = parts.some(part => c.role === part?.kind && node.id === part.nodeId) ||
                dragging?.path === index && dragging.role === c.role && dragging.index === c.index &&
                (!view.dragControlPath || sameSelection(geometrySelectionPath(view.dragControlPath), path));
            const hovered = c.role === (view.hoverHandle ?? hoverPart?.kind) && node.id === hoverPart?.nodeId;
            drawHandle(map.ctx, colors, ...map.screen(c.point), selected && !(hovered && view.hoverSelected) ? "selected" : hovered ? "hovered" : "normal", tangent);
        }
    }
}

function drawStripDraft(map: ProjectMap, view: MapView, colors: MapColors, strip: StripDraft): void {
    const { design } = view.project;
    const source = design.geoNodes.find(n => n.id === strip.along)?.construction;
    const outlines = source?.type === "outline" ? source.outlines : [];
    const tolerance = displayCurveTolerance(design.grid.step / 8, map.scale);
    const layer = { kind: "holder", dashed: false } as const, { outline, anchors, hovered } = strip;
    if (outline !== undefined && outlines[outline]) drawCurveHighlight(map, outlines[outline], colors, "selected", tolerance, layer);
    if (hovered?.kind === "outline" && outlines[hovered.outline])
        drawCurveHighlight(map, outlines[hovered.outline], colors, "hovered", tolerance, layer);
    if (strip.spine?.length && (strip.within !== undefined || anchors.length === 2))
        strokeEdges(map, strip.spine, colors.accent, overlay.selectedWidth);
    for (const [i, path] of outlines.entries()) for (const node of path.nodes) {
        const selected = i === outline && anchors.includes(node.id);
        const hot = hovered?.kind === "node" && i === hovered.outline && node.id === hovered.nodeId;
        drawHandle(map.ctx, colors, ...map.screen(node.p), selected ? "selected" : hot ? "hovered" : "normal");
    }
}

export function drawGeoOverlay(map: ProjectMap, view: MapView, colors: MapColors): void {
    const ctx = map.ctx, scale = map.scale, d = view.project.design, draft = drawingDraft(view);
    const dot = (point: Point, state?: HandleState, control = false): void => drawHandle(ctx, colors, ...map.screen(point), state, control);
    ctx.save();
    const active = view.selectionPaths, hover = view.hoverPath;
    if (draft?.owner) {
        const owner = d.geoNodes.find(n => n.id === draft.owner)?.construction;
        const building = d.elements.find(item => item.id === draft.owner)?.object;
        const outlines = building?.type === "building" ? building.outlines : owner?.type === "outline" ? owner.outlines : [];
        for (const path of outlines) strokeEdges(map, flattenPath(path, .6 / scale), colors.accent, overlay.selectedWidth);
    }
    if (!draft) {
        const tolerance = displayCurveTolerance(d.grid.step / 8, scale);
        const hovered = selectionLayers(hover);
        const selectedGeometry = new Set<string>();
        for (const path of active) {
            const { root, geometry, holder } = selectionLayers(path);
            const placement = root && holder ? selectionPlacement(view.authored, view.curves, root, holder) : undefined;
            const id = geometry?.id ?? (root?.kind === "section" ? placement?.id : undefined);
            if (id !== undefined && !placement?.offset?.some(Boolean)) selectedGeometry.add(id);
        }
        if (view.layers.geometry) for (const [id, original] of Object.entries(d.geometry)) {
            if (!original.independent || selectedGeometry.has(id)) continue;
            const item = view.dragGeometries?.get(id) ?? original;
            if ("point" in item) dot(item.point);
            else strokeEdges(map, flattenPath(item.curve, tolerance), colors.parameterGeometry, overlay.parameterWidth);
        }
        const hoverIsActive = hover && active.some(path => sameSelection(path, hover));
        const hoverParent = hovered.part && hover && active.find(path => includesSelection(hover, geometrySelectionPath(path)));
        if (hover && (hoverIsActive ? view.hoverSelected : !hoverParent || !hovered.geometry && !selectionLayers(hoverParent).part))
            drawSelection(map, view, hover, colors, "hovered", tolerance);
        const parents: SelectionPath[] = [];
        for (const path of active) {
            if (isHighlightedSelection(view, path) && !selectionLayers(path).part) continue;
            const parent = geometrySelectionPath(path), first = !parents.some(previous => sameSelection(previous, parent));
            if (first) parents.push(parent);
            drawSelection(map, view, path, colors, "selected", tolerance, first);
        }
        if (hover && hoverParent && !hoverIsActive && hovered.part?.kind === "segment" && !view.hoverHandle)
            drawSelection(map, view, hover, colors, "hovered", tolerance);
        drawSelectedControls(map, view, colors);
        for (const path of view.selectionBox?.paths ?? []) drawSelection(map, view, path, colors, "hovered", tolerance);
        for (const { curve } of hoveredCurvePlacements(view)) drawCurveHighlight(map, curve, colors, "hovered", tolerance, { kind: "geometry" });
        for (const point of view.referencePoints ?? []) dot(point, "hovered");
        const pointDraft = view.draft?.point;
        if (pointDraft?.hovered) dot(pointDraft.hovered, "hovered");
        else if (pointDraft?.id && view.draft?.cursor) dot(view.draft.cursor);
    }
    else {
        if (draft.strip) drawStripDraft(map, view, colors, draft.strip);
        else {
            if (["peak", "center", "geometryPoint"].includes(draft.tool)) {
                if (!draft.nodes.length && draft.cursor) dot(draft.cursor);
            }
            else if (draft.path) strokeEdges(map, flattenPath(draft.path, .5 / scale), colors.accent, overlay.selectedWidth, true);
            else {
                const points = [...(draft.start ? [draft.start] : []), ...draft.nodes.map(v => v.p), ...(draft.cursor ? [draft.cursor] : [])];
                strokeEdges(map, points.slice(1).map((b, i) => ({ a: points[i], b })), colors.parameterGeometry, overlay.parameterWidth, true);
            }
            if (draft.curve?.endpoint !== undefined) {
                const { endpoint, original } = draft.curve;
                dot(original.nodes[endpoint].p, "selected");
                dot(original.nodes[endpoint === 0 ? original.nodes.length - 1 : 0].p);
            }
            for (const v of draft.nodes) dot(v.p);
        }
    }
    ctx.restore();
}