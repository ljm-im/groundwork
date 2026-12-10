import { writeAt } from "../design/address.ts";
import { references } from "../design/expression.ts";
import { expressionLookup, parameters } from "../design/parameters.ts";
import { isBuiltin } from "../design/defaults.ts";
import { curveGraph, curveKey, geometryAt } from "../design/curveReferences.ts";
import { functionTable } from "../design/functionTable.ts";
import { type Location } from "../design/problems.ts";
import { isElementBase, type Curve, type Design, type TerrainNode } from "../design/v5.ts";
import { MessageError, message, type Message } from "../message.ts";
import { curveNodesUsers, editCurveSource } from "./curveEdits.ts";
import { geometryItemRemovalUses } from "./geoControls.ts";
import { rangeUsers, removalUses, removesLastInitializer, removeElements as removeOwnedElements, type RemovalUse } from "./geoNodes.ts";
import { editSelectedMembers, isFunctionMember, selectedMemberIndices } from "./memberEdits.ts";
import { cleanHandles, removePathSegment, segmentRemovalIndex } from "./paths.ts";
import { selectionLayers, selectionPlacement, selectionPrefix, type HolderLayer, type SelectionPath } from "./selection.ts";

type Graph = ReturnType<typeof curveGraph>;
type Restriction = { path: SelectionPath; detail: Message };
type SelectionRemoval = {
    uses: readonly RemovalUse[];
    restrictions: readonly Restriction[];
    outlines?: readonly SelectionPath[];
    ranges?: readonly TerrainNode[];
    perform?: (draft: Design) => void;
};

function useLocation(use: RemovalUse): Location {
    if ("slot" in use) return use.slot.location;
    return { kind: "geo", id: use.node.id, path: [use.kind === "strip" ? use.property : "field"] };
}

function removalPlan(uses: RemovalUse[], restrictions: Restriction[], perform: (draft: Design) => void,
    confirm?: Pick<SelectionRemoval, "outlines" | "ranges">): SelectionRemoval {
    const unique = new Map<string, RemovalUse>();
    for (const use of uses) {
        const at = useLocation(use);
        const key = JSON.stringify([at.kind, at.kind === "project" ? "" : at.id, at.path]);
        unique.set(key, use);
    }
    return { uses: [...unique.values()], restrictions, ...confirm, perform: restrictions.length || uses.length ? undefined : perform };
}

function removeElements(d: Design, paths: readonly SelectionPath[], leaf: SelectionPath[0]): SelectionRemoval {
    const kind = leaf.kind === "geoNode" ? "geo" : leaf.kind;
    const idOf = (path: SelectionPath): string => (kind === "geometry" ? selectionLayers(path).geometry! : path[0]).id;
    const ids = new Set(paths.map(idOf)), uses: RemovalUse[] = [], restrictions: Restriction[] = [];
    if (kind === "geo" && removesLastInitializer(d, ids)) {
        const initializer = d.geoNodes.find(n => ids.has(n.id) && !isElementBase(n) && functionTable[n.function.type].initial)!;
        restrictions.push({ path: [{ kind: "geoNode", id: initializer.id }], detail: message("dialogs.requiredInitializer") });
    }
    for (const id of ids) {
        if (kind === "geometry" && !geometryAt(d, id)?.independent)
            restrictions.push({ path: [{ kind, id }], detail: message("dialogs.onlyIndependent") });
        if ((kind === "input" || kind === "field") && isBuiltin(kind, id))
            restrictions.push({ path: [{ kind, id }], detail: message(kind === "field" ? "errors.builtinField" : "errors.builtinInput",
                { name: d[kind === "field" ? "fields" : "inputs"][id]?.label ?? id }) });
        if (kind !== "section") for (const use of removalUses(d, kind, id)) {
            const at = useLocation(use);
            if (at.kind !== kind || !ids.has(at.id)) uses.push(use);
        }
    }
    return removalPlan(uses, restrictions, draft => {
        if (kind === "geo") draft.geoNodes = draft.geoNodes.filter(n => isElementBase(n) || !ids.has(n.id));
        else if (kind === "element") removeOwnedElements(draft, ids);
        else if (kind === "mark") draft.marks = draft.marks.filter(mark => !ids.has(mark.id));
        else if (kind === "section") draft.sections = draft.sections.filter(section => !ids.has(section.id));
        else {
            const table = kind === "field" ? draft.fields : kind === "input" ? draft.inputs : draft.geometry;
            for (const id of ids) delete table[id];
        }
    });
}

