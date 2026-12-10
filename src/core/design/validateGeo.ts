import { message, type Message } from "../message.ts";
import { isBaseConstruction, type TerrainNode, type Point, type ResolvedDesign, type ResolvedGeoNode, type Design, type NodeQuantity, type ProfileCurve, type NodeRecords, type PointHolder } from "./v5.ts";
import { fieldSettings, heightId, seedId } from "./defaults.ts";
import { canWrite, expandKeys, functionParameters, functionTable, numericValid } from "./functionTable.ts";
import { readAt, type Address } from "./address.ts";
import { check, DesignError, quotedLocation, type DesignProblem, type Location } from "./problems.ts";
import { hasHandleSide, neighbor } from "./path.ts";
import { curveGraph, nodeQuantities, nodeQuantityPath, profileGroups, type ProfileGroup } from "./curveReferences.ts";
import { interpolates, needsNodeValue } from "./polyline.ts";

export const point = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
export const record = (v: unknown): boolean => !!v && typeof v === "object" && !Array.isArray(v);

export const validInputRange = (range: unknown): boolean =>
    Array.isArray(range) && range.length === 3 && range.every(Number.isFinite) && range[0] < range[1] && range[2] > 0;
export const validFieldPrecision = (precision: unknown): boolean => precision === undefined || typeof precision === "number" && Number.isFinite(precision) && precision > 0;
export const validStripWidths = (widths: unknown): boolean => point(widths) && widths.every(w => w >= 0) && widths.some(w => w > 0);

const quantities = ["h", "slope"] as const;

function authoredNumber(value: unknown): boolean {
    return typeof value === "number" && Number.isFinite(value) || typeof value === "string";
}

function validInterpolation(value: unknown, allowed: readonly NodeQuantity[]): boolean {
    return Array.isArray(value) && new Set(value).size === value.length && value.every(k => allowed.includes(k));
}

function validateCurve(value: unknown, at: (path: Address) => Location, key: Address, closed: boolean,
    allowed?: readonly NodeQuantity[]): void {
    check(record(value), "errors.invalid", at(key));
    const p = value as ProfileCurve, ids = new Set<string>();
    check(typeof p.closed === "boolean" && (!closed || p.closed), "errors.invalid", at([...key, "closed"]));
    const nodesAt = [...key, "nodes"];
    check(Array.isArray(p.nodes), "errors.invalid", at(nodesAt));
    check(p.nodes.length >= (p.closed ? 3 : 2), p.closed ? "errors.closedNodes" : "errors.openNodes", at(nodesAt));
    for (const [i, node] of p.nodes.entries()) {
        const pos = [...nodesAt, i], field = (name: string): Location => at([...pos, name]);
        check(record(node), "errors.invalid", at(pos));
        check(typeof node.id === "string" && node.id, "errors.invalid", field("id"));
        check(!ids.has(node.id), message("errors.duplicate", { id: node.id }), field("id"));
        ids.add(node.id);
        check(point(node.p), "errors.invalid", field("p"));
        check(node.mode === "corner" || node.mode === "auto" || node.mode === "manual", "errors.invalid", field("mode"));
        if (!p.closed && i === 0) check(!Object.hasOwn(node, "in"), "errors.noIncoming", field("in"));
        if (!p.closed && i === p.nodes.length - 1) for (const name of ["out", "bulge"])
            check(!Object.hasOwn(node, name), "errors.noOutgoing", field(name));
        for (const q of quantities) if (Object.hasOwn(node, q)) {
            check(allowed, "errors.retiredKey", field(q));
            check(allowed.includes(q), q === "h" ? "errors.nodeHeight" : "errors.nodeSlope", field(q));
            check(node[q] === undefined || authoredNumber(node[q]), "errors.invalid", field(q));
        }
        if (Object.hasOwn(node, "interpolate")) {
            check(allowed, "errors.retiredKey", field("interpolate"));
            check(allowed.length && validInterpolation(node.interpolate, allowed), "errors.invalid", field("interpolate"));
        }
        if (node.bulge !== undefined) check(Number.isFinite(node.bulge) && node.bulge !== 0, "errors.invalid", field("bulge"));
    }
    for (const [i, node] of p.nodes.entries()) {
        const field = (name: string): Location => at([...nodesAt, i, name]);
        if (node.mode === "manual") check(node.bulge === undefined && p.nodes[neighbor(p, i, -1) ?? -1]?.bulge === undefined,
            "errors.manualArc", field("mode"));
        for (const side of ["in", "out"] as const) {
            if (Object.hasOwn(node, side)) {
                check(hasHandleSide(p, i, side), "errors.arcHandle", field(side));
                check(node.mode !== "auto", "errors.autoHandle", field(side));
                check(point(node[side]), "errors.invalid", field(side));
            }
            else check(node.mode !== "manual", "errors.manualHandle", field(side));
        }
        if (node.mode === "manual") {
            const [ix, iy] = node.in!, [ox, oy] = node.out!;
            const a = Math.hypot(ix, iy) || 1, b = Math.hypot(ox, oy) || 1;
            check(Math.abs(ix / a * (oy / b) - iy / a * (ox / b)) < 1e-8 &&
                ix / a * (ox / b) + iy / a * (oy / b) <= 0, "errors.invalid", field("mode"));
        }
    }
}

