import { fieldSettings } from "../design/defaults.ts";
import { type Address } from "../design/address.ts";
import { curveGraph, geoPointSlots, geometryAt, markPointSlot, pointGeometryId, profileIndex, sectionPointSlot, type CurveSlot, type PointSlot } from "../design/curveReferences.ts";
import { neighbor, pathHandle } from "../design/path.ts";
import { isBaseConstruction, isElementBase, type Curve, type Design, type GeoNode, type PlacedGeoNode, type PointHolder } from "../design/v5.ts";
import { arcHandle } from "./paths.ts";
import { controlOwner, curveMember, type GeoControl, type GeometryTarget } from "./geoControls.ts";
import { type HolderGroup, type HolderLayer, type PointTarget, type Selection } from "./types.ts";

export { type HolderGroup, type HolderLayer, type PointTarget } from "./types.ts";
type GeometryLayer = { kind: "geometry"; id: string };
export type CurvePartLayer = { kind: "vertex" | "segment"; nodeId: string };
type ChildLayer = HolderLayer | GeometryLayer | CurvePartLayer;
export type SelectionPath = readonly [Selection, ...ChildLayer[]];

export type SelectionType = Exclude<Selection["kind"], "geometry" | "mark" | "element"> | HolderGroup | CurvePartLayer["kind"] |
    "point" | "curve" | "text" | "scale" | "road" | "building";

export function selectionType(design: Design, path: SelectionPath): SelectionType | undefined {
    const leaf = path.at(-1)!;
    switch (leaf.kind) {
        case "holder": return leaf.group;
        case "geometry": {
            const item = geometryAt(design, leaf.id);
            return item && ("point" in item ? "point" : "curve");
        }
        case "mark": return design.marks.find(mark => mark.id === leaf.id)?.kind;
        case "element": return design.elements.find(element => element.id === leaf.id)?.object.type;
        default: return leaf.kind;
    }
}

export const holderLayer = (group: HolderGroup, index = 0): HolderLayer => ({ kind: "holder", group, index });

type SelectionLayers = {
    root: Selection | undefined;
    holder: HolderLayer | undefined;
    leaf: Selection | ChildLayer | undefined;
    geometry: Selection | GeometryLayer | undefined;
    part: CurvePartLayer | undefined;
};

export function selectionLayers(path: SelectionPath | null | undefined): SelectionLayers {
    const root = path?.[0], second = path?.[1], leaf = path?.at(-1);
    const holder = second?.kind === "holder" ? second : undefined;
    const geometry = root?.kind === "geometry" ? root : (holder ? path?.[2] : second);
    return { root, holder, leaf, geometry: geometry?.kind === "geometry" ? geometry : undefined,
        part: leaf?.kind === "vertex" || leaf?.kind === "segment" ? leaf : undefined };
}

function sameLayer(a: SelectionPath[number], b: SelectionPath[number]): boolean {
    if (a.kind === "holder") return b.kind === a.kind && b.group === a.group && b.index === a.index;
    if (a.kind === "vertex" || a.kind === "segment") return b.kind === a.kind && b.nodeId === a.nodeId;
    return b.kind === a.kind && "id" in a && "id" in b && a.id === b.id;
}

export function commonSelectionLength(a: SelectionPath, b: SelectionPath): number {
    const limit = Math.min(a.length, b.length);
    let length = 0;
    while (length < limit && sameLayer(a[length], b[length])) length++;
    return length;
}

export function includesSelection(path: SelectionPath, prefix: SelectionPath): boolean {
    return commonSelectionLength(path, prefix) === prefix.length;
}

export function sameSelection(a: SelectionPath, b: SelectionPath): boolean {
    return a.length === b.length && includesSelection(a, b);
}

export function selectionPrefix(path: SelectionPath, length: number): SelectionPath {
    return path.length <= length ? path : [path[0], ...(path.slice(1, length) as ChildLayer[])];
}

export function geometrySelectionPath(path: SelectionPath): SelectionPath {
    const { part } = selectionLayers(path);
    return part ? selectionPrefix(path, path.length - 1) : path;
}

type TerrainObject = GeoNode | PlacedGeoNode;

export function holderForTarget(n: TerrainObject, { kind, index }: GeometryTarget): HolderLayer | undefined {
    if ("element" in n || isBaseConstruction(n.construction)) return;
    if (kind === "outline") return holderLayer("outlines", index);
    const f = n.function;
    if (kind === "parameter") {
        if (f.type === "mountain") return holderLayer("peaks", index - f.ridges.length);
        if (f.type === "coast") return holderLayer("harbor");
        if (f.type === "slope" && f.kind === "radial") return holderLayer("center");
        return;
    }
    const member = curveMember(f, index);
    if (member) return holderLayer(member.group, member.index);
    if (f.type === "coast" && index === -1) return holderLayer("shore");
}

