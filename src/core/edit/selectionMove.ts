import { readAt, type Address } from "../design/address.ts";
import { geoPointSlots, geometryAt, offsetPoint, placedPoint, pointGeometryId, translateCurve, type curveGraph } from "../design/curveReferences.ts";
import { neighbor } from "../design/path.ts";
import { type Design, type GeometryObject, type Point, type PointHolder, type ResolvedDesign } from "../design/v5.ts";
import { translateHolder } from "./controls.ts";
import { previewNodes, previewPoint, type ControlPreview } from "./geoControls.ts";
import { pointSlotForSelection, selectionLayers, selectionPlacement, type SelectionPath } from "./selection.ts";

type CurveGraph = ReturnType<typeof curveGraph>;
export type SelectionMove = {
    curveHolders: ReadonlySet<string>;
    pointHolders: ReadonlyMap<PointHolder, Address>;
    shapes: ReadonlyMap<string, ReadonlySet<string> | null>;
    screenMarks: ReadonlySet<string>;
};

export function selectionMove(d: Design, graph: CurveGraph, paths: readonly SelectionPath[]): SelectionMove {
    const curveHolders = new Set<string>(), pointHolders = new Map<PointHolder, Address>(),
        shapes = new Map<string, Set<string> | null>(), screenMarks = new Set<string>();
    for (const path of paths) {
        const { root, leaf, holder, geometry, part } = selectionLayers(path);
        if (!root || !leaf) continue;
        if (leaf.kind === "geoNode") {
            for (const slot of graph.holders.values()) if (slot.location.id === root.id) curveHolders.add(graph.holder(slot).key);
            const index = d.geoNodes.findIndex(n => n.id === root.id);
            for (const slot of geoPointSlots(d.geoNodes[index], index)) pointHolders.set(slot.value, slot.path);
        }
        else if (leaf.kind === "section") {
            for (const index of [0, 1]) {
                const slot = pointSlotForSelection(d, { root, holder: { kind: "holder", group: "endpoints", index } });
                if (slot) pointHolders.set(slot.value, slot.path);
            }
        }
        else if (leaf.kind === "holder" || leaf.kind === "mark" || leaf.kind === "element") {
            const slot = pointSlotForSelection(d, { root, holder });
            if (slot) pointHolders.set(slot.value, slot.path);
            else if (leaf.kind === "mark") screenMarks.add(root.id);
            else {
                const curve = selectionPlacement(d, graph, root, leaf.kind === "element" ? { kind: "holder", group: "centerline", index: 0 } : holder)?.slot?.holder;
                if (curve) curveHolders.add(graph.holder(curve).key);
            }
        }
        else if (leaf.kind === "geometry") shapes.set(leaf.id, null);
        else if (part) {
            const id = geometry?.id ?? selectionPlacement(d, graph, root, holder)?.id;
            if (!id || shapes.get(id) === null) continue;
            const nodes = shapes.get(id) ?? new Set<string>();
            nodes.add(part.nodeId);
            const item = geometryAt(d, id);
            if (part.kind === "segment" && item && "curve" in item) {
                const index = item.curve.nodes.findIndex(node => node.id === part.nodeId);
                const next = neighbor(item.curve, index, 1);
                if (next !== undefined) nodes.add(item.curve.nodes[next].id);
            }
            shapes.set(id, nodes);
        }
    }
    return { curveHolders, pointHolders, shapes, screenMarks };
}

export function selectionPointMoves(move: SelectionMove, holder: PointHolder): boolean {
    const nodes = move.shapes.get(pointGeometryId(holder));
    return move.pointHolders.has(holder) || nodes === null || "node" in holder && !!nodes?.has(holder.node);
}

function movedGeometry(item: GeometryObject, nodes: ReadonlySet<string> | null, delta: Point): GeometryObject {
    if ("point" in item) return { ...item, point: offsetPoint(item.point, delta) };
    if (!nodes) return { ...item, curve: translateCurve(item.curve, delta) };
    const curve = { ...item.curve, nodes: item.curve.nodes.map(node =>
        nodes.has(node.id) ? { ...node, p: offsetPoint(node.p, delta) } : node) };
    return { ...item, curve };
}

export function previewSelectionMove(d: Design, resolved: ResolvedDesign, graph: CurveGraph, move: SelectionMove) {
    const affected = new Set([
        ...[...move.curveHolders].flatMap(key => graph.holderPlacements(graph.holders.get(key)!)),
        ...[...move.shapes.keys()].flatMap(graph.curvePlacements)
    ]);
    const placements = [...affected].filter(holder => holder.active).map(holder => {
        const slot = graph.ofHolder(holder);
        return { holder, slot, offset: graph.offset(slot), source: graph.source(slot),
            shifts: move.curveHolders.has(graph.holder(holder).key) };
    });
    const geoPoints = d.geoNodes.flatMap(geoPointSlots).filter(slot => selectionPointMoves(move, slot.value));
    const marks = d.marks.filter(mark => move.screenMarks.has(mark.id));
    return (delta: Point, pixels: Point): ControlPreview => {
        const { nodes, roadCurves, update, placeCurve } = previewNodes(resolved);
        const geometries = new Map([...move.shapes].map(([id, indices]) => [id, movedGeometry(d.geometry[id], indices, delta)]));
        const heldPoints = new Map([...move.pointHolders.keys()].map(holder => [holder, offsetPoint(placedPoint(d, holder), delta)]));
        const screenMarks = new Map(marks.map(mark => [mark.id, offsetPoint(mark.screen, pixels)]));
        const preview = { nodes, geometries, roadCurves, heldPoints, screenMarks };
        for (const slot of geoPoints) {
            const point = previewPoint(slot.value, preview);
            if (point && slot.location.kind === "geo") update(slot.location.index!, slot.location.path, point);
        }
        for (const { holder, slot, offset, source, shifts } of placements) {
            const item = geometries.get(source.id);
            const curve = item && "curve" in item ? item.curve : graph.shape(slot);
            placeCurve(holder, slot, translateCurve(curve, shifts ? offsetPoint(offset, delta) : offset));
        }
        return preview;
    };
}

export function commitSelectionMove(d: Design, graph: CurveGraph, move: SelectionMove, delta: Point, pixels: Point): void {
    if (delta.some(Boolean)) {
        for (const key of move.curveHolders) translateHolder(graph.holder(graph.holders.get(key)!).value, delta);
        for (const address of move.pointHolders.values()) translateHolder(readAt(d, address) as PointHolder, delta);
        for (const [id, nodes] of move.shapes) d.geometry[id] = movedGeometry(d.geometry[id], nodes, delta);
    }
    if (pixels.some(Boolean)) for (const mark of d.marks)
        if (move.screenMarks.has(mark.id)) mark.screen = offsetPoint(mark.screen, pixels);
}