function requiredHolder({ group, index }: HolderLayer): Message {
    if (group === "centerline") return message("objects.centerline");
    if (group === "endpoints") return message(index === 0 ? "common.start" : "common.end");
    return message(group === "harbor" ? "drawing.harborCenter" : group === "shore" ? "drawing.shore" : "drawing.center");
}

function removeHolders(d: Design, paths: readonly SelectionPath[], group: HolderLayer["group"]): SelectionRemoval {
    const restrictions: Restriction[] = [], uses: RemovalUse[] = [];
    if (group !== "outlines" && !isFunctionMember(group)) return {
        uses, restrictions: paths.map(path => ({ path, detail: message("dialogs.requiredObject", { name: requiredHolder(selectionLayers(path).holder!) }) }))
    };
    const selected = selectedMemberIndices(paths), address = group === "outlines" ? ["construction", "outlines"] : [group];
    for (const [id, indices] of selected) {
        const building = d.elements.find(element => element.id === id)?.object;
        const node = d.geoNodes.find(n => n.id === id);
        const outlines = building?.type === "building" ? building.outlines :
            node && !isElementBase(node) && node.construction.type === "outline" ? node.construction.outlines : undefined;
        if (group === "outlines" && outlines && outlines.length <= indices.size)
            restrictions.push({ path: [{ kind: building ? "element" : "geoNode", id }], detail: message("selection.keepOutline") });
        if (building) continue;
        for (const index of indices) for (const use of geometryItemRemovalUses(d, id, address, index)) {
            const at = useLocation(use), [kind, name, member] = at.path;
            if (at.kind === "geo" && kind === (group === "outlines" ? "construction" : "function") &&
                name === group && typeof member === "number" && selected.get(at.id)?.has(member)) continue;
            uses.push(use);
        }
    }
    return removalPlan(uses, restrictions, draft => {
        editSelectedMembers(draft, curveGraph(draft), group, selected);
    }, { outlines: group === "outlines" ? paths : undefined });
}

function freezeRemovedValues(draft: Design, isRemoved: (at: Location) => boolean): void {
    const graph = curveGraph(draft), slots = parameters(draft, undefined, graph, true);
    const removed = [...slots.values()].filter(slot => isRemoved(slot.location));
    const keys = new Set(removed.map(slot => slot.key)), canonical = (key: string): string => graph.parameterKey(key, true);
    const valueAt = expressionLookup(draft, key => slots.get(key), undefined, canonical);
    const values = removed.flatMap(slot => {
        if (slot.output || !references(slot.value).some(key => keys.has(canonical(key)))) return [];
        try {
            const value = valueAt(slot.key);
            return typeof value === "number" ? [{ path: slot.path, value }] : [];
        }
        catch (error) {
            if (!(error instanceof MessageError)) throw error;
            return [];
        }
    });
    for (const { path, value } of values) writeAt(draft, path, value);
}

type CurveDeletion = { curve: Curve; location: SelectionPath; starts: Set<string>; nodes: Set<string> };

