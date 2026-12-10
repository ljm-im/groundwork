import { newGeometryName, newTerrainName } from "./defaultNames.ts";
import * as i18n from "../i18n.svelte.ts";
import { isElementBase, type Design, type NodeRecords, type Point, type ProfileCurve, type CurveNode, type ElementBase, type TerrainNode } from "../../core/design/v5.ts";
import { heightId } from "../../core/design/defaults.ts";
import { fillFunctionParameters } from "../../core/design/functionTable.ts";
import { movePointGeometry } from "../../core/edit/controls.ts";
import { writeCurveProfile } from "../../core/design/polyline.ts";
import { resolveDesign } from "../../core/design/parameters.ts";
import { curveSlotName, geometrySlot, nodeQuantities, profileGroupForTool, profileGroups, profileIndex, holderLabel } from "../../core/design/curveReferences.ts";
import { editCurveSource, seedProfile } from "../../core/edit/curveEdits.ts";
import { writeAt } from "../../core/design/address.ts";
import { type DrawTool, type GeoDraft, type StripDraft, type StripHit } from "../../core/edit/types.ts";
import { closedPen, extendCurve, penNode, penPath, shapePath } from "../../core/edit/paths.ts";
import { addGeometry, createOutline, createStrip, defaultFunction, holdPoint, nodeIds, setStripSource, stripConstruction, stripRange, tenth, type StripSource } from "../../core/edit/geoNodes.ts";
import { distance } from "../../core/math/geometry.ts";
import { constructionCenter, makeShape, type Segment } from "../../core/design/regions.ts";
import { hitCurveVertex } from "../../core/edit/geoControls.ts";
import { sampleField, type Terrain } from "../../core/design/results.ts";
import { mapSnapTargets, modifiedSnapPoint, parameterSnapGroup, type SnapModifiers } from "./mapSnaps.ts";
type Editor = import("./session.svelte.ts").Editor;

export const drawingTools: DrawTool[] = ["pen", "rect", "circle", "sector", "strip", "addOutline", "shore", "ridge", "valley", "peak", "slopeLine", "center", "section", "road", "buildingRect", "buildingPen", "geometryPoint", "geometryCurve", "geometryClosed", "redrawCurve", "continueCurve"];
const closedTools: DrawTool[] = ["pen", "buildingPen", "addOutline", "shore", "geometryClosed"];
export const doubleClickTools: DrawTool[] = [...closedTools, "ridge", "valley", "slopeLine", "geometryCurve", "road", "redrawCurve", "continueCurve"];
const pointTools: DrawTool[] = ["peak", "center", "geometryPoint"];

export function startDrawing(e: Editor, tool: DrawTool, owner?: string, member?: number): GeoDraft {
    if (tool === "strip") {
        const c = owner === undefined ? undefined : geoAt(e.project.design, owner)?.construction;
        const strip: StripDraft = { anchors: [], steps: [] };
        if (c?.type === "strip") {
            strip.along = c.along;
            strip.outline = c.outline;
            strip.within = c.within;
            if (c.range) strip.anchors = [c.range.from, c.range.to];
            updateStripSteps(strip);
        }
        return { tool, owner, strip, nodes: [] };
    }
    return { tool, owner, member, above: e.lastSelection?.kind === "geoNode" ? e.lastSelection.id : undefined, nodes: [] };
}

