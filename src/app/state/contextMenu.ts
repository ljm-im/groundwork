import * as i18n from "../i18n.svelte.ts";
import { geometryAt, memberLabel, type FunctionMember } from "../../core/design/curveReferences.ts";
import { isBuiltin } from "../../core/design/defaults.ts";
import { neighbor, segmentType } from "../../core/design/path.ts";
import { type Curve, type ResolvedDesign, type PlacedGeoNode } from "../../core/design/v5.ts";
import { type Issue } from "../../core/design/results.ts";
import { controlOwner, curveMember, geometryPath, type GeoControl } from "../../core/edit/geoControls.ts";
import { canRemoveNode, canSetManual, isEndpoint, segmentRemovalIndex } from "../../core/edit/paths.ts";
import { type SelectionType } from "../../core/edit/selection.ts";
import { selectionText } from "./selectionText.ts";
import { type Selection } from "../../core/edit/types.ts";
import { type MenuItem } from "../types.ts";
import { geoAt } from "./geoTools.ts";
import { nodeModes, segmentTypes } from "./inspector.ts";
type Editor = import("./session.svelte.ts").Editor;

type Action = MenuItem & { run: (editor: Editor) => void };
type Group = {
    title: string;
    items: Action[];
};
type HandleSide = "in" | "out";

function wholeCurveGroup(control: GeoControl, curve: Curve): Group {
    return { title: curve.closed ? i18n.t("common.closedCurve") : i18n.t("common.curve"), items: [
        { id: "curve-auto", name: i18n.t("contextMenu.smoothCurve"), icon: "nodeAuto", run: editor => editor.wholeCurve(control, "auto") },
        { id: "curve-line", name: i18n.t("contextMenu.straightenCurve"), icon: "segmentLine", run: editor => editor.wholeCurve(control, "line") }
    ] };
}

function geometryGroups(selection: Selection, control: GeoControl, curve: Curve, handle?: HandleSide): Group[] {
    const groups: Group[] = [], { index } = control;
    if (control.role === "vertex") {
        const node = curve.nodes[index];
        groups.push({ title: i18n.t("geometry.nodeType"), items: nodeModes.map(([id, name, icon]) => ({
            id, name, icon, selected: node.mode === id, disabled: id === "manual" && !canSetManual(curve, index),
            run: editor => editor.pathNodeMode(control, id)
        })) });
        const items: Action[] = [];
        if (isEndpoint(curve, index)) items.push({ id: "continue-curve", name: i18n.t("contextMenu.continueCurve"), icon: "pen", run: editor => editor.continueCurve(control) });
        if (handle) items.push({ id: "retract-handle", name: i18n.t("contextMenu.retractHandle"), icon: "nodeCorner", run: editor => editor.retractHandle(control, handle) });
        if (canRemoveNode(curve)) items.push({ id: "delete-node", name: i18n.t("contextMenu.deleteNode"), icon: "delete", danger: true,
            run: editor => editor.removeCurvePart(selection, control) });
        if (items.length) groups.push({ title: i18n.t("common.node"), items });
    }
    else if (control.role === "segment") {
        const type = segmentType(curve, index);
        const types: Action[] = segmentTypes.map(([id, name, icon]) => ({
            id, name, icon, selected: type === id, run: editor => editor.segment(control, id)
        }));
        const items: Action[] = [{ id: "insert-node", name: i18n.t("contextMenu.insertNode"), icon: "nodeCorner", run: editor => editor.insertNode(selection.id, control) }];
        if (type === "arc") items.push({ id: "tangent", name: i18n.t("geometry.tangent"), icon: "tangent",
            disabled: neighbor(curve, index, -1) === undefined, run: editor => editor.segment(control, "tangent") });
        if (segmentRemovalIndex(curve, index) !== undefined) items.push(
            { id: "delete-segment", name: i18n.t("contextMenu.deleteSegment"), icon: "delete", danger: true, run: editor => editor.removeCurvePart(selection, control) });
        groups.push({ title: i18n.t("geometry.segmentType"), items: types }, { title: i18n.t("common.segment"), items });
    }
    groups.push(wholeCurveGroup(control, curve));
    return groups;
}

