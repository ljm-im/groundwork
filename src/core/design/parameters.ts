import { indexedName, MessageError, message, qualifiedName, sequence, type MessagePart, type Message } from "../message.ts";
import { readAt, writeAt, type Address } from "./address.ts";
import { declarationLabel, fieldSettings, heightId } from "./defaults.ts";
import { expandKeys, functionParameters, functionTable, markParameters, matchesKey, numericValid, objectParameters, parameterDefault, stripWidths, type NumericParameter } from "./functionTable.ts";
import { curveGraph, curveParameterName, nodeQuantityPath, placedPoint, pointHolderSlots, resolvedCurvePath, type HolderSlot } from "./curveReferences.ts";
import { interpolates, lineProfile, profileMix } from "./polyline.ts";
import { evaluate, fieldValue, references, type Value } from "./expression.ts";
import { check, DesignError, quotedLocation, type DesignProblem, type Location } from "./problems.ts";
import { isElementBase, type Design, type Expression, type GeoNode, type NodeQuantity, type ResolvedDesign } from "./v5.ts";

export { readAt, writeAt, type Address } from "./address.ts";
export type Owner = "input" | "geo" | "mark" | "element";
type Interpolation = { from: string; to: string; t: number };
export type Slot = { key: string; owner: Owner; id: string; name: MessagePart; label: MessagePart; field: boolean; type: NumericParameter["type"];
    path: Address; resolvedPath: Address; aliases?: Address[]; location: Location; value: Expression; output?: Interpolation | true; spec?: NumericParameter };

export function geoParameter(node: GeoNode, path: Address): ReturnType<typeof functionParameters>[number] | undefined {
    if (isElementBase(node)) return;
    const [group, ...key] = path;
    const c = node.construction;
    if (group === "construction" && c.type === "strip") return stripWidths(c.within !== undefined).find(p => matchesKey(p.key, key));
    if (group === "function" && Object.hasOwn(functionTable, node.function.type))
        return functionParameters(node.function).find(p => matchesKey(p.key, key));
}

export function geoParameterName(d: Design, node: GeoNode, path: Address, context = true): MessagePart | undefined {
    if (isElementBase(node)) return;
    const curve = curveParameterName(path);
    if (curve) return curve;
    const spec = geoParameter(node, path);
    if (!spec) return;
    const c = node.construction;
    if (path[0] === "construction" && c.type === "strip" && c.within !== undefined && typeof path[2] === "number") {
        const id = path[2] === 0 ? c.along : c.within;
        const source = d.geoNodes.find(n => n.id === id);
        const label = source && !isElementBase(source) ? source.label : id;
        return message("common.side", { name: context ? label : quotedLocation(label) });
    }
    const prefix: MessagePart[] = [];
    for (const [key, label] of [["ridges", "drawing.ridge"], ["valleys", "drawing.valley"], ["lines", "drawing.slopeLine"], ["peaks", "drawing.peak"], ["nodes", "common.node"]] as const) {
        const i = path.indexOf(key);
        if (i !== -1 && context && typeof path[i + 1] === "number")
            prefix.push(indexedName(message(label), Number(path[i + 1]) + 1));
    }
    const label = message(spec.label);
    return prefix.length ? sequence([...prefix, label], path.includes("nodes") ? "." : " ") : label;
}