export function startCurveDrawing(e: Editor, tool: "redrawCurve" | "continueCurve", key: string, endpoint?: number, geometryPage = false): GeoDraft {
    const graph = e.curves, slot = graph.slots.get(key)!;
    const owner = slot.holder?.location.id;
    const draft = startDrawing(e, tool, owner);
    const kind = slot.holder?.kind;
    const curveName = kind === "valley" ? i18n.t("drawing.valleyLine") : kind === "line" ? i18n.t("drawing.slopeLine") : undefined;
    const source = graph.source(slot), ownPage = geometryPage || !slot.holder;
    const name = ownPage ? source.slot.name : i18n.render(curveSlotName(slot));
    const part = kind === "outline" ? slot.holder!.label : slot.holder && holderLabel(slot.holder);
    const label = curveName ?? (kind === "ridge" ? i18n.t("drawing.ridgeLine") : part && i18n.render(part));
    const redrawTitle = ownPage ? i18n.t("geometry.redrawNamed", { name: source.slot.name }) : i18n.t("geometry.redrawPart", { name: slot.name, part: label });
    draft.curve = { key, endpoint, name, redrawTitle, original: graph.materialize(slot),
        pen: kind !== "centerline" && (ownPage || kind === "outline") ? "boundary" : "terrain",
        requiredClosed: ownPage ? source.curve.closed : graph.needsClosed(source.slot),
        ...((graph.needsOpen(source.slot) || ownPage && tool === "redrawCurve" && !source.curve.closed) && { openOnly: true as const }) };
    return draft;
}

export const drawingTool = (tool: DrawTool): DrawTool => tool === "buildingRect" ? "rect" : tool;

export function drawingReady(draft: GeoDraft): boolean {
    const { tool, nodes, strip } = draft;
    if (strip) return strip.along !== undefined && (strip.anchors.length === 0 || strip.anchors.length === 2);
    if (tool === "continueCurve") return !!nodes.length || !!draft.closed;
    if (closedTools.includes(tool) || draft.curve?.requiredClosed) return nodes.length >= 3;
    if (profileGroupForTool(tool) || tool === "section" || tool === "geometryCurve" || tool === "road" || tool === "redrawCurve") return nodes.length >= 2;
    if (pointTools.includes(tool)) return !!nodes.length;
    return true;
}
export function stripDraftSource({ along, outline, within, anchors }: StripDraft): StripSource | undefined {
    if (along !== undefined) return { along, outline, range: stripRange(anchors), within };
}
function stripPreview(e: Editor, source: StripSource): Segment[] | undefined {
    const d = e.project.design, c = stripConstruction(source);
    const shapes = new Map([...e.project.terrain.regions].map(([id, r]) => [id, r.shape]));
    return makeShape({ id: "", label: "", field: heightId, construction: c, function: { type: "blend" } }, shapes, d.grid.step / 8).spine;
}
export function updatePreview(e: Editor, draft: GeoDraft, alternate = false): void {
    const { cursor, start, radius, nodes, strip } = draft, tool = drawingTool(draft.tool);
    draft.path = undefined;
    if (strip) {
        const source = stripDraftSource(strip), key = JSON.stringify(source);
        if (key !== strip.previewKey) {
            strip.spine = source && stripPreview(e, source);
            strip.previewKey = key;
        }
        const hit = cursor && stripHit(e, strip, cursor, alternate, draft.owner);
        strip.hovered = hit && canPickStripHit(strip, hit) ? hit : undefined;
    }
    else if (start && cursor && (tool === "rect" || tool === "circle" || tool === "sector")) {
        try {
            draft.path = tool === "sector" && !radius ? undefined : shapePath(tool, start, radius ?? cursor, () => "", cursor);
        }
        catch { /* The drag has not defined an area yet. */ }
    }
    else if (doubleClickTools.includes(tool) && (nodes.length || draft.curve?.endpoint !== undefined)) {
        const preview = [...nodes];
        if (draft.down) preview.push(drawingNode(e, draft.down, draft.handle));
        else if (cursor) preview.push(drawingNode(e, cursor));
        const continued = draft.curve?.endpoint;
        draft.path = continued === undefined ? penPath(preview, closedTools.includes(tool) || !!draft.curve?.requiredClosed) :
            extendCurve(draft.curve!.original, preview, continued, !!draft.closed);
    }
}

type DrawingNode = CurveNode | {
    readonly id: "";
    readonly p: Point;
    readonly mode: import("./penNodes.ts").PenNodeMode;
};