export function validateGeometry(d: Design): void {
    check(!Object.hasOwn(d, "curves"), "errors.retiredKey", { kind: "project", path: ["curves"] });
    check(record(d.geometry), "errors.invalid", { kind: "project", path: ["geometry"] });
    for (const [id, entry] of Object.entries(d.geometry)) {
        const at = (path: Address): Location => ({ kind: "geometry", id, path });
        check(id && record(entry), "errors.invalid", at([]));
        check(typeof entry.label === "string", "errors.invalid", at(["label"]));
        check(!Object.hasOwn(entry, "listed"), "errors.retiredKey", at(["listed"]));
        check(entry.independent === undefined || entry.independent === true, "errors.invalid", at(["independent"]));
        check(Object.hasOwn(entry, "point") !== Object.hasOwn(entry, "curve"), "errors.geometryType", at([]));
        for (const key of ["showLabel", "labelOffset"]) check(!Object.hasOwn(entry, key), "errors.invalid", at([key]));
        if ("point" in entry) check(point(entry.point), "errors.coordinates", at(["point"]));
        else validateCurve(entry.curve, at, ["curve"], false);
    }
}

export function validatePointHolder(value: unknown, at: Location): asserts value is PointHolder {
    check(record(value), "errors.pointHolder", at);
    const holder = value as Record<string, unknown>;
    const usesNode = Object.hasOwn(holder, "curve") || Object.hasOwn(holder, "node");
    if (usesNode) check(!Object.hasOwn(holder, "point"), "errors.invalid", at);
    for (const key of usesNode ? ["curve", "node"] : ["point"])
        check(typeof holder[key] === "string" && holder[key], "errors.invalid", { ...at, path: [...at.path, key] });
    if (Object.hasOwn(holder, "offset")) check(point(holder.offset), "errors.pair", { ...at, path: [...at.path, "offset"] });
}

function validateHeldCurve(value: unknown, at: (path: Address) => Location, key: Address,
    resolved: boolean, group?: ProfileGroup, allowReference = true): void {
    const allowed = group ? nodeQuantities(profileGroups[group].kind) : [];
    const curveAt = [...key, ...(!resolved || group ? ["curve"] : [])];
    if (resolved) {
        validateCurve(group ? readAt(value as object, ["curve"]) : value, at, curveAt, !group, allowed);
        return;
    }
    check(record(value), "errors.invalid", at(key));
    const holder = value as Record<string, unknown>;
    if (Object.hasOwn(holder, "ref")) {
        check(allowReference, "errors.buildingOutlineReference", at(key));
        check(Object.keys(holder).length === 1 && typeof holder.ref === "string", "errors.invalid", at(key));
        return;
    }
    if (Object.hasOwn(holder, "offset")) check(point(holder.offset), "errors.pair", at([...key, "offset"]));
    if (group === "lines") check(holder.ease === undefined || typeof holder.ease === "boolean", "errors.invalid", at([...key, "ease"]));
    check(!record(holder.curve), "errors.retiredCurve", at(curveAt));
    check(typeof holder.curve === "string" && holder.curve, "errors.invalid", at(curveAt));
    const values = holder as NodeRecords;
    for (const q of quantities) if (Object.hasOwn(values, q)) {
        check(allowed.includes(q), q === "h" ? "errors.nodeHeight" : "errors.nodeSlope", at([...key, q]));
        check(record(values[q]) && Object.values(values[q]!).every(authoredNumber), "errors.invalid", at([...key, q]));
    }
    if (Object.hasOwn(values, "interpolate"))
        check(allowed.length && record(values.interpolate) && Object.values(values.interpolate!).every(v => validInterpolation(v, allowed)), "errors.invalid", at([...key, "interpolate"]));
}

