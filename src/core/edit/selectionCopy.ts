import { readAt, writeAt } from "../design/address.ts";
import { geoHolderSlots, geoPointSlots, isHolderRef, refKey, type curveGraph } from "../design/curveReferences.ts";
import { parameters } from "../design/parameters.ts";
import { type Location } from "../design/problems.ts";
import { isElementBase, type CurveHolder, type Design, type PointHolder, type ElementBase, type TerrainNode } from "../design/v5.ts";
import { copyGeometry, copyHeldGeometry, mapEditReferences, nextId, nextSectionId, terrainIds, type GeometryName } from "./geoNodes.ts";
import { editSelectedMembers, isFunctionMember, selectedMemberIndices } from "./memberEdits.ts";
import { holderLayer, selectionLayers, type SelectionPath, type SelectionType } from "./selection.ts";

const copyable = new Set<SelectionType>(["geoNode", "road", "building", "ridges", "valleys", "lines", "peaks", "text", "scale", "section", "point", "curve"]);
export const canCopySelection = (type: SelectionType | undefined): boolean => type !== undefined && copyable.has(type);

type Named = { id: string; label: string };
type Graph = ReturnType<typeof curveGraph>;

function rootCopies<T extends Named>(items: readonly T[], selected: ReadonlySet<string>, id: (used: Iterable<string>) => string,
    name: (label: string) => string, reserved: readonly { id: string }[] = []): Map<string, T> {
    const used = new Set([...items, ...reserved].map(item => item.id)), copies = new Map<string, T>();
    for (const item of items) {
        if (!selected.has(item.id)) continue;
        const copy = structuredClone(item);
        copy.id = id(used);
        copy.label = name(item.label);
        used.add(copy.id);
        copies.set(item.id, copy);
    }
    return copies;
}

function insertCopies<T extends { id: string }>(items: readonly T[], copies: ReadonlyMap<string, T>): T[] {
    return items.flatMap(item => {
        const copy = copies.get(item.id);
        return copy ? [item, copy] : [item];
    });
}

function numericCopies(d: Design, graph: Graph, kind: "geo" | "mark" | "element", copies: ReadonlyMap<string, Named>): void {
    const slots = parameters(d, undefined, graph, true);
    for (const slot of slots.values()) {
        const copy = slot.owner === kind && copies.get(slot.id), path = slot.location.path;
        const formula = copy && readAt(copy, path);
        if (typeof formula !== "string" || !copy) continue;
        writeAt(copy, path, mapEditReferences(formula, key => {
            const target = slots.get(graph.parameterKey(key, true));
            const at = target && (graph.parameterHolder(key)?.location ?? target.location);
            const replacement = at?.kind === kind && copies.get(at.id);
            if (!at || at.kind !== kind || !replacement) return key;
            return kind + ":" + replacement.id + key.slice((kind + ":" + at.id).length);
        }));
    }
}

