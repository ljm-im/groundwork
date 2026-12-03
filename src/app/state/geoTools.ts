import { newGeometryName, newTerrainName } from "./defaultNames.ts";
import * as i18n from "../i18n.svelte.ts";
import { type Design, type NodeRecords, type Point, type ProfileCurve, type ResolvedDesign, type ResolvedGeoNode, type CurveNode, type GeoNode } from "../../core/design/v5.ts";
import { heightId } from "../../core/design/defaults.ts";
import { fillFunctionParameters } from "../../core/design/functionTable.ts";
import { movePointGeometry } from "../../core/edit/controls.ts";
import { writeCurveProfile } from "../../core/design/polyline.ts";
import { resolveDesign } from "../../core/design/parameters.ts";
import { curveSlotName, geometrySlot, nodeQuantities, profileGroupForTool, profileGroups, profileIndex, holderLabel } from "../../core/design/curveReferences.ts";
import { editCurveSource, seedProfile } from "../../core/edit/curveEdits.ts";
import { writeAt } from "../../core/design/address.ts";
import { type DrawTool, type GeoDraft } from "../../core/edit/types.ts";
import { closedPen, extendCurve, penNode, penPath, shapePath } from "../../core/edit/paths.ts";
import { addGeometry, addOutline, createOutline, createStrip, defaultFunction, holdPoint, nodeIds, setStripSource, stripConstruction, stripRange, tenth, type StripSource } from "../../core/edit/geoNodes.ts";
import { distance } from "../../core/math/geometry.ts";
import { constructionCenter, makeShape } from "../../core/design/regions.ts";
import { sampleField, type Terrain } from "../../core/design/results.ts";
import { mapSnapTargets, modifiedSnapPoint, parameterSnapGroup, type SnapModifiers } from "./mapSnaps.ts";
type Editor = import("./session.svelte.ts").Editor;

export const drawingTools: DrawTool[] = ["pen", "rect", "circle", "sector", "strip", "addOutline", "shore", "ridge", "valley", "peak", "slopeLine", "center", "section", "geometryPoint", "geometryCurve", "geometryClosed", "redrawCurve", "continueCurve"];
const closedTools: DrawTool[] = ["pen", "addOutline", "shore", "geometryClosed"];
export const doubleClickTools: DrawTool[] = [...closedTools, "ridge", "valley", "slopeLine", "geometryCurve", "redrawCurve", "continueCurve"];
const pointTools: DrawTool[] = ["peak", "center", "geometryPoint"];

export function startDrawing(e: Editor, tool: DrawTool, owner?: string, member?: number): GeoDraft {
    const d = e.project.design;
    const ids = tool !== "strip" && e.selection?.kind === "geoNode" ? [e.selection.id] : [];
    let outline: number | undefined;
    let anchors: string[] = [];
    if (tool === "strip" && owner) {
        const c = d.geoNodes.find(n => n.id === owner)?.construction;
        if (c?.type === "strip") {
            ids.push(c.along);
            if (c.within !== undefined) ids.push(c.within);
            outline = c.outline;
            if (c.range) anchors = [c.range.from, c.range.to];
        }
    }
    return { tool, owner, member, ids, outline, nodes: [], anchors, reverse: false };
}

export function startCurveDrawing(e: Editor, tool: "redrawCurve" | "continueCurve", key: string, endpoint?: number, geometryPage = false): GeoDraft {
    const graph = e.curves, slot = graph.slots.get(key)!;
    const owner = slot.location.kind === "geo" ? slot.location.id : undefined;
    const draft = startDrawing(e, tool, owner);
    const kind = slot.holder?.kind;
    const curveName = kind === "valley" ? i18n.t("drawing.valleyLine") : kind === "line" ? i18n.t("drawing.slopeLine") : undefined;
    const source = graph.source(slot), ownPage = geometryPage || !slot.holder;
    const name = ownPage ? source.slot.name : i18n.render(curveSlotName(slot));
    const part = kind === "outline" ? slot.holder!.label : slot.holder && holderLabel(slot.holder);
    const label = curveName ?? (kind === "ridge" ? i18n.t("drawing.ridgeLine") : part && i18n.render(part));
    const redrawTitle = ownPage ? i18n.t("geometry.redrawNamed", { name: source.slot.name }) : i18n.t("geometry.redrawPart", { name: slot.name, part: label });
    draft.curve = { key, endpoint, name, redrawTitle, original: graph.materialize(slot),
        pen: ownPage || slot.location.path[0] === "construction" ? "boundary" : "terrain",
        requiredClosed: ownPage ? source.curve.closed : graph.needsClosed(source.slot),
        ...(ownPage && tool === "redrawCurve" && !source.curve.closed && { openOnly: true as const }) };
    return draft;
}