function drawingNode(e: Editor, point: Point, drag?: Point): DrawingNode {
    if (drag && distance(point, drag)) return penNode("", point, drag);
    return { id: "", p: point, mode: e.penNodeMode ?? "corner" } as const;
}

function updateStripSteps(strip: StripDraft): void {
    const steps: StripDraft["steps"] = [];
    for (const field of ["along", "outline", "within"] as const) if (strip[field] !== undefined) steps.push(field);
    if (strip.anchors.length) steps.push("from");
    if (strip.anchors.length === 2) steps.push("to");
    strip.steps = steps;
}

export function undoStripStep(strip: StripDraft): void {
    const step = strip.steps.pop();
    if (step === "to" || step === "from") strip.anchors.pop();
    else if (step) {
        strip[step] = undefined;
        if (step === "along") strip.lastPicked = undefined;
    }
}

function stripHit(e: Editor, strip: StripDraft, at: Point, alternate: boolean, owner?: string): StripHit | undefined {
    const view = e.mapView;
    if (!view) return;
    const nodes = view.project.design.geoNodes;
    const before = owner === undefined ? nodes.length : e.project.design.geoNodes.findIndex(n => n.id === owner);
    const source = strip.along === undefined ? undefined : nodes.find((n, i) => i < before && n.id === strip.along);
    if (source?.construction.type === "outline") {
        let nearest: Extract<StripHit, { kind: "node" }> | undefined, gap = Infinity;
        for (const [outline, path] of source.construction.outlines.entries()) {
            const hit = hitCurveVertex(path, at, e.map.scale);
            if (!hit) continue;
            const next = distance(hit.point, at);
            if (next < gap || next === gap && outline === strip.outline) {
                nearest = { kind: "node", id: source.id, outline, nodeId: path.nodes[hit.index].id };
                gap = next;
            }
        }
        if (nearest) return nearest;
    }
    const hits = e.map.terrainHits(view, at, before);
    let hit = hits.next().value;
    if (alternate && hit) {
        const candidates = [hit, ...hits], after = candidates.findIndex(candidate => candidate.id === (strip.lastPicked ?? strip.along));
        hit = candidates[(Math.max(0, after) + 1) % candidates.length];
    }
    if (!hit) return;
    return hit.id === strip.along && hit.outline !== undefined ? { kind: "outline", id: hit.id, outline: hit.outline } :
        { kind: "geo", id: hit.id };
}

function canPickStripHit(strip: StripDraft, hit: StripHit): boolean {
    if (hit.kind === "node") return true;
    if (hit.kind === "outline") return hit.outline !== strip.outline;
    return hit.id !== strip.along && strip.within === undefined;
}

function pickStripPoint(e: Editor, strip: StripDraft, at: Point, alternate: boolean, owner?: string): void {
    const hit = stripHit(e, strip, at, alternate, owner);
    if (!hit) return;
    strip.lastPicked = hit.id;
    if (!canPickStripHit(strip, hit)) return;
    if (hit.kind === "node") {
        const [from] = strip.anchors;
        if (strip.outline !== hit.outline || strip.anchors.length !== 1) strip.anchors = [hit.nodeId];
        else strip.anchors = from === hit.nodeId ? [] : [from, hit.nodeId];
        strip.outline = hit.outline;
    }
    else if (hit.kind === "outline") {
        strip.outline = hit.outline;
        strip.anchors = [];
    }
    else if (strip.along === undefined) strip.along = hit.id;
    else if (e.project.design.geoNodes.findLast(n => n.id === strip.along || n.id === hit.id)?.id === hit.id) {
        strip.within = strip.along;
        strip.along = hit.id;
        strip.outline = undefined;
        strip.anchors = [];
    }
    else strip.within = hit.id;
    updateStripSteps(strip);
}