export function holderTarget(n: TerrainObject, { group, index }: HolderLayer): GeometryTarget | undefined {
    if ("element" in n) return;
    const f = n.function;
    switch (group) {
        case "outlines": return n.construction.type === "outline" && n.construction.outlines[index] ? { kind: "outline", index } : undefined;
        case "ridges":
        case "valleys": return f.type === "mountain" && f[group][index] ? { kind: "curve", index: profileIndex(f, group, index) } : undefined;
        case "lines": return f.type === "slope" && f.kind === "path" && f.lines[index] ? { kind: "curve", index: profileIndex(f, group, index) } : undefined;
        case "peaks": return f.type === "mountain" && f.peaks[index] ? { kind: "parameter", index: f.ridges.length + index } : undefined;
        case "shore": return f.type === "coast" ? { kind: "curve", index: -1 } : undefined;
        case "harbor": return f.type === "coast" ? { kind: "parameter", index: 0 } : undefined;
        case "center": return f.type === "slope" && f.kind === "radial" ? { kind: "parameter", index: 0 } : undefined;
    }
}

function holderAddress({ group, index }: HolderLayer): Address {
    if (group === "outlines") return ["construction", group, index];
    if (group === "shore" || group === "center") return ["function", group];
    if (group === "harbor") return ["function", group, "center"];
    if (group === "peaks") return ["function", group, index, "at"];
    return ["function", group, index];
}

export function pointSlotForSelection(d: Design, { root, holder }: PointTarget): PointSlot | undefined {
    if (root.kind === "mark" && !holder) {
        const index = d.marks.findIndex(mark => mark.id === root.id), mark = d.marks[index];
        if (mark?.follow === "map") return markPointSlot(mark, index);
    }
    if (root.kind === "section" && holder?.group === "endpoints") {
        const index = d.sections.findIndex(section => section.id === root.id), section = d.sections[index];
        if (section?.points[holder.index]) return sectionPointSlot(section, index, holder.index);
    }
    if (root.kind === "geoNode" && holder && (holder.group === "peaks" || holder.group === "harbor" || holder.group === "center")) {
        const index = d.geoNodes.findIndex(node => node.id === root.id), node = d.geoNodes[index];
        if (!node || holderTarget(node, holder)?.kind !== "parameter") return;
        const address = holderAddress(holder);
        return geoPointSlots(node, index).find(slot => address.length === slot.location.path.length &&
            address.every((value, i) => value === slot.location.path[i]));
    }
}

type SelectionPlacement = {
    id: string;
    offset: import("../math/geometry.ts").Point | undefined;
    point: PointHolder;
    slot: undefined;
} | {
    id: string;
    offset: import("../math/geometry.ts").Point;
    slot: CurveSlot;
    point: undefined;
} | undefined;

export function selectionPlacement(design: Design, graph: ReturnType<typeof curveGraph>, root: Selection, holder?: HolderLayer): SelectionPlacement {
    const point = pointSlotForSelection(design, { root, holder })?.value;
    if (point) return { id: pointGeometryId(point), offset: point.offset, point, slot: undefined };
    if (root.kind === "element" && holder) {
        const property = holder.group === "centerline" && holder.index === 0 ? "centerline" :
            holder.group === "outlines" ? "outlines." + holder.index : undefined;
        const slot = property && graph.slots.get("element:" + root.id + "." + property + ".curve");
        if (slot) return { id: graph.source(slot).id, offset: graph.offset(slot), slot, point: undefined };
    }
    if (root.kind === "geoNode" && holder) {
        const n = design.geoNodes.find(node => node.id === root.id);
        if (!n || !holderTarget(n, holder)) return;
        const address = holderAddress(holder);
        const property = address[0] === "function" ? address.slice(1) : address;
        const slot = graph.slots.get("geo:" + n.id + "." + property.join(".") + ".curve");
        if (slot) return { id: graph.source(slot).id, offset: graph.offset(slot), slot, point: undefined };
    }
}

export function placementSelection(design: Design, graph: ReturnType<typeof curveGraph>, root: Selection, holder?: HolderLayer): SelectionPath {
    const placement = selectionPlacement(design, graph, root, holder);
    if (!placement) return [root];
    const layer = placement.point && "node" in placement.point ? { kind: "vertex", nodeId: placement.point.node } as const :
        { kind: "geometry", id: placement.id } as const;
    return holder ? [root, holder, layer] : [root, layer];
}