export function drawingReady(draft: GeoDraft): boolean {
    const { tool, nodes, ids, anchors } = draft;
    if (tool === "strip") return ids.length > 0 && anchors.length !== 1;
    if (tool === "continueCurve") return !!nodes.length || !!draft.closed;
    if (closedTools.includes(tool) || draft.curve?.requiredClosed) return nodes.length >= 3;
    if (profileGroupForTool(tool) || tool === "section" || tool === "geometryCurve" || tool === "redrawCurve") return nodes.length >= 2;
    if (pointTools.includes(tool)) return !!nodes.length;
    return true;
}
function stripSource(d: ResolvedDesign, draft: GeoDraft): ResolvedGeoNode | undefined {
    return d.geoNodes.findLast(n => draft.ids.includes(n.id));
}
export function stripDraftSource(d: Design, draft: GeoDraft): StripSource {
    const [along, within] = draft.owner ? draft.ids : d.geoNodes.filter(n => draft.ids.includes(n.id)).map(n => n.id).reverse();
    return { along, outline: draft.outline, range: stripRange(draft.anchors, draft.reverse), within };
}
function stripPreview(e: Editor, draft: GeoDraft): import("../../core/design/path.ts").Segment[] | undefined {
    const d = e.project.design, c = stripConstruction(stripDraftSource(d, draft));
    const shapes = new Map([...e.project.terrain.regions].map(([id, r]) => [id, r.shape]));
    return makeShape({ id: "", label: "", field: heightId, construction: c, function: { type: "blend" } }, shapes, d.grid.step / 8).spine;
}
export function updatePreview(e: Editor, draft: GeoDraft): void {
    const { tool, cursor, start, radius, nodes } = draft;
    draft.path = undefined;
    if (tool === "strip") {
        const range = JSON.stringify([draft.ids, draft.outline, draft.anchors, draft.reverse]);
        if (range !== draft.spineRange) {
            try {
                draft.spine = draft.ids.length ? stripPreview(e, draft) : undefined;
            }
            catch {
                draft.spine = undefined;
            }
            draft.spineRange = range;
        }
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

function pickStripPoint(e: Editor, draft: GeoDraft, at: Point, alt: boolean): void {
    const canPickSource = !draft.owner && !draft.anchors.length && draft.ids.length < 2;
    const pickSource = (): boolean => {
        const node = e.map.pickGeo(e.mapProject, at, alt ? draft.ids.at(-1) : undefined, draft.ids);
        if (!node) return false;
        draft.ids.push(node.id);
        return true;
    };
    if (alt && canPickSource && pickSource()) return;
    const source = stripSource(e.project.resolved, draft);
    const nodes = source?.construction.type === "outline" ? source.construction.outlines.flatMap((p, outline) =>
        draft.anchors.length === 1 && outline !== draft.outline ? [] : p.nodes.map(node => ({ node, outline }))) : [];
    const hit = nodes.filter(v => distance(v.node.p, at) * e.map.scale <= 9).sort((a, b) => distance(a.node.p, at) - distance(b.node.p, at))[0];
    if (hit) {
        draft.outline = hit.outline;
        draft.anchors = draft.anchors.length !== 1 ? [hit.node.id] : draft.anchors[0] !== hit.node.id ? [...draft.anchors, hit.node.id] : [];
    }
    else if (canPickSource && !alt) pickSource();
}

function drawingSnap(e: Editor, draft: GeoDraft) {
    const { snap } = mapSnapTargets(e), { tool, owner, member, curve } = draft;
    const design = e.project.design;
    const f = owner ? design.geoNodes.find(n => n.id === owner)?.function : undefined, group = profileGroupForTool(tool);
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
    const { tool, down, nodes, curve, start } = draft;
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
    if (draft.tool === "geometryCurve" || draft.tool === "geometryClosed")
        return addGeometry(d, { curve: penPath(nodes, draft.tool === "geometryClosed") }, newGeometryName, true);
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

export function finishDraft(d: Design, terrain: Terrain, draft: GeoDraft): GeoNode {
    const { tool, owner, member } = draft, n = d.geoNodes.find(n => n.id === owner);
    if (tool === "strip") {
        const source = stripDraftSource(d, draft);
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
    const nextId = nodeIds(d);
    const path = (tool === "rect" || tool === "circle" || tool === "sector") ?
        shapePath(tool, draft.start!, draft.radius ?? draft.cursor!, nextId, draft.cursor) :
        closedPen(draft.nodes.map(v => ({ ...v, id: nextId() })));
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
        addOutline(d, n, path, newGeometryName);
        return n;
    }
    return createOutline(d, path, newTerrainName, newGeometryName, draft.ids[0]);
}
function closingPoint(draft: GeoDraft, at: Point, scale: number): boolean {
    const { curve, nodes } = draft;
    if (draft.tool === "geometryCurve" || curve?.openOnly) return false;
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
    const { tool, downRaw } = draft;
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
        updatePreview(e, draft);
        return true;
    }
    const down = draft.down;
    draft.down = draft.downRaw = draft.handle = undefined;
    if (!down || !downRaw) return true;
    let complete = false;
    if (tool === "strip") pickStripPoint(e, draft, at, ev.altKey);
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
    updatePreview(e, draft);
    if (complete) void e.completeDrawing();
    return true;
}
export function geoAt<N extends { id: string }>(d: { geoNodes: N[] }, id: string): N {
    return d.geoNodes.find(n => n.id === id)!;
}