function removeParts(d: Design, graph: Graph, paths: readonly SelectionPath[], segments: boolean): SelectionRemoval {
    const edits = new Map<string, CurveDeletion>(), restrictions: Restriction[] = [], uses: RemovalUse[] = [];
    for (const path of paths) {
        const { root, holder, geometry, part } = selectionLayers(path);
        const id = geometry?.id ?? selectionPlacement(d, graph, root!, holder)?.id;
        const item = id && geometryAt(d, id);
        if (!id || !item || !("curve" in item) || !part) continue;
        const curve = item.curve, edit = edits.get(id) ?? {
            curve, location: selectionPrefix(path, holder ? 2 : 1), starts: new Set<string>(), nodes: new Set<string>()
        };
        if (edit.starts.has(part.nodeId)) continue;
        edit.starts.add(part.nodeId);
        edits.set(id, edit);
        const index = curve.nodes.findIndex(node => node.id === part.nodeId);
        const removed = segments ? segmentRemovalIndex(curve, index, false) : index;
        if (removed === undefined) restrictions.push({ path, detail: message("selection.openSegment") });
        else if (curve.nodes[removed]) edit.nodes.add(curve.nodes[removed].id);
    }

    const affected = new Map<string, TerrainNode>();
    const removedValues = new Map<string, { prefix: Location["path"]; nodes: ReadonlySet<string> }[]>();
    for (const [id, { curve, location, nodes }] of edits) {
        const remaining = curve.nodes.length - nodes.size;
        if (remaining < (curve.closed ? 3 : 2))
            restrictions.push({ path: location, detail: message(curve.closed ? "errors.closedNodes" : "errors.openNodes") });
        for (const holder of graph.curvePlacements(id)) {
            const locations = removedValues.get(holder.location.id) ?? [];
            locations.push({ prefix: holder.location.path, nodes });
            removedValues.set(holder.location.id, locations);
            if (holder.kind === "outline") for (const strip of rangeUsers(d, holder.location.id, holder.index, [...nodes]))
                affected.set(strip.id, strip);
        }
    }
    const isRemoved = (at: Location): boolean => at.kind === "geo" && (removedValues.get(at.id)?.some(({ prefix, nodes }) =>
        at.path.length === prefix.length + 2 && prefix.every((part, i) => at.path[i] === part) && nodes.has(String(at.path.at(-1)))) ?? false);
    for (const [id, { nodes }] of edits) {
        const { parameters, points } = curveNodesUsers(d, id, [...nodes], graph);
        for (const slot of parameters) if (!isRemoved(slot.location)) uses.push({ kind: "parameter", slot });
        for (const slot of points) if (!isRemoved(slot.location)) uses.push({ kind: "geometry", slot });
    }
    return removalPlan(uses, restrictions, draft => {
        if (removedValues.size) freezeRemovedValues(draft, isRemoved);
        for (const [id, { curve, starts, nodes }] of edits) {
            if (!segments) {
                editCurveSource(draft, curveKey(id), path => {
                    path.nodes = path.nodes.filter(node => !nodes.has(node.id));
                    cleanHandles(path);
                }, { ignoreUses: isRemoved });
                continue;
            }
            // A surviving node breaks the cycle so each segment is merged before its start can disappear.
            const anchor = curve.closed ? curve.nodes.findIndex(node => !nodes.has(node.id)) : 0;
            for (const { id: start } of [...curve.nodes.slice(anchor), ...curve.nodes.slice(0, anchor)].reverse()) {
                if (!starts.has(start)) continue;
                const item = geometryAt(draft, id);
                if (!item || !("curve" in item)) continue;
                const index = item.curve.nodes.findIndex(node => node.id === start);
                editCurveSource(draft, curveKey(id), path => removePathSegment(path, index), { mergeAt: index, ignoreUses: isRemoved });
            }
        }
    }, { ranges: [...affected.values()] });
}

export function planSelectionRemoval(d: Design, graph: Graph, paths: readonly SelectionPath[]): SelectionRemoval {
    const { leaf } = selectionLayers(paths[0]);
    if (!leaf) return { uses: [], restrictions: [] };
    if (leaf.kind === "holder") return removeHolders(d, paths, leaf.group);
    if (leaf.kind === "vertex" || leaf.kind === "segment") return removeParts(d, graph, paths, leaf.kind === "segment");
    return removeElements(d, paths, leaf as SelectionPath[0]);
}