export function parameters(d: Design, geoIndex?: number, curves = curveGraph(d), includeInactive = false): Map<string, Slot> {
    const slots = new Map<string, Slot>();
    function add(location: Location & { kind: Owner; id: string }, name: MessagePart, root: Address, property: Address, label: MessagePart,
        type: NumericParameter["type"], fallback: Expression, output?: Slot["output"], spec?: NumericParameter, resolvedAt = location.path, aliases?: Address[]): void {
        const path = [...root, ...location.path], input = readAt(d, path);
        const { kind: owner, id } = location;
        const key = owner + ":" + id + (property.length ? "." + property.join(".") : "");
        slots.set(key, { key, owner, id, name, label, field: type === "field", type, location, path, resolvedPath: [...root, ...resolvedAt],
            value: (output || input === undefined ? fallback : input) as Expression, output, spec, aliases });
    }
    if (geoIndex === undefined)
        for (const id of Object.keys(d.inputs)) add({ kind: "input", id, path: ["value"] }, declarationLabel(d, "input", id) ?? "",
            ["inputs", id], [], message("common.currentValue"), "number", 0);
    const nodes: Iterable<[number, GeoNode]> = geoIndex === undefined ? d.geoNodes.entries() : [[geoIndex, d.geoNodes[geoIndex]]];
    for (const [index, n] of nodes) {
        if (isElementBase(n)) continue;
        const f = n.function, c = n.construction;
        const at = (path: Address): Location & { kind: "geo" } => ({ kind: "geo", id: n.id, index, path });
        check(f && Object.hasOwn(functionTable, f.type) && !["road", "building"].includes(f.type), "errors.invalid", at(["function", "type"]));
        const addGeo = (path: Address, property: Address, p: NumericParameter, fallback = parameterDefault(p, n.id), output?: Slot["output"], resolvedAt = path, holder?: HolderSlot, labelAt = path): void => {
            const aliases = holder && curves.holderPlacements(holder).filter(item => item !== holder && item.active)
                .map(item => [...item.path, ...resolvedAt.slice(holder.location.path.length)]);
            const name = geoParameterName(d, n, labelAt) ?? message(p.label);
            add(at(path), n.label, ["geoNodes", index], property, name, p.type, fallback, output, p, resolvedAt, aliases);
        };
        for (const p of includeInactive ? functionTable[f.type].parameters : functionParameters(f)) {
            if (p.type === "geometry") continue;
            if (!p.profile) {
                for (const key of expandKeys(f, p.key)) addGeo(["function", ...key], key, p);
                continue;
            }
            const quantity = p.key.at(-1) as NodeQuantity;
            for (const lineKey of expandKeys(f, p.key.slice(0, -3))) {
                const slot = curves.slots.get("geo:" + n.id + "." + lineKey.join("."));
                if (!slot?.holder) continue;
                const owned = curves.holder(slot.holder);
                if (owned !== slot.holder) continue;
                const ease = owned.kind === "line" ? !!owned.value.ease : true;
                const line = curves.materialize(slot);
                const keyFor = (j: number): Address => [...lineKey.slice(0, -1), ...nodeQuantityPath(line.nodes[j].id, quantity)];
                let profile: ReturnType<typeof lineProfile> | undefined;
                for (const [j, v] of line.nodes.entries()) {
                    const key = keyFor(j), resolvedAt = [...resolvedCurvePath(slot).slice(2), "nodes", j, quantity];
                    let output: Slot["output"];
                    if (interpolates(v, quantity)) {
                        profile ??= lineProfile(line, d.grid.step / 8, quantity);
                        const span = profile.span(profile.nodeStation(j), ease);
                        const ref = (k: number): string => "geo:" + n.id + "." + keyFor(k).join(".");
                        output = span ? { from: ref(span.a.index), to: ref(span.b.index), t: span.t } : true;
                    }
                    addGeo(["function", ...key], key, p, undefined, output, resolvedAt, slot.holder, ["function", ...lineKey, "nodes", j, quantity]);
                }
            }
        }
        if (c?.type === "strip") for (const p of stripWidths(c.within !== undefined)) {
            const path = ["construction", ...p.key];
            addGeo(path, path, p);
        }
    }
    if (geoIndex === undefined) d.marks.forEach((m, index) => {
        if (m.kind !== "scale" || !includeInactive && m.follow === "screen") return;
        const p = markParameters.scale;
        add({ kind: "mark", id: m.id, index, path: p.key }, m.label, ["marks", index], p.key, message(p.label), p.type, p.default, undefined, p);
    });
    if (geoIndex === undefined) {
        const bases = new Map(d.geoNodes.flatMap((n, i) => isElementBase(n) ? [[n.element, i] as const] : []));
        d.elements.forEach((element, index) => {
            const base = bases.get(element.id), specs = objectParameters[element.object.type];
            for (const [key, p] of Object.entries(specs)) {
                const path = ["object", ...p.key];
                const group = key === "smoothing" || key === "floor" ? "function" : "construction";
                const aliases = base === undefined || key === "height" ? undefined : [["geoNodes", base, group, key]];
                add({ kind: "element", id: element.id, index, path }, element.label,
                    ["elements", index], p.key, message(p.label), p.type, p.default, undefined, p, path, aliases);
            }
        });
    }
    return slots;
}

