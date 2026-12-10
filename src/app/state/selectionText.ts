import * as i18n from "../i18n.svelte.ts";
import { type IconName } from "../icons.ts";
import { curveParameterName, geometryAt, type curveGraph } from "../../core/design/curveReferences.ts";
import { fieldIds, inputIds } from "../../core/design/defaults.ts";
import { quotedLocation } from "../../core/design/problems.ts";
import { isElementBase, type Design } from "../../core/design/v5.ts";
import { selectionLayers, selectionPlacement, selectionRoot, type SelectionPath, type SelectionType } from "../../core/edit/selection.ts";
import { indexedName, message, qualifiedName, type MessagePart } from "../../core/message.ts";
import { type TranslationKey } from "../../i18n/i18n.ts";
import { declarationName } from "./declarations.ts";
import { geometryIcon, terrainStack } from "./inspector.ts";

const types = {
    geoNode: ["common.terrainElement", "terrain"],
    road: ["objects.road", "road"],
    building: ["objects.building", "building"],
    centerline: ["objects.centerline", "curve"],
    input: ["variables.numeric", "inputs"],
    field: ["common.field", "field"],
    point: ["common.point", "point"],
    curve: ["common.curve", "curve"],
    text: ["marks.text", "textMark"],
    scale: ["marks.scale", "scaleMark"],
    section: ["common.section", "sectionMark"],
    outlines: ["common.outline", "closedPath"],
    ridges: ["drawing.ridge", "curve"],
    valleys: ["drawing.valley", "curve"],
    lines: ["drawing.slopeLine", "curve"],
    peaks: ["drawing.peak", "point"],
    shore: ["drawing.shore", "closedPath"],
    harbor: ["drawing.harborCenter", "point"],
    center: ["selection.slopeCenter", "point"],
    endpoints: ["selection.sectionEndpoint", "point"],
    vertex: ["common.node", "nodeCorner"],
    segment: ["common.segment", "segmentLine"]
} as const satisfies Record<SelectionType, readonly [TranslationKey, IconName]>;

export function selectionText(type: SelectionType, count: number): {
    icon: IconName; title: string; copy: string; remove: string; confirm: string; blocked: string; enable: string; disable: string;
} {
    const [label, icon] = types[type], values = { count, type: i18n.t(label) };
    return {
        icon, title: i18n.t("selection.count", values), copy: i18n.t("selection.copy", values), remove: i18n.t("selection.delete", values),
        confirm: i18n.t("selection.confirmDelete", values), blocked: i18n.t("selection.cannotDelete", values),
        enable: i18n.t("selection.enable", values), disable: i18n.t("selection.disable", values)
    };
}

function rootName(d: Design, root: SelectionPath[0]): string {
    const { kind, id } = selectionRoot(d, root);
    if (kind === "geoNode") {
        const node = d.geoNodes.find(n => n.id === id);
        return node && !isElementBase(node) ? node.label : id;
    }
    if (kind === "element") return d.elements.find(element => element.id === id)?.label ?? id;
    if (kind === "mark") return d.marks.find(mark => mark.id === id)?.label ?? id;
    if (kind === "section") return d.sections.find(section => section.id === id)?.label ?? id;
    if (kind === "geometry") return geometryAt(d, id)?.label ?? id;
    return declarationName(d, kind, id) ?? id;
}

type Graph = ReturnType<typeof curveGraph>;

function pathDescription(d: Design, graph: Graph, path: SelectionPath): { name: MessagePart; partIndex: number; geometryId?: string } {
    const { root, holder, leaf, geometry, part } = selectionLayers(path);
    const name = rootName(d, path[0]);
    if (path.length === 1) return { name, partIndex: -1, geometryId: geometry?.id };
    const placement = root?.kind !== "geometry" && root ? selectionPlacement(d, graph, root, holder) : undefined;
    const geometryId = geometry?.id ?? placement?.id, item = geometryId === undefined ? undefined : geometryAt(d, geometryId);
    const partIndex = part && item && "curve" in item ? item.curve.nodes.findIndex(node => node.id === part.nodeId) : -1;
    let property: MessagePart | undefined;
    if (holder) {
        const { group, index } = holder;
        if (group === "endpoints") property = message(index === 0 ? "common.start" : "common.end");
        else {
            const curve = group === "outlines" ? [root?.kind === "element" ? "object" : "construction", group, index] : ["function", group, index];
            property = curveParameterName(curve) ?? (group === "peaks" ? indexedName(message("drawing.peak"), index + 1) : message(types[group][0]));
        }
    }
    if (leaf?.kind === "geometry") {
        const type = message(item && "curve" in item ? "common.curve" : "common.point");
        property = property ? qualifiedName(property, type) : type;
    }
    if (part && partIndex >= 0) {
        const index = indexedName(message(part.kind === "vertex" ? "common.node" : "common.segment"), partIndex + 1);
        property = property ? qualifiedName(property, index) : index;
    }
    const owner = root?.kind === "geometry" ? name : quotedLocation(name);
    return { name: property ? qualifiedName(owner, property) : name, partIndex, geometryId };
}

export function selectionName(d: Design, graph: Graph, path: SelectionPath): string {
    return i18n.render(pathDescription(d, graph, path).name);
}

export function selectionRows(d: Design, graph: Graph, paths: readonly SelectionPath[], type: SelectionType): { path: SelectionPath; name: string; icon: IconName }[] {
    const orders = {
        geoNode: terrainStack(d).map(n => n.id), element: d.elements.map(element => element.id), input: inputIds(d.inputs), field: fieldIds(d.fields),
        geometry: Object.keys(d.geometry), mark: d.marks.map(mark => mark.id), section: d.sections.map(section => section.id)
    };
    const kinds = Object.keys(orders);
    const groups = ["outlines", "shore", "harbor", "center", "lines", "ridges", "valleys", "peaks", "endpoints", "centerline"];
    return paths.map(path => {
        const [root] = path, { holder } = selectionLayers(path), description = pathDescription(d, graph, path);
        const item = description.geometryId === undefined ? undefined : geometryAt(d, description.geometryId);
        const icon = type === "curve" && item ? geometryIcon(item) : types[type][1];
        const order = [kinds.indexOf(root.kind), orders[root.kind].indexOf(root.id),
            holder ? groups.indexOf(holder.group) : -1, holder?.index ?? -1, description.partIndex];
        return { path, name: i18n.render(description.name), icon, order };
    }).sort((a, b) => {
        for (const [i, index] of a.order.entries()) if (index !== b.order[i]) return index - b.order[i];
        return 0;
    });
}