function drawingSnap(e: Editor, draft: GeoDraft) {
    const { snap } = mapSnapTargets(e), { tool, owner, member, curve } = draft;
    const design = e.project.design;
    const f = owner ? geoAt(design, owner)?.function : undefined, group = profileGroupForTool(tool);
    const path = tool === "shore" ? -1 : f && group && member !== undefined ? profileIndex(f, group, member) : undefined;
    const slot = curve ? e.curves.slots.get(curve.key) : owner && path !== undefined ? geometrySlot(design, owner, path) : undefined;
    const source = slot && e.curves.source(slot).slot;
    const index = tool === "center" && f?.type === "slope" && f.kind === "radial" ? 0 : undefined;
    const exclude = source ? { group: source.key, indices: curve?.endpoint === undefined ? undefined : [curve.endpoint] } :
        owner && index !== undefined ? { group: parameterSnapGroup(owner), indices: [index] } : undefined;
    return (point: Point, alignmentPoints: readonly Point[]) => snap(point, e.map.scale, { alignmentPoints, exclude });
}

const draftSnaps = new WeakMap<GeoDraft, ReturnType<typeof drawingSnap>>();
function snapDraft(e: Editor, draft: GeoDraft, raw: Point, draggingHandle: boolean, ev: SnapModifiers): import("../../core/edit/snapping.ts").SnapResult {
    const { down, nodes, curve, start } = draft, tool = drawingTool(draft.tool);
    if (tool === "strip") return { point: raw };
    const pen = doubleClickTools.includes(tool);
    const extending = curve?.endpoint !== undefined;
    const previous = nodes.at(-1)?.p ?? (extending ? curve.original.nodes[curve.endpoint!].p : undefined);
    const origin = draggingHandle ? down : tool === "rect" || tool === "sector" ? start : tool === "section" || pen ? previous : undefined;
    const modified = modifiedSnapPoint(raw, ev, origin, tool === "rect");
    if (modified) return { point: modified };

    const first = extending ? curve.original.nodes.at(curve.endpoint === 0 ? -1 : 0)?.p : nodes[0]?.p;
    const alignmentPoints = (draggingHandle ? [down] : pen ? [previous, first] : []).filter(p => p !== undefined);
    let snap = draftSnaps.get(draft);
    if (!snap) draftSnaps.set(draft, snap = drawingSnap(e, draft));
    return snap(raw, alignmentPoints);
}

export function finishCurveDraft(d: Design, draft: GeoDraft, terrain?: Terrain): string | undefined {
    const id = nodeIds(d);
    const nodes = draft.nodes.map(v => ({ ...v, id: id() }));
    if (draft.tool === "geometryPoint") return addGeometry(d, { point: nodes[0].p }, newGeometryName, true);
    if (draft.tool === "geometryCurve" || draft.tool === "geometryClosed" || draft.tool === "road")
        return addGeometry(d, { curve: penPath(nodes, draft.tool === "geometryClosed") }, newGeometryName, draft.tool !== "road");
    const { key, endpoint, requiredClosed } = draft.curve!;
    editCurveSource(d, key, (curve, local) => {
        for (const node of nodes) node.p = local(node.p);
        if (endpoint !== undefined) {
            Object.assign(curve, extendCurve(curve, nodes, endpoint, !!draft.closed));
            return;
        }
        Object.assign(curve, penPath(nodes, requiredClosed || !!draft.closed));
    }, endpoint !== undefined ? { extendFrom: endpoint } : { redraw: p => tenth(terrain && sampleField(terrain, heightId, p)) });
    return nodes.at(-1)?.id;
}