export const slotDependencies = (slot: Slot): string[] => typeof slot.output === "object" ? [slot.output.from, slot.output.to] : references(slot.value);

export const slotName = (s: Slot): Message => s.owner === "element" ? qualifiedName(quotedLocation(s.name), s.label) :
    quotedLocation(s.name, s.owner === "input" ? undefined : s.label);
export function canReference(slots: Map<string, Slot>, from: string | undefined, to: string): boolean {
    const seen = new Set<string>();
    function reaches(key: string): boolean {
        if (key === from) return true;
        if (seen.has(key)) return false;
        seen.add(key);
        const slot = slots.get(key);
        return !!slot && slotDependencies(slot).some(reaches);
    }
    return !from || !reaches(to);
}
export function parameterUsers(d: Design, match: (location: Location) => boolean, field?: string): Slot[] {
    const curves = curveGraph(d), slots = parameters(d, undefined, curves, true);
    return [...slots.values()].filter(s => {
        const formula = readAt(d, s.path);
        return !match(s.location) && typeof formula === "string" && references(formula).some(ref => {
            if (field !== undefined) return ref === "field:" + field;
            const target = slots.get(curves.parameterKey(ref, true));
            if (!target) return false;
            const placement = curves.parameterHolder(ref);
            return match(target.location) || !!placement && match({ ...placement.location,
                path: [...placement.location.path, ...target.location.path.slice(placement.location.path.length)] });
        });
    });
}

export const referenceSlots = (d: Design, kind: Owner | "field", id: string): Slot[] =>
    parameterUsers(d, at => at.kind === kind && at.id === id, kind === "field" ? id : undefined);

export function expressionLookup(d: Design, slot: (key: string) => Slot | undefined, unchanged?: (key: string) => Value | undefined, canonical = (key: string) => key): (key: string) => Value {
    const values = new Map<string, Value>(), visiting: string[] = [];
    function get(key: string): Value {
        if (key.startsWith("field:")) {
            const id = key.slice("field:".length);
            if (!fieldSettings(d.fields, id)) throw new MessageError(message("errors.missingField", { id }));
            return fieldValue(id);
        }
        const inputKey = key;
        key = canonical(key);
        const s = slot(key);
        if (!s) throw new MessageError(message(key.startsWith("input:") ? "errors.missingInput" : "errors.missingNumericProperty", {
            id: inputKey.slice(inputKey.indexOf(":") + 1)
        }));
        const found = values.get(key) ?? unchanged?.(key);
        if (found !== undefined) return found;
        const cycle = visiting.indexOf(key);
        if (cycle >= 0) throw new MessageError(message("errors.cycle", { chain: sequence([...visiting.slice(cycle), key].map(k => slotName(slot(k)!)), " → ") }));
        visiting.push(key);
        try {
            let value = typeof s.output === "object" ? interpolation(s.output) : evaluate(s.value, ref => {
                const result = get(ref);
                if (!s.field && typeof result !== "number") {
                    const target = slot(canonical(ref));
                    if (target?.field) throw new MessageError(message("errors.fieldParameter", { name: slotName(target) }));
                }
                return result;
            });
            if (!s.field && typeof value !== "number") throw new MessageError("errors.fieldNotAllowed");
            if (s.type === "seed") value = Math.round(value as number);
            values.set(key, value);
            return value;
        }
        finally {
            visiting.pop();
        }
    }
    function interpolation({ from, to, t }: Interpolation): number {
        const a = get(from) as number;
        const value = from === to ? a : profileMix(a, get(to) as number, t);
        if (!Number.isFinite(value)) throw new MessageError("errors.finite");
        return value;
    }
    return get;
}

type ExpressionGraph = {
    slots: Map<string, Slot>;
    key: (key: string, includeInactive?: boolean) => string;
    get: (key: string) => Value;
};

export function expressionGraph(d: Design, slots?: Map<string, Slot>, curves = curveGraph(d)): ExpressionGraph {
    const all = slots ?? parameters(d, undefined, curves), key = curves.parameterKey;
    return { slots: all, key, get: expressionLookup(d, id => all.get(id), undefined, key) };
}

export const resolvedPaths = (slot: Slot): Address[] => [slot.resolvedPath, ...slot.aliases ?? []];

function resolvedReference(value: Value): string {
    if (typeof value === "number") return String(value);
    return [value.offset, ...value.terms.map(([field, coefficient]) => coefficient + " * {field:" + field + "}")].join(" + ");
}

