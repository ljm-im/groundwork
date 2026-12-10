import * as i18n from "../i18n.svelte.ts";
import { declarationName } from "./declarations.ts";
import { geoParameterName, type Address } from "../../core/design/parameters.ts";
import { curveParameterName } from "../../core/design/curveReferences.ts";
import { DesignError, quotedLocation, type DesignProblem } from "../../core/design/problems.ts";
import { gridStep, markParameters, objectParameters } from "../../core/design/functionTable.ts";
import { isElementBase, type Design } from "../../core/design/v5.ts";
import { errorText } from "../types.ts";

function geoProperty(path: Address): string | undefined {
    const [group, item] = path;
    if (group === "field") return i18n.t("common.outputTo");
    if (group === "construction") {
        if (item === "along") return i18n.t("inspector.stripAlong");
        if (item === "within") return i18n.t("inspector.stripWithin");
        if (item === "range") return i18n.t("inspector.stripRange");
        if (item === "outline") return i18n.t("common.outline");
        if (item === "widths") return i18n.t("inspector.stripWidth");
        return i18n.t("common.region");
    }
    if (group === "function") return item === "kind" ? i18n.t("inspector.slopeForm") : i18n.t("common.function");
    if (group === "disabled") return i18n.t("inspector.enabledState");
}

type ProblemContext = "location" | "property" | "message";

export function designProblemText({ location, message: detail }: DesignProblem, d: Design, context: ProblemContext = "location"): string {
    const message = i18n.render(detail);
    if (!location || context === "message") return message;
    const { kind, path } = location;
    const key = path[0];
    if (kind === "project") return key === "grid" ? i18n.t(gridStep.label) + " " + message : message;
    const { id } = location;
    let label: string | undefined, property: string | undefined;
    if (kind === "geo") {
        const n = d.geoNodes.find(n => n.id === id);
        label = n && (isElementBase(n) ? d.elements.find(element => element.id === n.element)?.label : n.label);
        let curve = path;
        if (path.at(-2) === "h" || path.at(-2) === "slope" || path.at(-2) === "interpolate") curve = path.slice(0, -2);
        else if (path.at(-1) === "ref" || path.at(-1) === "offset" || path.at(-1) === "point") curve = path.slice(0, -1);
        const parameter = (n && geoParameterName(d, n, path)) ?? curveParameterName(curve);
        property = parameter ? i18n.render(parameter) : geoProperty(path);
    }
    else if (kind === "mark") {
        const mark = d.marks.find(m => m.id === id);
        label = mark?.label;
        if (mark?.kind === "scale" && key === markParameters.scale.key[0]) property = i18n.t(markParameters.scale.label);
        else if (key === "showValue") property = i18n.t("common.fieldValue");
        else if (key === "follow") property = i18n.t("marks.follow");
    }
    else if (kind === "element") {
        const element = d.elements.find(item => item.id === id);
        label = element?.label;
        if (key === "object" && element) {
            const parameter = Object.values(objectParameters[element.object.type]).find(spec => spec.key[0] === path[1]);
            const curve = curveParameterName(path) ?? curveParameterName(path.slice(0, -1));
            property = parameter ? i18n.t(parameter.label) : curve ? i18n.render(curve) :
                path[1] === "outlines" ? i18n.t("common.outline") : undefined;
        }
    }
    else if (kind === "geometry") label = d.geometry[id]?.label;
    else if (kind === "section") label = d.sections.find(s => s.id === id)?.label;
    else {
        label = declarationName(d, kind, id);
        if (key === "unit") property = i18n.t("common.unit");
        if (key === "precision") property = i18n.t("common.precision");
        if (key === "range") property = i18n.t("common.range");
    }
    if (!property && key === "label") property = i18n.t("common.name");
    if (!property && key === "showLabel") property = i18n.t("common.showName");
    if (!property && key === "labelOffset") property = i18n.t("common.namePosition");
    const prefix = context === "location" ? i18n.render(quotedLocation(label ?? id, property)) : property;
    return prefix ? prefix + " " + message : message;
}

export function designErrorText(error: unknown, d: Design, context?: ProblemContext): string {
    return error instanceof DesignError ? [...new Set(error.problems.map(problem => designProblemText(problem, d, context)))].join("\n") : errorText(error);
}