export function finishDraft(d: Design, terrain: Terrain, draft: GeoDraft): TerrainNode {
    const { tool, owner, member, strip } = draft, n = owner === undefined ? undefined : geoAt(d, owner);
    if (strip) {
        const source = stripDraftSource(strip)!;
        if (n?.construction.type === "strip") {
            setStripSource(n, source);
            return n;
        }
        return createStrip(d, source, newTerrainName);
    }
    const group = profileGroupForTool(tool);
    if (group && n) {
        const f = n.function, closed = !!draft.closed;
        if (draft.nodes.length < (closed ? 3 : 2)) throw Error(closed ? i18n.t("errors.closedNodes") : i18n.t("errors.openNodes"));
        const id = nodeIds(d), line = penPath(draft.nodes.map(v => ({ ...v, id: id() })), closed);
        const slot = member === undefined ? undefined : geometrySlot(d, n.id, profileIndex(f, group, member));
        const height = (p: Point): number => tenth(sampleField(terrain, heightId, p));
        if (slot) editCurveSource(d, slot.key, (curve, local) => {
            for (const v of line.nodes) v.p = local(v.p);
            Object.assign(curve, line);
        }, { redraw: height });
        else {
            const members = f.type === "mountain" && group !== "lines" ? f[group] : f.type === "slope" && f.kind === "path" && group === "lines" ? f.lines : undefined;
            if (!members) throw Error(i18n.t("errors.functionMember", { name: i18n.t(profileGroups[group].label) }));
            const quantities = nodeQuantities(profileGroups[group].kind);
            const profile: ProfileCurve = structuredClone(line), records: NodeRecords = {};
            writeCurveProfile(records, seedProfile(profile, quantities, d.grid.step / 8, group !== "lines", height), quantities);
            members.push({ curve: addGeometry(d, { curve: line }, newGeometryName), ...records });
        }
        return n;
    }
    if (pointTools.includes(tool)) {
        const p = draft.nodes[0]?.p;
        if (!p) throw Error(i18n.t("errors.choosePoint"));
        const h = tenth(sampleField(terrain, heightId, p));
        if (tool === "peak" && n?.function.type === "mountain") {
            const path = ["peaks", n.function.peaks.length];
            writeAt(n.function, path, { at: holdPoint(d, p, newGeometryName), height: h });
            fillFunctionParameters(n.function, path);
        }
        if (tool === "center" && n) {
            if (n.function.type === "slope") movePointGeometry(d, n.function.center, p);
            else n.function = defaultFunction(d, "slope", newGeometryName, { slope: "radial", center: p });
        }
        return n!;
    }
    const path = outlineDraftPath(d, draft);
    if (tool === "shore" && n) {
        if (n.function.type === "coast") editCurveSource(d, geometrySlot(d, n.id, -1)!.key, (curve, local) => {
            for (const v of path.nodes) v.p = local(v.p);
            Object.assign(curve, path);
        });
        else n.function = defaultFunction(d, "coast", newGeometryName, { shore: path,
            center: constructionCenter(resolveDesign(d).geoNodes.find(v => v.id === n.id)!.construction, d.grid.step, terrain.grid, terrain.regions.get(n.id)) });
        return n;
    }
    if (tool === "addOutline" && n?.construction.type === "outline") {
        n.construction.outlines.push({ curve: addGeometry(d, { curve: path }, newGeometryName) });
        return n;
    }
    return createOutline(d, path, newTerrainName, newGeometryName, draft.above);
}
export function outlineDraftPath(d: Design, draft: GeoDraft): import("../../core/design/v5.ts").ClosedCurve {
    const tool = drawingTool(draft.tool), nextId = nodeIds(d);
    return tool === "rect" || tool === "circle" || tool === "sector" ?
        shapePath(tool, draft.start!, draft.radius ?? draft.cursor!, nextId, draft.cursor) :
        closedPen(draft.nodes.map(v => ({ ...v, id: nextId() })));
}

function closingPoint(draft: GeoDraft, at: Point, scale: number): boolean {
    const { curve, nodes } = draft;
    if (draft.tool === "geometryCurve" || draft.tool === "road" || curve?.openOnly) return false;
    if (curve?.endpoint !== undefined) {
        const original = curve.original.nodes, other = original[curve.endpoint === 0 ? original.length - 1 : 0];
        return original.length + nodes.length >= 3 && distance(at, other.p) * scale < 7;
    }
    return nodes.length >= 3 && distance(at, nodes[0].p) * scale < 7;
}

