import { newDesign } from "../../core/design/newDesign.ts";
import { type Point } from "../../core/design/v5.ts";
import { type GeometryName } from "../../core/edit/geoNodes.ts";
import * as i18n from "../i18n.svelte.ts";

export const newGeometryName: GeometryName = (kind, index) => i18n.t(kind === "point" ? "defaultNames.point" : "defaultNames.curve", { index });
export const newTerrainName = (index: number): string => i18n.t("defaultNames.terrain", { index });
export const newInputName = (index: number): string => i18n.t("defaultNames.numeric", { index });
export const newFieldName = (index: number): string => i18n.t("defaultNames.field", { index });
export const copyName = (name: string): string => i18n.t("common.copyName", { name });

export function createDesign(screen?: Point, point?: Point): import("../types.ts").Design {
    return newDesign({
        curve: newGeometryName("curve", 1), point: newGeometryName("point", 1),
        ground: i18n.t("defaultNames.ground"), scale: i18n.t("marks.scale"), base: i18n.t("defaultNames.baseLevel")
    }, screen, point);
}