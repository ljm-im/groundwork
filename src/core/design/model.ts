import { message } from "../message.ts";
import { defaultFollow, isElementBase, type TerrainNode, type Design } from "./v5.ts";
import { defaultFieldPrecision, defaultInputRange, heightId, reserved, seedId } from "./defaults.ts";
import { distance } from "../math/geometry.ts";
import { point, record, validateCurves, validateGeo, validateGeometry, validateOutlines, validatePointHolder, validateProfileEndpoints } from "./validateGeo.ts";
import { check, type Location } from "./problems.ts";
import { fillFunctionParameters, gridStep, markParameters, numericValid, objectParameters } from "./functionTable.ts";
import { curveGraph, geometryUsers } from "./curveReferences.ts";
import { literalPattern, tokens } from "./expression.ts";
import { parameters, resolveDesign, writeAt } from "./parameters.ts";

export function parseDesign(text: unknown, allowBrokenReferences = false): Design {
    const d: Design = typeof text === "string" ? JSON.parse(text) : structuredClone(text);
    check(d && typeof d === "object", "errors.unsupportedVersion");
    check(d.version === 5, "errors.unsupportedVersion");
    validateGeometry(d);
    if (d.grid && d.grid.step === undefined) d.grid.step = gridStep.default as number;
    check(numericValid(gridStep, d.grid?.step), "errors.invalid", { kind: "project", path: gridStep.key });

    const terrainIds = new Set<string>();
    for (const [key, kind, label] of [
        ["geoNodes", "geo", "common.terrainElement"], ["elements", "element", "objects.title"],
        ["sections", "section", "common.section"], ["marks", "mark", "common.mark"]
    ] as const) {
        const list = d[key];
        check(Array.isArray(list), message("errors.missingList", { name: message(label) }));
        const seen = kind === "geo" || kind === "element" ? terrainIds : new Set<string>();
        list.forEach((item, index) => {
            const at: Location = { kind, id: item?.id, index, path: [] };
            check(item && typeof item.id === "string" && item.id && !seen.has(item.id), "errors.missingOrDuplicate", { ...at, path: ["id"] });
            seen.add(item.id);
            if (key === "geoNodes" && isElementBase(item)) {
                for (const key of Object.keys(item))
                    check(key === "id" || key === "element" || key === "disabled", "errors.elementBaseKeys", { ...at, path: [key] });
                return;
            }
            check("label" in item && typeof item.label === "string", "errors.invalid", { ...at, path: ["label"] });
            check(!Object.hasOwn(item, "showLabel") || typeof item.showLabel === "boolean", "errors.invalid", { ...at, path: ["showLabel"] });
            if (key !== "marks" && "labelOffset" in item)
                check(Array.isArray(item.labelOffset) && item.labelOffset.length === 2 &&
                    Number.isFinite(item.labelOffset[0]) && Number.isFinite(item.labelOffset[1]), "errors.pair", { ...at, path: ["labelOffset"] });
        });
    }
    for (const [index, element] of d.elements.entries()) {
        const at = (path: (string | number)[]): Location => ({ kind: "element", id: element.id, index, path });
        const object = element.object;
        check(record(object) && (object.type === "road" || object.type === "building"), "errors.invalid", at(["object", "type"]));
        if (object.type === "road") {
            const line = object.centerline, path = ["object", "centerline"];
            check(record(line), "errors.centerlineOpen", at(path));
            check(!Object.hasOwn(line, "ref"), "errors.centerlineReference", at(path));
            check(typeof line.curve === "string" && line.curve && Object.keys(line).every(key => key === "curve" || key === "offset"),
                "errors.centerlineOpen", at(path));
            if (Object.hasOwn(line, "offset")) check(point(line.offset), "errors.pair", at([...path, "offset"]));
            if (object.width === undefined) object.width = objectParameters.road.width.default;
        }
        else {
            validateOutlines(object.outlines, at, ["object", "outlines"], false, false);
            check(typeof object.floor === "string" || Number.isFinite(object.floor), "errors.invalid", at(["object", "floor"]));
        }
        check(!Object.hasOwn(element, "prompt") || typeof element.prompt === "string", "errors.promptType", at(["prompt"]));
        if (element.prompt === "") delete element.prompt;
    }
    for (const [index, mark] of d.marks.entries()) {
        const at = (path: string[]): Location => ({ kind: "mark", id: mark.id, index, path });
        validatePointHolder(mark.point, at(["point"]));
        check(point(mark.screen), "errors.coordinates", at(["screen"]));
        check(mark.kind === "text" || mark.kind === "scale", "errors.invalid", at(["kind"]));
        if (mark.follow === undefined) mark.follow = defaultFollow(mark.kind);
        check(mark.follow === "screen" || mark.follow === "map", "errors.invalid", at(["follow"]));
        if (mark.kind === "text") {
            for (const key of ["elevation", "showElevation"]) check(!Object.hasOwn(mark, key), "errors.retiredKey", at([key]));
            check(!Object.hasOwn(mark, "showValue") || typeof mark.showValue === "boolean", "errors.invalid", at(["showValue"]));
        }
        else {
            if (mark.length === undefined) mark.length = markParameters.scale.default;
            if (mark.follow === "screen") {
                if (typeof mark.length === "string" && !literalPattern.test(mark.length.trim())) tokens(mark.length);
                else check(numericValid(markParameters.scale, Number(mark.length)) &&
                    (typeof mark.length === "number" || typeof mark.length === "string"), "errors.invalid", at(["length"]));
            }
        }
    }
    check(record(d.inputs), "errors.missingInputs");
    check(record(d.fields), "errors.missingFields");
    if (!Object.hasOwn(d.inputs, seedId)) d.inputs[seedId] = structuredClone(reserved.input[seedId]);
    for (const [id, input] of Object.entries(d.inputs)) {
        check(record(input), "errors.invalid", { kind: "input", id, path: [] });
        if (input.range === undefined) input.range = defaultInputRange(id);
    }

    const elements = new Map(d.elements.map(element => [element.id, element.object.type])), bases = new Set<string>();
    for (const [index, node] of d.geoNodes.entries()) {
        const at = (path: (string | number)[]): Location => ({ kind: "geo", id: node.id, index, path });
        if (isElementBase(node)) {
            check(!Object.hasOwn(node, "disabled") || node.disabled === true, "errors.invalid", at(["disabled"]));
            const type = elements.get(node.element);
            check(type, message("errors.missingElement", { id: String(node.element) }), at(["element"]));
            check(!bases.has(node.element), type === "road" ? "errors.duplicateRoadBase" : "errors.duplicateBuildingBase", at(["element"]));
            bases.add(node.element);
            continue;
        }
        if (node.field === undefined) node.field = heightId;
        const f = node.function;
        if (f?.type === "coast") {
            check(record(f.harbor), "errors.invalid", at(["function", "harbor"]));
            validatePointHolder(f.harbor.center, at(["function", "harbor", "center"]));
            fillFunctionParameters(f, ["harbor"]);
        }
        if (f?.type === "mountain") {
            check(Array.isArray(f.peaks), "errors.invalid", at(["function", "peaks"]));
            f.peaks.forEach((peak, j) => {
                check(record(peak), "errors.invalid", at(["function", "peaks", j]));
                validatePointHolder(peak.at, at(["function", "peaks", j, "at"]));
            });
        }
        if (f?.type === "erosion") check(f.spacing !== undefined, "errors.missingSpacing", at(["function", "spacing"]));
        validateCurves(node, index);
    }
    for (const [index, section] of d.sections.entries()) {
        const at = (path: (string | number)[]): Location => ({ kind: "section", id: section.id, index, path });
        check(Array.isArray(section.points) && section.points.length === 2, "errors.invalidLength", at(["points"]));
        section.points.forEach((p, i) => validatePointHolder(p, at(["points", i])));
    }
    const curves = curveGraph(d);
    validateProfileEndpoints(curves);
    const slots = parameters(d, undefined, curves);
    for (const slot of slots.values()) {
        if (!slot.output && typeof slot.value === "string" && literalPattern.test(slot.value.trim())) {
            slot.value = Number(slot.value);
            writeAt(d, slot.path, slot.value);
        }
    }
    const numeric = resolveDesign(d, slots, curves);
    validateGeo(numeric, allowBrokenReferences);
    for (const [index, mark] of numeric.marks.entries()) if (mark.kind === "scale") {
        const spec = markParameters.scale;
        check(numericValid(spec, mark.length), "errors.invalid", { kind: "mark", id: mark.id, index, path: spec.key });
    }
    for (const object of [d, ...d.geoNodes.filter((node): node is TerrainNode => !isElementBase(node)), ...d.sections]) {
        check(!Object.hasOwn(object, "prompt") || typeof object.prompt === "string", "errors.promptType");
        if (object.prompt === "") delete object.prompt;
    }
    for (const [i, s] of numeric.sections.entries()) {
        const at = (path: string[]): Location => ({ kind: "section", id: s.id, index: i, path });
        check(distance(...s.points) > 0, "errors.invalidLength", at(["points"]));
    }
    return d;
}
export function serializeDesign(d: Design | null): string {
    const holders = new Set<object>(d ? [...geometryUsers(d).values()].flat().map(slot => slot.value) : []);
    const terrain = new Set<object>(d?.geoNodes);
    const sections = new Set<object>(d?.sections);
    const fields = new Set<object>(Object.values(d?.fields ?? {}));
    const marks = new Map<object, Design["marks"][number]["kind"]>(d?.marks.map(mark => [mark, mark.kind]));
    const ranges = new Map<object, number[]>(Object.entries(d?.inputs ?? {}).map(([id, input]) => [input, defaultInputRange(id)]));
    const lines = new Set<object>(d?.geoNodes.flatMap(node => !isElementBase(node) && node.function.type === "slope" ? node.function.lines : []));
    const root = d && Object.fromEntries(Object.entries(d).flatMap(([key, value]) =>
        key === "geoNodes" ? [[key, value], ["elements", d.elements]] : key === "elements" ? [] : [[key, value]]));
    return JSON.stringify(root, function (this: object, key: string, value: unknown) {
        if (this === root && key === "elements") return d!.elements.map(({ id, label, showLabel, labelOffset, prompt, object }) => ({
            id, label, showLabel: showLabel === false ? false : undefined, labelOffset: labelOffset?.some(Boolean) ? labelOffset : undefined,
            prompt: prompt || undefined,
            object: object.type === "road" ? {
                type: object.type, centerline: object.centerline, width: object.width,
                shoulder: object.shoulder === objectParameters.road.shoulder.default ? undefined : object.shoulder,
                smoothing: object.smoothing === objectParameters.road.smoothing.default ? undefined : object.smoothing
            } : {
                type: object.type, outlines: object.outlines, floor: object.floor,
                height: object.height === objectParameters.building.height.default ? undefined : object.height,
                apron: object.apron === objectParameters.building.apron.default ? undefined : object.apron
            }
        }));
        if (key === "prompt" && value === "" || key === "disabled" && value === false ||
            key === "showLabel" && value === !terrain.has(this)) return undefined;
        if (key === "offset" && holders.has(this) && point(value) && !value.some(Boolean)) return undefined;
        if (key === "field" && terrain.has(this) && value === heightId) return undefined;
        if (key === "construction" && terrain.has(this)) {
            const c = value as TerrainNode["construction"];
            if (c.type === "strip") return { type: c.type, along: c.along, outline: c.outline, range: c.range, within: c.within, widths: c.widths };
        }
        if (key === "labelOffset" && (terrain.has(this) || sections.has(this)) && point(value) && value[0] === 0 && value[1] === 0) return undefined;
        if (key === "precision" && fields.has(this) && value === defaultFieldPrecision) return undefined;
        const kind = marks.get(this);
        if (key === "follow" && kind && value === defaultFollow(kind)) return undefined;
        if (key === "showValue" && kind === "text" && value === false) return undefined;
        const range = ranges.get(this);
        if (key === "range" && range && Array.isArray(value) && value.length === range.length && range.every((v, i) => v === value[i])) return undefined;
        if (key === "ease" && lines.has(this) && value === false) return undefined;
        if (key === "interpolate") {
            if (value && typeof value === "object") {
                const entries = Object.entries(value).filter(([, flags]) => flags.length);
                return entries.length ? Object.fromEntries(entries) : undefined;
            }
        }
        return value;
    });
}