export function draftPointer(e: Editor, phase: "down" | "move" | "up", raw: Point, ev: SnapModifiers & { altKey: boolean }): boolean {
    const draft = e.geoDraft;
    if (!draft) return false;
    if (draft.point) {
        const choice = ev.ctrlKey ? undefined : e.pickPoint(raw);
        draft.point.hovered = choice?.point;
        draft.cursor = raw;
        if (phase === "down") draft.down = raw;
        if (phase === "up") {
            const down = draft.down;
            draft.down = undefined;
            if (down && distance(raw, down) * e.map.scale <= 3) void e.finishPointPlacement(raw, choice?.reference);
        }
        return true;
    }
    const pick = draft.curve?.pick;
    if (pick) {
        const candidate = ev.ctrlKey ? undefined : e.map.pickCurve(e.curveChoices, raw, e.project.design.grid.step / 8);
        pick.hovered = candidate;
        if (phase === "move") return true;
        if (phase === "up") {
            draft.down = undefined;
            if (candidate && pick.pressed === candidate) void e.chooseCurveFromMap(draft.curve!.key, candidate);
            else pick.pressed = undefined;
            return true;
        }
        if (candidate) {
            pick.pressed = candidate;
            draft.down = raw;
            return true;
        }
        if (e.blockCurveRedraw(draft.curve!.key)) return true;
        delete draft.curve!.pick;
    }
    const { downRaw } = draft, tool = drawingTool(draft.tool);
    const pen = doubleClickTools.includes(tool);
    const dragged = phase !== "down" && !!downRaw && distance(downRaw, raw) * e.map.scale > 8;
    const result = snapDraft(e, draft, raw, pen && dragged, ev), at = result.point;
    e.snapGuides = phase === "up" ? undefined : result.guides;
    draft.handle = pen && dragged ? at : undefined;
    if (phase === "down") {
        draft.down = at;
        draft.downRaw = raw;
        if (["rect", "circle", "sector"].includes(tool)) draft.start ??= at;
    }
    draft.cursor = at;
    if (phase !== "up") {
        updatePreview(e, draft, ev.altKey);
        return true;
    }
    const down = draft.down;
    draft.down = draft.downRaw = draft.handle = undefined;
    if (!down || !downRaw) return true;
    let complete = false;
    if (draft.strip) pickStripPoint(e, draft.strip, at, ev.altKey, draft.owner);
    else if (tool === "rect" || tool === "circle" || tool === "sector") {
        if (draft.radius) complete = true;
        else if (!dragged && !draft.sizing) {
            draft.sizing = true;

        }
        else if (tool === "sector") {
            if (distance(draft.start!, at) < 1e-6) throw Error(i18n.t("errors.sameCircleStart"));
            draft.radius = at;

        }
        else complete = true;
    }
    else if (pen && !dragged && closingPoint(draft, downRaw, e.map.scale)) {
        draft.closed = true;
        complete = true;
    }
    else {
        const node = pen ? drawingNode(e, down, dragged ? at : undefined) : penNode("", down);
        if (pointTools.includes(tool)) {
            draft.nodes = [node];
            complete = true;
        }
        else if (tool === "section") {
            const first = draft.nodes[0];
            if (first && distance(first.p, node.p) === 0) throw Error(i18n.t("errors.sameEndpoint"));
            draft.nodes = first ? [first, node] : [node];
            complete = !!first;
        }
        else draft.nodes.push(node);
    }
    updatePreview(e, draft, ev.altKey);
    if (complete) void e.completeDrawing();
    return true;
}
export function geoAt<N extends { id: string }>(d: { geoNodes: N[] }, id: string): Exclude<N, ElementBase> {
    return d.geoNodes.find((n): n is Exclude<N, ElementBase> => n.id === id && !isElementBase(n))!;
}