export function copySelectionGroup(d: Design, graph: Graph, paths: readonly SelectionPath[], name: (label: string) => string,
    geometryName: GeometryName): SelectionPath[] {
    const head = selectionLayers(paths[0]), leaf = head.leaf;
    if (!leaf) return [];
    if (leaf.kind === "holder" && isFunctionMember(leaf.group)) {
        const edits = editSelectedMembers(d, graph, leaf.group, selectedMemberIndices(paths), geometryName);
        return paths.map(path => {
            const { root, holder } = selectionLayers(path), index = edits.get(root!.id)!.get(holder!.index)!.copy!.index;
            return [root!, holderLayer(leaf.group, index)];
        });
    }
    if (leaf.kind === "geometry") {
        const ids = new Set(paths.map(path => selectionLayers(path).geometry!.id)), original = Object.entries(d.geometry);
        const copies = new Map<string, string>();
        for (const [id] of original) if (ids.has(id)) copies.set(id, copyGeometry(d, id, geometryName, true));
        d.geometry = Object.fromEntries(original.flatMap(entry => {
            const copy = copies.get(entry[0]);
            return copy === undefined ? [entry] : [entry, [copy, d.geometry[copy]]];
        }));
        return [...ids].map(id => [{ kind: "geometry", id: copies.get(id)! }]);
    }
    const ids = new Set(paths.map(([root]) => root.id));
    const result = (copies: ReadonlyMap<string, Named>): SelectionPath[] =>
        paths.flatMap(([root]) => {
            const copy = copies.get(root.id);
            return copy ? [[{ kind: root.kind, id: copy.id }]] : [];
        });
    const inside = (kind: Location["kind"], at: Location): boolean => at.kind !== "project" && at.kind === kind && ids.has(at.id);
    if (leaf.kind === "geoNode") {
        const nodes = d.geoNodes.filter((n): n is TerrainNode => !isElementBase(n));
        const copies = rootCopies(nodes, ids, used => nextId(used, "geo-"), name, [...d.elements, ...d.geoNodes.filter(isElementBase)]);
        const held: (PointHolder | CurveHolder)[] = [];
        for (const copy of copies.values()) {
            const c = copy.construction;
            if (c.type === "strip") {
                c.along = copies.get(c.along)?.id ?? c.along;
                const within = c.within === undefined ? undefined : copies.get(c.within);
                if (within) c.within = within.id;
            }
            for (const slot of geoHolderSlots(copy, 0)) {
                const holder = slot.value;
                if (!isHolderRef(holder)) held.push(holder);
                else {
                    const key = refKey(holder.ref), target = key === undefined ? undefined : graph.holders.get(key);
                    const replacement = target && copies.get(target.location.id);
                    if (key && target && replacement) holder.ref = "{geo:" + replacement.id + key.slice(("geo:" + target.location.id).length) + "}";
                }
            }
            held.push(...geoPointSlots(copy, 0).map(slot => slot.value));
        }
        copyHeldGeometry(d, held, at => inside("geo", at), geometryName, graph);
        numericCopies(d, graph, "geo", copies);
        d.geoNodes = insertCopies(d.geoNodes, copies);
        return result(copies);
    }
    if (leaf.kind === "element") {
        const type = d.elements.find(element => ids.has(element.id))?.object.type;
        const copies = rootCopies(d.elements, ids, used => nextId(used, type + "-"), name, d.geoNodes);
        for (const [id, { object }] of copies) {
            const holders = object.type === "road" ? [object.centerline] : object.outlines;
            copyHeldGeometry(d, holders, at => at.kind === "element" && at.id === id, geometryName, graph);
        }
        numericCopies(d, graph, "element", copies);
        d.elements = insertCopies(d.elements, copies);
        const used = new Set(terrainIds(d)), bases = new Map<string, ElementBase>();
        for (const n of d.geoNodes) {
            const copy = isElementBase(n) && copies.get(n.element);
            if (!copy) continue;
            const id = nextId(used, "base");
            used.add(id);
            bases.set(n.id, { ...n, id, element: copy.id });
        }
        d.geoNodes = insertCopies(d.geoNodes, bases);
        return result(copies);
    }
    if (leaf.kind === "mark") {
        const copies = rootCopies(d.marks, ids, used => nextId(used, "mark-"), name);
        copyHeldGeometry(d, [...copies.values()].map(mark => mark.point), at => inside("mark", at), geometryName, graph);
        numericCopies(d, graph, "mark", copies);
        d.marks = insertCopies(d.marks, copies);
        return result(copies);
    }
    if (leaf.kind === "section") {
        const copies = rootCopies(d.sections, ids, nextSectionId, name);
        copyHeldGeometry(d, [...copies.values()].flatMap(section => section.points), at => inside("section", at), geometryName, graph);
        d.sections = insertCopies(d.sections, copies);
        return result(copies);
    }
    return [];
}