function memberGroup(id: string, group: FunctionMember, index: number): Group {
    const name = i18n.render(memberLabel(group));
    return { title: name + " " + (index + 1), items: [
        { id: "copy-member", name: i18n.t("common.copy", { name }), icon: "copy", run: editor => editor.changeMember(id, group, index, true) },
        { id: "delete-member", name: i18n.t("common.delete", { name }), icon: "delete", danger: true, run: editor => editor.changeMember(id, group, index, false) }
    ] };
}

function geoGroups(node: PlacedGeoNode, control?: GeoControl, handle?: HandleSide): [Group[], Group[]] {
    const id = node.id, c = node.construction, f = node.function;
    const part = control?.role === "vertex" || control?.role === "segment";
    const geometry = control && (part || control.role === "outline" || control.role === "curve") ? geometryPath(node, control.path) : undefined;
    const left = control && geometry && (part || geometry.closed) ? geometryGroups({ kind: "geoNode", id }, control, geometry, handle) : [];
    const right: Group[] = [];
    const outline = control && control.path >= 0 && (geometry || control.role === "outline") ? control.path : undefined;
    if (outline !== undefined && c.type === "outline" && c.outlines.length > 1) {
        right.push({ title: i18n.t("common.indexedName", { name: i18n.t("common.outline"), index: outline + 1 }), items: [
            { id: "delete-outline", name: i18n.t("inspector.deleteOutline"), icon: "delete", danger: true, run: editor => editor.removeOutline(id, outline) }
        ] });
    }
    if (!control || control.role === "body" || outline !== undefined) {
        const item: Action = c.type === "outline"
            ? { id: "add-outline", name: i18n.t("inspector.addOutline"), icon: "plus", run: editor => editor.setTool("addOutline", id) }
            : { id: "reselect-strip", name: i18n.t("drawing.pickStripEdge"), icon: "strip", run: editor => editor.setTool("strip", id) };
        right.push({ title: i18n.t("common.region"), items: [item] });
    }
    if (control) {
        const member = curveMember(f, control.path);
        if (member) right.push(memberGroup(id, member.group, member.index));
        if (f.type === "mountain" && control.role === "parameter" && f.peaks[control.path - f.ridges.length])
            right.push(memberGroup(id, "peaks", control.path - f.ridges.length));
    }
    return [left, right];
}

export function selectionMenuColumns(type: SelectionType, count: number, copy: boolean, remove: boolean, disabled: boolean): Group[][] {
    const words = selectionText(type, count), items: Action[] = [];
    if (copy) items.push({ id: "copy", name: words.copy, icon: "copy", run: editor => editor.copySelected() });
    if (type === "geoNode") items.push({ id: "exclude", name: disabled ? words.enable : words.disable, icon: "exclude",
        selected: disabled, run: editor => editor.toggleSelectedGeo() });
    if (remove) items.push({ id: "delete", name: words.remove, icon: "delete", danger: true, run: editor => editor.removeSelected() });
    return [[{ title: words.title, items }]];
}

export function issueMenuColumns(issue: Issue): Group[][] {
    return [[{ title: issue.severity === "error" ? i18n.t("issues.error") : i18n.t("issues.warning"), items: [
        { id: "show-in-view", name: i18n.t("contextMenu.showInView"), icon: "fit", run: editor => editor.issueAt(issue) }
    ] }]];
}