export function validateOutlines(value: unknown, at: (path: Address) => Location, path: Address, resolved: boolean, allowReference = true): void {
    check(Array.isArray(value) && value.length, "errors.invalid", at(path));
    value.forEach((holder, i) => validateHeldCurve(holder, at, [...path, i], resolved, undefined, allowReference));
}

export function validateCurves(n: TerrainNode | ResolvedGeoNode, index: number, resolved = false): void {
    const at = (path: Address): Location => ({ kind: "geo", id: n.id, index, path });
    const held = (value: unknown, key: Address, group?: ProfileGroup): void => validateHeldCurve(value, at, key, resolved, group);
    const c = n.construction;
    check(c && (c.type === "outline" || c.type === "strip" || resolved && isBaseConstruction(c)), "errors.unknownValue", at(["construction", "type"]));
    if (c.type === "outline" || c.type === "building") validateOutlines(c.outlines, at, ["construction", "outlines"], resolved);
    const f = n.function;
    if (f?.type === "coast") held(f.shore, ["function", "shore"]);
    if (f?.type === "slope") {
        for (const key of ["line", "ease"])
            check(!Object.hasOwn(f, key), "errors.slopeLines", at(["function", key]));
        const center = at(["function", "center"]);
        if (resolved) check(point(f.center), "errors.coordinates", center);
        else validatePointHolder(f.center, center);
        for (const key of ["radius", "value", "rate"] as const)
            check(authoredNumber(f[key]), "errors.invalid", at(["function", key]));
        check(Array.isArray(f.lines), "errors.invalid", at(["function", "lines"]));
        f.lines.forEach((value, i) => held(value, ["function", "lines", i], "lines"));
    }
    if (f?.type === "mountain") for (const group of ["ridges", "valleys"] as const) {
        check(Array.isArray(f[group]), "errors.invalid", at(["function", group]));
        f[group].forEach((value, i) => held(value, ["function", group, i], group));
    }
}

export function validateProfileEndpoints(graph: ReturnType<typeof curveGraph>): void {
    for (const holder of graph.holders.values()) {
        const slot = graph.ofHolder(holder), curve = graph.shape(slot);
        for (const q of nodeQuantities(holder.kind)) for (const [i, node] of curve.nodes.entries()) {
            if (!needsNodeValue(curve, i)) continue;
            const label = message(q === "slope" ? "common.slope" : holder.kind === "line" ? "common.increment" : "parameters.height");
            const path = [...holder.location.path, ...nodeQuantityPath(node.id, q)];
            check(!interpolates(node, q), message(curve.closed ? "errors.firstNode" : "errors.endNodes", { name: label }), { ...slot.location, path });
        }
    }
}