export function resolveParameterValues(slots: Iterable<Slot>, get: (key: string) => Value): Map<Slot, Expression> {
    const values = new Map<Slot, Expression>(), errors: DesignProblem[] = [];
    for (const slot of slots) {
        try {
            const value = get(slot.key);
            // Field references stay in the expression for evaluation on the layer's input grid.
            const result = typeof value === "number" ? value : String(slot.value).replace(/\{([^{}]+)\}/g,
                (text, key: string) => key.startsWith("field:") ? text : "(" + resolvedReference(get(key)) + ")");
            if (!slot.output) values.set(slot, result);
        }
        catch (error) {
            if (!(error instanceof MessageError)) throw error;
            errors.push({ location: slot.location, message: error.detail });
        }
    }
    if (errors.length) throw new DesignError(errors);
    return values;
}

export function resolveDesign(source: Design, slots?: Map<string, Slot>, curves = curveGraph(source)): ResolvedDesign {
    const { get, slots: all } = expressionGraph(source, slots, curves), design = { ...source };
    // A placed curve can still share nodes with its authored shape. Copy each branch before writing.
    const copied = new WeakSet<object>([design]);
    function replace(path: Address, value: unknown): void {
        let parent: object = design;
        for (const [i, part] of path.slice(0, -1).entries()) {
            let child = readAt(parent, [part]) as object | undefined;
            if (!child || !copied.has(child)) {
                child = Array.isArray(child) ? child.slice() : child === undefined && typeof path[i + 1] === "number" ? [] : { ...child };
                copied.add(child);
                writeAt(parent, [part], child);
            }
            parent = child;
        }
        writeAt(parent, [path.at(-1)!], value);
    }
    for (const holder of curves.holders.values()) {
        if (!holder.active) continue;
        const slot = curves.ofHolder(holder), curve = curves.materialize(slot);
        const { ease } = curves.holder(holder).value;
        replace(holder.path, resolvedCurvePath(slot) === holder.path ? curve : { curve, ...(ease && { ease }) });
    }
    const elements = new Map(design.elements.map(element => [element.id, element]));
    for (const [i, node] of source.geoNodes.entries()) {
        if (isElementBase(node)) {
            const element = elements.get(node.element);
            check(element, message("errors.missingElement", { id: node.element }), { kind: "geo", id: node.id, index: i, path: ["element"] });
            const { object } = element;
            const base = object.type === "road" ? {
                construction: { type: "road", centerline: object.centerline, width: object.width, shoulder: object.shoulder },
                function: { type: "road", smoothing: object.smoothing }
            } : {
                construction: { type: "building", outlines: object.outlines, apron: object.apron },
                function: { type: "building", floor: object.floor }
            };
            replace(["geoNodes", i], { id: node.id, ...(node.disabled && { disabled: node.disabled }), label: element.label, field: heightId, ...base });
            continue;
        }
        const f = node.function;
        if (f.type !== "slope") continue;
        if (f.kind === "radial") replace(["geoNodes", i, "function", "lines"], []);
        else for (const p of functionTable.slope.parameters) if (p.variant === "radial" && p.type === "number")
            replace(["geoNodes", i, "function", ...p.key], parameterDefault(p, node.id));
    }
    for (const slot of pointHolderSlots(source)) {
        const point = placedPoint(source, slot.value, slot.location);
        if (slot.location.kind === "mark") {
            const { screen, ...mark } = source.marks[slot.location.index!];
            replace(slot.path.slice(0, -1), { ...mark, point: mark.follow === "screen" ? [...screen] : point });
        }
        else replace(slot.path, point);
    }
    for (const [i, mark] of source.marks.entries()) if (mark.kind === "scale" && mark.follow === "screen")
        replace(["marks", i, "length"], markParameters.scale.default);
    for (const slot of all.values()) if (slot.output) for (const path of resolvedPaths(slot))
        if (readAt(design, path) !== undefined) replace(path, undefined);
    for (const [slot, result] of resolveParameterValues(all.values(), get)) {
        if (slot.owner === "element" && slot.spec) check(numericValid(slot.spec, result), "errors.invalid", slot.location);
        for (const path of resolvedPaths(slot)) if (result !== readAt(design, path)) replace(path, result);
    }
    return design as unknown as ResolvedDesign;
}