export function contextMenuColumns(design: ResolvedDesign, h: Selection, map: boolean, hit?: GeoControl,
    linkedNode?: { id: string; control: GeoControl }): Group[][] {
    const { kind, id } = h, control = controlOwner(hit);
    const handle = hit?.role === "in" || hit?.role === "out" ? hit.role : undefined;
    if ((kind === "input" || kind === "field") && isBuiltin(kind, id)) return [];
    const node = kind === "geoNode" ? geoAt(design, id) : undefined;
    const [left, right] = node && map ? geoGroups(node, control, handle) : [[], []];
    const geometry = kind === "geometry" ? geometryAt(design, id) : undefined;
    const element = kind === "element" ? design.elements.find(item => item.id === id) : undefined;
    if (geometry && "curve" in geometry && map && control &&
        (control.role === "vertex" || control.role === "segment" || control.role === "curve" && geometry.curve.closed))
        left.push(...geometryGroups(h, control, geometry.curve, handle));
    if (element && map && control && control.role !== "body") {
        const curve = geometryPath(element, control.path);
        if (curve) left.push(...geometryGroups(h, control, curve, handle));
    }
    if (element?.object.type === "building" && map) {
        const index = control?.path ?? -1, items: Action[] = [];
        if (index >= 0 && control?.role !== "body" && element.object.outlines.length > 1)
            items.push({ id: "delete-outline", name: i18n.t("inspector.deleteOutline"), icon: "delete", danger: true,
                run: editor => editor.removeOutline(id, index) });
        if (!control || control.role === "body" || index >= 0)
            items.push({ id: "add-outline", name: i18n.t("inspector.addOutline"), icon: "plus", run: editor => editor.setTool("addOutline", id) });
        if (items.length) right.push({ title: i18n.t("common.outline"), items });
    }
    if (map && linkedNode) {
        const source = geometryAt(design, linkedNode.id);
        if (source && "curve" in source)
            left.push(...geometryGroups({ kind: "geometry", id: linkedNode.id }, linkedNode.control, source.curve));
    }
    const items: Action[] = [];
    let title: string;
    if (!map && (kind === "geoNode" || kind === "mark" || kind === "section" || kind === "element"))
        items.push({ id: "show-in-view", name: i18n.t("contextMenu.showInView"), icon: "fit", run: editor => editor.showInView(h) });
    if (node) {
        title = i18n.t("common.terrainElement");
        items.push({ id: "copy", name: i18n.t("contextMenu.copyTerrain"), icon: "copy", run: editor => editor.duplicate(id) },
            { id: "exclude", name: node.disabled ? i18n.t("contextMenu.enableTerrain") : i18n.t("contextMenu.disableTerrain"), icon: "exclude",
                selected: !!node.disabled, run: editor => editor.toggle(id) });
    }
    else if (element) {
        title = i18n.t(element.object.type === "building" ? "objects.building" : "objects.road");
        items.push({ id: "copy", name: i18n.t("common.copy", { name: title }), icon: "copy", run: editor => editor.copyObject(id) });
    }
    else if (kind === "mark") {
        title = design.marks.find(mark => mark.id === id)?.kind === "scale" ? i18n.t("marks.scale") : i18n.t("marks.text");
        items.push({ id: "copy", name: i18n.t("common.copy", { name: title }), icon: "copy", run: editor => editor.copyMark(id) });
    }
    else if (geometry) {
        title = "curve" in geometry ? i18n.t("common.curve") : i18n.t("common.point");
        items.push({ id: "copy", name: i18n.t("common.copy", { name: title }), icon: "copy", run: editor => editor.duplicateGeometry(id) });
    }
    else if (kind === "section") {
        title = i18n.t("common.section");
        items.push({ id: "copy", name: i18n.t("contextMenu.copySection"), icon: "copy", run: editor => editor.copySection(id) });
    }
    else title = kind === "input" ? i18n.t("variables.numeric") : i18n.t("common.field");
    items.push({ id: "delete", name: i18n.t("common.delete", { name: title }), icon: "delete", danger: true, run: editor => editor.removeElement(h) });
    right.push({ title, items });
    return left.length ? [left, right] : [right];
}