import { readAt, writeAt } from "../design/address.ts";
import { type curveGraph, type FunctionMember } from "../design/curveReferences.ts";
import { parameters } from "../design/parameters.ts";
import { type Location } from "../design/problems.ts";
import { type CurveHolder, type Design, type PointHolder } from "../design/v5.ts";
import { copyHeldGeometry, mapEditReferences, type GeometryName } from "./geoNodes.ts";
import { selectionLayers, type HolderGroup, type SelectionPath } from "./selection.ts";

export function isFunctionMember(group: HolderGroup): group is FunctionMember {
    return group === "ridges" || group === "valleys" || group === "lines" || group === "peaks";
}

type MemberGroup = FunctionMember | "outlines";
type MemberIndices = ReadonlyMap<string, ReadonlySet<number>>;
type MemberEdit = { index?: number; copy?: { index: number; value: object } };
type MemberEdits = Map<string, Map<number, MemberEdit>>;

export function selectedMemberIndices(paths: readonly SelectionPath[]): MemberIndices {
    const owners = new Map<string, Set<number>>();
    for (const path of paths) {
        const { root, holder } = selectionLayers(path);
        if (!root || !holder) continue;
        const indices = owners.get(root.id) ?? new Set<number>();
        indices.add(holder.index);
        owners.set(root.id, indices);
    }
    return owners;
}

export function editSelectedMembers(d: Design, graph: ReturnType<typeof curveGraph>, group: MemberGroup,
    selected: MemberIndices, name?: GeometryName): MemberEdits {
    const address = [group === "outlines" ? "construction" : "function", group], edits: MemberEdits = new Map();
    function atMember(location: Location): MemberEdit | undefined {
        const [kind, field, index] = location.path;
        if (location.kind === "geo" && kind === address[0] && field === group && typeof index === "number")
            return edits.get(location.id)?.get(index);
    }
    for (const node of d.geoNodes) {
        const selection = selected.get(node.id);
        if (!selection) continue;
        const items = readAt(node, address) as object[], changes = new Map<number, MemberEdit>();
        let index = 0;
        for (const [i, value] of items.entries()) {
            const chosen = selection.has(i);
            const entry: MemberEdit = !name && chosen ? {} : { index: index++ };
            if (name && chosen) entry.copy = { index: index++, value: structuredClone(value) };
            changes.set(i, entry);
        }
        edits.set(node.id, changes);
    }
    const holders: (PointHolder | CurveHolder)[] = [];
    if (name) {
        for (const changes of edits.values()) for (const { copy } of changes.values()) {
            if (!copy) continue;
            if (group === "peaks") holders.push((copy.value as { at: PointHolder }).at);
            else if (!("ref" in copy.value)) holders.push(copy.value as CurveHolder);
        }
        copyHeldGeometry(d, holders, location => !!atMember(location)?.copy, name, graph);
    }

    const slots = parameters(d, undefined, graph, true);
    function remap(key: string, location: Location | undefined, inCopy: boolean): string {
        if (location?.kind !== "geo") return key;
        const change = atMember(location);
        const index = inCopy ? change?.copy?.index ?? change?.index : change?.index;
        if (index === undefined || index === location.path[2]) return key;
        const prefix = "geo:" + location.id + "." + (group === "outlines" ? "construction.outlines" : group) + ".";
        const from = prefix + location.path[2];
        return key === from || key.startsWith(from + ".") ? prefix + index + key.slice(from.length) : key;
    }
    for (const slot of slots.values()) {
        const value = readAt(d, slot.path), entry = atMember(slot.location);
        if (typeof value !== "string" || entry && entry.index === undefined) continue;
        const formula = (inCopy: boolean): string => mapEditReferences(value, key => {
            const target = slots.get(graph.parameterKey(key, true));
            const alias = target && graph.parameterHolder(key)?.location;
            return remap(key, alias ?? target?.location, inCopy);
        });
        if (entry?.copy) writeAt(entry.copy.value, slot.location.path.slice(3), formula(true));
        const next = formula(false);
        if (next !== value) writeAt(d, slot.path, next);
    }
    for (const { slot, target } of graph.references()) {
        const entry = atMember(slot.location);
        if (entry && entry.index === undefined) continue;
        if (entry?.copy) writeAt(entry.copy.value, ["ref"], "{" + remap(target.key, target.location, true) + "}");
        writeAt(d, [...slot.path, "ref"], "{" + remap(target.key, target.location, false) + "}");
    }

    if (group === "outlines" && !name) for (const { id, object } of d.elements) {
        const indices = selected.get(id);
        if (object.type === "building" && indices && indices.size < object.outlines.length)
            object.outlines = object.outlines.filter((_, i) => !indices.has(i));
    }
    for (const node of d.geoNodes) {
        const changes = edits.get(node.id);
        if (!changes) continue;
        const items = readAt(node, address) as object[];
        writeAt(node, address, items.flatMap((value, i) => {
            const { index, copy } = changes.get(i)!;
            return copy ? [value, copy.value] : index === undefined ? [] : [value];
        }));
    }
    if (group === "outlines") for (const n of d.geoNodes) {
        if ("element" in n) continue;
        const strip = n.construction;
        if (strip.type !== "strip" || strip.outline === undefined) continue;
        const shifted = edits.get(strip.along)?.get(strip.outline)?.index;
        if (shifted !== undefined) strip.outline = shifted;
    }
    return edits;
}