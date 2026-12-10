import * as i18n from "../i18n.svelte.ts";
import { type FunctionMember } from "../../core/design/curveReferences.ts";
import { type Design, type GeometryObject, type GeoNode } from "../../core/design/v5.ts";
import { type HolderGroup } from "../../core/edit/selection.ts";
import { type Selection } from "../../core/edit/types.ts";

const label = ["label", i18n.t("inspector.nameDescription"), "tag"] as const;
const issues = ["issues", i18n.t("issues.title"), "issues"] as const;
const single = [["general", "", "project"]] as const;
const tabs = {
    geoNode: [label, ["region", i18n.t("common.region"), "region"], ["function", i18n.t("common.function"), "function"], issues],
    road: [label, ["road", i18n.t("objects.road"), "road"], issues],
    building: [label, ["building", i18n.t("objects.building"), "building"], issues],
    section: [label, ["section", i18n.t("common.section"), "section"]]
} as const;

export type PropertyTab = (typeof tabs)[keyof typeof tabs][number][0] | "general";
export type SubitemGroup = FunctionMember | "outlines" | "advanced";

export function holderPropertyTab(group: HolderGroup, owner?: Selection["kind"]): PropertyTab {
    if (group === "outlines") return owner === "element" ? "building" : "region";
    if (group === "centerline") return "road";
    if (group === "endpoints") return "section";
    return "function";
}

type PropertyTabs = (typeof tabs)[keyof typeof tabs] | typeof single | readonly [readonly ["general", string, "textMark" | "scaleMark"]];

export function propertyTabs(selection: Selection | null, type?: "scale" | "text" | "building" | "road"): PropertyTabs {
    switch (selection?.kind) {
        case "geoNode": return tabs.geoNode;
        case "element": return type === "building" ? tabs.building : tabs.road;
        case "section": return tabs.section;
        case "mark": return type === "text" || type === "scale" ?
            [["general", i18n.t(type === "scale" ? "marks.scale" : "marks.text"), type === "scale" ? "scaleMark" : "textMark"]] as const : single;
        default: return single;
    }
}

export function tabForSelection(selection: Selection | null, current: PropertyTab, type?: "building" | "road"): PropertyTab {
    const available = propertyTabs(selection, type);
    return available.some(([tab]) => tab === current) ? current : available[0][0];
}

export const geometryIcon = (item: GeometryObject): "curve" | "point" | "closedPath" => "point" in item ? "point" : item.curve.closed ? "closedPath" : "curve";

export function terrainStack(d: Design): GeoNode[] {
    return d.geoNodes.toReversed();
}

export const nodeModes = [["corner", i18n.t("geometry.corner"), "nodeCorner"], ["auto", i18n.t("geometry.auto"), "nodeAuto"], ["manual", i18n.t("geometry.manual"), "nodeManual"]] as const;
export const segmentTypes = [["line", i18n.t("geometry.straight"), "segmentLine"], ["curve", i18n.t("common.curve"), "segmentCurve"], ["arc", i18n.t("geometry.arc"), "segmentArc"]] as const;

export function matchesSearch(query: string, ...terms: (string | undefined)[]): boolean {
    const text = query.trim().toLowerCase();
    return !text || terms.some(term => term?.toLowerCase().includes(text));
}