export function selectionRoot(design: Design, root: Selection): Selection {
    if (root.kind !== "geoNode") return root;
    const node = design.geoNodes.find(n => n.id === root.id);
    return node && isElementBase(node) ? { kind: "element", id: node.element } : root;
}

export function existsSelection(design: Design, root: Selection): boolean {
    switch (root.kind) {
        case "geoNode": return design.geoNodes.some(n => n.id === root.id && !isElementBase(n));
        case "element": return design.elements.some(element => element.id === root.id);
        case "section": return design.sections.some(s => s.id === root.id);
        case "mark": return design.marks.some(m => m.id === root.id);
        case "input": return Object.hasOwn(design.inputs, root.id);
        case "field": return !!fieldSettings(design.fields, root.id);
        case "geometry": return Object.hasOwn(design.geometry, root.id);
    }
}

export function validSelection(design: Design, graph: ReturnType<typeof curveGraph>, path: SelectionPath | null): SelectionPath | null {
    const { root, holder, geometry, part } = selectionLayers(path);
    if (!path || !root) return null;
    const target = selectionRoot(design, root);
    if (!existsSelection(design, target)) return null;
    if (target !== root) return [target];
    const placement = root.kind !== "geometry" && (holder || geometry || part) ? selectionPlacement(design, graph, root, holder) : undefined;
    if (holder && !placement) return selectionPrefix(path, 1);
    if (!geometry) {
        if (!part) return path;
        return part.kind === "vertex" && placement?.point && "node" in placement.point && placement.point.node === part.nodeId &&
            "curve" in (geometryAt(design, placement.id) ?? {}) ? path : geometrySelectionPath(path);
    }
    const item = geometryAt(design, geometry.id);
    if (!item || root.kind !== "geometry" && placement?.id !== geometry.id)
        return selectionPrefix(path, holder ? 2 : 1);
    if (part && (!("curve" in item) || !partControl(item.curve, part, -1))) return geometrySelectionPath(path);
    return path;
}

export function validSelectionGroup(design: Design, graph: ReturnType<typeof curveGraph>, paths: readonly SelectionPath[]): readonly SelectionPath[] {
    const kept: SelectionPath[] = [];
    let type: SelectionType | undefined;
    for (const original of paths.toReversed()) {
        const root = selectionRoot(design, original[0]), path: SelectionPath = root === original[0] ? original : [root];
        if (validSelection(design, graph, path) !== path) continue;
        const candidate = selectionType(design, path);
        type ??= candidate;
        if (candidate && candidate === type && !kept.some(other => sameSelection(path, other))) kept.push(path);
    }
    kept.reverse();
    return kept.length === paths.length && kept.every((path, index) => path === paths[index]) ? paths : kept;
}

export function selectionParents(paths: readonly SelectionPath[]): SelectionPath[] {
    return paths.flatMap(path => path.length > 1 ? [selectionPrefix(path, path.length - 1)] : []);
}

export function partControl(curve: Curve, part: CurvePartLayer, path: number, role: GeoControl["role"] = part.kind): GeoControl | undefined {
    const index = curve.nodes.findIndex(node => node.id === part.nodeId);
    if (index < 0) return;
    const { p, bulge } = curve.nodes[index], next = neighbor(curve, index, 1);
    if (part.kind === "segment" && next === undefined) return;
    let point = p;
    if (role === "in" || role === "out") point = pathHandle(curve, index, role);
    if (role === "arc" && next !== undefined && bulge !== undefined) point = arcHandle(p, curve.nodes[next].p, bulge);
    return { role, path, index, point };
}

export function withCurvePart(path: SelectionPath, curve: Curve, control: GeoControl): SelectionPath {
    const { role, index } = controlOwner(control)!;
    if (role !== "vertex" && role !== "segment") return path;
    const node = curve.nodes[index];
    return node ? [...geometrySelectionPath(path), { kind: role, nodeId: node.id }] : path;
}

export function placementRedrawLabel(slot: CurveSlot): "common.outline" | "drawing.shore" | "drawing.slopeLine" | "drawing.ridgeLine" | "drawing.valleyLine" | "objects.centerline" | "common.curve" {
    switch (slot.holder?.kind) {
        case "outline": return "common.outline";
        case "shore": return "drawing.shore";
        case "ridge": return "drawing.ridgeLine";
        case "valley": return "drawing.valleyLine";
        case "line": return "drawing.slopeLine";
        case "centerline": return "objects.centerline";
        default: return "common.curve";
    }
}