export function validateGeo(d: ResolvedDesign, allowBrokenReferences = false): DesignProblem[] {
    for (const [id, v] of Object.entries(d.inputs)) {
        const at = (path: Address): { kind: "input"; id: string; path: Address; } => ({ kind: "input" as const, id, path }), r = v?.range;
        check(id && Number.isFinite(v?.value), "errors.invalid", at(["value"]));
        if (id === seedId) {
            for (const key of Object.keys(v))
                check(key === "value" || key === "range", "errors.invalid", at([key]));
        }
        else check(typeof v.label === "string", "errors.invalid", at(["label"]));
        check(validInputRange(r), "errors.invalid", at(["range"]));
    }
    for (const [id, field] of Object.entries(d.fields)) {
        const at = (path: Address): { kind: "field"; id: string; path: Address; } => ({ kind: "field" as const, id, path });
        check(id && id !== heightId && record(field), "errors.invalid", at([]));
        check(typeof field.label === "string", "errors.invalid", at(["label"]));
        check(field.unit === undefined || typeof field.unit === "string", "errors.invalid", at(["unit"]));
        const { precision } = field;
        check(validFieldPrecision(precision), "errors.positiveFinite", at(["precision"]));
    }
    const problems: DesignProblem[] = [];
    const below = new Map<string, { node: ResolvedGeoNode; index: number }>();
    const bases = new Set(d.geoNodes.filter(n => isBaseConstruction(n.construction)).map(n => n.id));
    for (const [index, n] of d.geoNodes.entries()) {
        const at = (path: Address): { kind: "geo"; id: string; index: number; path: Address; } => ({ kind: "geo" as const, id: n.id, index, path });
        const valid = (ok: unknown, path: Address): void => check(ok, "errors.invalid", at(path));
        const missing = (path: Address, message: Message): void => {
            if (!n.disabled) problems.push({ location: at(path), message });
        };
        valid(!Object.hasOwn(n, "disabled") || n.disabled === true, ["disabled"]);
        validateCurves(n, index, true);
        const c = n.construction, f = n.function, spec = functionTable[f.type];
        const fn = (key: Address): (string | number)[] => ["function", ...key];
        valid(typeof n.field === "string" && n.field.length, ["field"]);
        if (!fieldSettings(d.fields, n.field)) missing(["field"], message("errors.missingField", { id: n.field }));
        valid(canWrite(f.type, n.field), ["field"]);
        valid(!spec.construction || c.type === spec.construction, ["construction", "type"]);
        const ps = functionParameters(f);
        if (!ps.some(p => p.type === "seed")) valid(!Object.hasOwn(f, "seed"), fn(["seed"]));
        if (c.type === "outline") {
            valid(Array.isArray(c.outlines) && c.outlines.length > 0, ["construction", "outlines"]);
        }
        else if (c.type === "strip") {
            const { along, outline, range, within } = c;
            valid(typeof along === "string" && !bases.has(along), ["construction", "along"]);
            valid(outline === undefined || Number.isInteger(outline) && outline >= 0, ["construction", "outline"]);
            valid(range === undefined || outline !== undefined && record(range) &&
                typeof range.from === "string" && typeof range.to === "string" && range.from !== range.to, ["construction", "range"]);
            valid(within === undefined || typeof within === "string" && within !== along && !bases.has(within), ["construction", "within"]);
            valid(validStripWidths(c.widths), ["construction", "widths"]);
            const upper = below.get(along);
            if (!upper) missing(["construction", "along"], message("errors.missingBelow", { id: along }));
            if (within !== undefined) {
                const lower = below.get(within);
                if (!lower) missing(["construction", "within"], message("errors.missingBelow", { id: within }));
                else if (upper && lower.index > upper.index) missing(["construction", "within"], message("errors.withinAbove",
                    { within: quotedLocation(lower.node.label), along: quotedLocation(upper.node.label) }));
            }
            if (upper && outline !== undefined) {
                const source = upper.node.construction, path = source.type === "outline" ? source.outlines[outline] : undefined;
                if (!path) missing(["construction", "outline"], message("errors.missingOutline",
                    { name: quotedLocation(upper.node.label), index: String(outline + 1) }));
                else if (range && ![range.from, range.to].every(id => path.nodes.some(v => v.id === id)))
                    missing(["construction", "range"], message("errors.missingRange"));
            }
        }
        below.set(n.id, { node: n, index });
        if (f.type === "slope") valid(f.kind === "path" || f.kind === "radial", fn(["kind"]));
        for (const p of ps) {
            for (const key of expandKeys(f, p.key)) {
                const value = readAt(f, key), pos = fn(key);
                if (p.type !== "geometry") {
                    if (value === undefined && p.profile) continue;
                    valid(numericValid(p, value), pos);
                    continue;
                }
                switch (p.default) {
                    case "center": case "draw-point": valid(point(value), pos);
                        break;
                    case "empty": valid(Array.isArray(value), pos);
                        break;
                }
            }
        }
    }
    if (!d.geoNodes.some(n => functionTable[n.function.type].initial)) problems.push({ message: message("errors.missingInitializer") });
    if (!allowBrokenReferences && problems.length) throw new DesignError(problems);
    return problems;
}