import { indexedName, message, qualifiedName, sequence, type Message } from "../message.ts";
import { type Address } from "./address.ts";
import { check, quotedLocation, type Location } from "./problems.ts";
import { isElementBase, type Curve, type CurveHolder, type Design, type Element, type GeoFunction, type GeoNode, type Held, type HolderRef, type NodeQuantity,
    type Mark, type NodeRecords, type Point, type PointHolder, type ProfileCurve, type Section, type GeometryObject } from "./v5.ts";

const holderLabels = { outline: "common.outline", ridge: "drawing.ridge", valley: "drawing.valley", shore: "drawing.shore", line: "drawing.slopeLine", centerline: "objects.centerline" } as const;
type HolderKind = keyof typeof holderLabels;
type HolderParameters = NodeRecords & { ease?: boolean };
type HolderValue = Held<HolderParameters>;
export const profileGroups = {
    ridges: { kind: "ridge", label: "drawing.ridge", tool: "ridge", curve: "drawing.ridgeLine" },
    valleys: { kind: "valley", label: "drawing.valley", tool: "valley", curve: "drawing.valleyLine" },
    lines: { kind: "line", label: "drawing.slopeLine", tool: "slopeLine", curve: "drawing.slopeLine" }
} as const;
export type ProfileGroup = keyof typeof profileGroups;
export function profileGroupForTool(tool: string): "ridges" | "valleys" | "lines" | undefined {
    return (Object.keys(profileGroups) as ProfileGroup[]).find(group => profileGroups[group].tool === tool);
}
export type FunctionMember = ProfileGroup | "peaks";
export const memberLabel = (group: FunctionMember): Message => message(group === "peaks" ? "drawing.peak" : profileGroups[group].label);
export const profileGroupsFor = (f: Pick<GeoFunction, "type"> & { kind?: string }): ProfileGroup[] =>
    f.type === "mountain" ? ["ridges", "valleys"] : f.type === "slope" && f.kind === "path" ? ["lines"] : [];
export const profileIndex = (f: { type: GeoFunction["type"]; ridges?: readonly unknown[] }, group: ProfileGroup, index: number): number =>
    -1 - index - (group === "valleys" ? f.ridges?.length ?? 0 : 0);
export const nodeQuantities = (kind: HolderKind): readonly NodeQuantity[] =>
    kind === "ridge" || kind === "valley" ? ["h", "slope"] as const : kind === "line" ? ["h"] as const : [];

type GeometryUse = {
    name: string;
    label?: Message;
    path: Address;
    location: Location;
};
type ReferenceSlot = GeometryUse & {
    key: string;
};
export type HolderSlot = Omit<ReferenceSlot, "location"> & {
    kind: HolderKind;
    index: number;
    active: boolean;
    location: { kind: "geo" | "element"; id: string; index: number; path: Address };
    value: HolderValue;
};
type OwnedSlot = HolderSlot & { value: CurveHolder<HolderParameters> };
export type PointSlot = Omit<GeometryUse, "label"> & {
    label: Message;
    value: PointHolder;
};
export type CurveSlot = ReferenceSlot & { closed: boolean } &
    ({ holder: HolderSlot } | { holder?: undefined; id: string; value: Curve });

export const isHolderRef = (value: HolderValue): value is HolderRef => "ref" in value;
export const curveKey = (id: string): string => "curve:" + id;
export const refKey = (ref: string): string | undefined => /^\{(geo:[^{}]+)\}$/.exec(ref)?.[1];
export const curveSlotName = (slot: GeometryUse): string | Message => slot.label ? qualifiedName(slot.name, slot.label) : slot.name;
export const holderLabel = (slot: HolderSlot): Message => message(holderLabels[slot.kind]);
const referenceAt = (slot: HolderSlot): Location => ({ ...slot.location, path: [...slot.location.path, "ref"] });

export function curveParameterName(path: Address): Message | undefined {
    const [group, name, index] = path;
    const curve = path.at(-1) === "curve";
    const length = path.length - +curve;
    let label: Message | undefined;
    if (group === "object" && name === "centerline" && length === 2) return message(holderLabels.centerline);
    if ((group === "construction" || group === "object") && name === "outlines" && typeof index === "number" && length === 3)
        label = indexedName(message("common.outline"), index + 1);
    if (group === "function") {
        if (name === "shore" && length === 2) label = message(holderLabels.shore);
        if (typeof name === "string" && Object.hasOwn(profileGroups, name) && typeof index === "number" && length === 3) {
            const spec = profileGroups[name as ProfileGroup];
            const title = indexedName(message(spec.label), index + 1);
            return curve ? qualifiedName(title, message(spec.curve)) : title;
        }
    }
    return label && (curve ? qualifiedName(label, message("common.curve")) : label);
}

export function geoHolderSlots(n: GeoNode, index: number): HolderSlot[] {
    if (isElementBase(n)) return [];
    const slots: HolderSlot[] = [], { id, label, construction: c, function: f } = n;
    function add(kind: HolderKind, path: Address, value: HolderValue, controlIndex: number, active = true): void {
        const property = path[0] === "function" ? path.slice(1) : path;
        slots.push({ kind, index: controlIndex, active, key: "geo:" + id + "." + property.join("."), name: label, label: curveParameterName(path),
            path: ["geoNodes", index, ...path], location: { kind: "geo", id, index, path }, value });
    }
    if (c?.type === "outline") c.outlines.forEach((value, i) => add("outline", ["construction", "outlines", i], value, i));
    if (f?.type === "coast") add("shore", ["function", "shore"], f.shore, -1);
    if (f?.type === "mountain") for (const group of ["ridges", "valleys"] as const)
        f[group]?.forEach((value, i) => add(profileGroups[group].kind, ["function", group, i], value, profileIndex(f, group, i)));
    if (f?.type === "slope") f.lines?.forEach((value, i) => add("line", ["function", "lines", i], value, -1 - i, f.kind === "path"));
    return slots;
}

export function elementHolderSlots({ id, label, object }: Element, index: number): OwnedSlot[] {
    function slot(kind: HolderKind, value: CurveHolder, controlIndex: number, ...property: Address): OwnedSlot {
        const path = ["object", ...property];
        return { kind, index: controlIndex, active: true, key: "element:" + id + "." + property.join("."),
            name: label, label: curveParameterName(path), path: ["elements", index, ...path],
            location: { kind: "element", id, index, path }, value };
    }
    return object.type === "road" ? [slot("centerline", object.centerline, -1, "centerline")] :
        object.outlines.map((value, i) => slot("outline", value, i, "outlines", i));
}

function curveHolders(d: Design): HolderSlot[] {
    return [...d.geoNodes.flatMap(geoHolderSlots), ...d.elements.flatMap(elementHolderSlots)];
}

export function geoPointSlots(n: GeoNode, index: number): PointSlot[] {
    if (isElementBase(n)) return [];
    const slots: PointSlot[] = [], { id, label: name, function: f } = n;
    function add(value: PointHolder, label: Message, ...path: Address): void {
        slots.push({ name, label, path: ["geoNodes", index, ...path],
            location: { kind: "geo", id, index, path }, value });
    }
    if (f.type === "coast") add(f.harbor.center, message("drawing.harborCenter"), "function", "harbor", "center");
    if (f.type === "slope") add(f.center, message("drawing.center"), "function", "center");
    if (f.type === "mountain") f.peaks.forEach((peak, i) => add(peak.at, qualifiedName(indexedName(message("drawing.peak"), i + 1), message("common.position")), "function", "peaks", i, "at"));
    return slots;
}

export function sectionPointSlot(section: Section, index: number, endpoint: number): PointSlot {
    return { name: section.label, label: message(endpoint === 0 ? "common.start" : "common.end"), path: ["sections", index, "points", endpoint],
        location: { kind: "section", id: section.id, index, path: ["points", endpoint] }, value: section.points[endpoint] };
}

export function markPointSlot(mark: Mark, index: number): PointSlot {
    return { name: mark.label, label: message("common.position"), path: ["marks", index, "point"],
        location: { kind: "mark", id: mark.id, index, path: ["point"] }, value: mark.point };
}

export function pointHolderSlots(d: Design): PointSlot[] {
    return [
        ...d.geoNodes.flatMap(geoPointSlots),
        ...d.sections.flatMap((s, i) => s.points.map((_, endpoint) => sectionPointSlot(s, i, endpoint))),
        ...d.marks.map(markPointSlot)
    ];
}

export type GeometryHolderSlot = PointSlot | OwnedSlot;

export function geometryUsers(d: Design): Map<string, GeometryHolderSlot[]> {
    const users = new Map<string, GeometryHolderSlot[]>();
    function add(id: string, slot: GeometryHolderSlot): void {
        const list = users.get(id);
        if (list) list.push(slot);
        else users.set(id, [slot]);
    }
    for (const s of curveHolders(d)) if (!isHolderRef(s.value)) add(s.value.curve, { ...s, value: s.value });
    for (const s of pointHolderSlots(d)) add(pointGeometryId(s.value), s);
    return users;
}

export function geometryAt(d: Pick<Design, "geometry">, id: string): GeometryObject | undefined {
    return Object.hasOwn(d.geometry, id) ? d.geometry[id] : undefined;
}

export function geometryReferenceCount(d: Design, id: string, users: ReadonlyMap<string, readonly unknown[]>): number {
    return (users.get(id)?.length ?? 0) + (geometryAt(d, id)?.independent ? 1 : 0);
}

export const pointGeometryId = (holder: PointHolder): string => "point" in holder ? holder.point : holder.curve;
export const samePointSource = (a: PointHolder, b: PointHolder): boolean => "point" in a ?
    "point" in b && a.point === b.point : "node" in b && a.curve === b.curve && a.node === b.node;

export function pointSource(d: Design, holder: PointHolder, at?: Location): Point {
    const id = pointGeometryId(holder), item = geometryAt(d, id);
    if ("point" in holder) {
        check(item, message("errors.missingPoint", { id }), at);
        check("point" in item, "errors.expectedPoint", at);
        return item.point;
    }
    check(item, message("errors.missingCurve", { id }), at);
    check("curve" in item, "errors.expectedCurve", at);
    const node = item.curve.nodes.find(node => node.id === holder.node);
    check(node, message("errors.missingNode", { id: holder.node }), at);
    return node.p;
}

export function pointHolderName(d: Design, holder: PointHolder): string | Message {
    const item = geometryAt(d, pointGeometryId(holder))!;
    if ("node" in holder && "curve" in item)
        return qualifiedName(item.label, indexedName(message("common.node"), item.curve.nodes.findIndex(node => node.id === holder.node) + 1));
    return item.label;
}

export function placedPoint(d: Design, holder: PointHolder, at?: Location): Point {
    const source = pointSource(d, holder, at);
    if (!holder.offset) return [...source];
    const placed = offsetPoint(source, holder.offset);
    check(placed.every(Number.isFinite), "errors.coordinates", at);
    return placed;
}

export function offsetPoint([x, y]: Point, [dx, dy]: Point): Point {
    return [dx ? x + dx : x, dy ? y + dy : y];
}

function heldCurveSlot(holder: HolderSlot): CurveSlot {
    const path = [...holder.location.path, "curve"], closed = holder.kind === "outline" || holder.kind === "shore";
    return { holder, key: holder.key + ".curve", name: holder.name, label: curveParameterName(path), path: [...holder.path, "curve"],
        location: { ...holder.location, path }, closed };
}

function geometryCurveSlot(d: Design, id: string): CurveSlot | undefined {
    const item = geometryAt(d, id);
    if (!item || !("curve" in item)) return;
    return { key: curveKey(id), id, name: item.label, path: ["geometry", id, "curve"],
        location: { kind: "geometry", id, path: ["curve"] }, value: item.curve, closed: false };
}

export function geometrySlot(d: Design, id: string, index: number, standalone = false): CurveSlot | undefined {
    if (standalone) return geometryCurveSlot(d, id);
    const at = d.geoNodes.findIndex(n => n.id === id);
    const element = at < 0 ? d.elements.findIndex(item => item.id === id) : -1;
    const holder = at >= 0 ? geoHolderSlots(d.geoNodes[at], at).find(slot => slot.active && slot.index === index) :
        element >= 0 ? elementHolderSlots(d.elements[element], element).find(slot => slot.index === index) : undefined;
    return holder && heldCurveSlot(holder);
}

export function geometryIndex(slot: HolderSlot | CurveSlot): number {
    return "kind" in slot ? slot.index : slot.holder?.index ?? -1;
}

export function resolvedCurvePath(slot: CurveSlot): Address {
    return slot.holder && (slot.closed || slot.holder.kind === "centerline") ? slot.holder.path : slot.path;
}

export const nodeQuantityPath = (id: string, quantity: NodeQuantity): Address => [quantity, id];

export function translateCurve<C extends Curve>(curve: C, offset: Point): C {
    return offset.some(Boolean) ? { ...curve, nodes: curve.nodes.map(n => ({ ...n, p: offsetPoint(n.p, offset) })) } : curve;
}

type CurveGraph = {
    slots: Map<string, CurveSlot>;
    holders: Map<string, HolderSlot>;
    holder: (slot: HolderSlot) => OwnedSlot;
    ofHolder: (slot: HolderSlot) => CurveSlot;
    offset: (slot: CurveSlot) => Point;
    source: (slot: CurveSlot) => { slot: CurveSlot; curve: Curve; id: string; };
    shape: (slot: CurveSlot) => ProfileCurve;
    materialize: (slot: CurveSlot) => ProfileCurve;
    canUse: (from: CurveSlot, candidate: CurveSlot) => boolean;
    canUseHolder: (from: CurveSlot, candidate: HolderSlot) => boolean;
    canUnlink: (slot: CurveSlot) => boolean;
    canUnlinkShape: (slot: CurveSlot) => boolean;
    needsClosed: (slot: CurveSlot) => boolean;
    needsOpen: (slot: CurveSlot) => boolean;
    holderPlacements: (slot: HolderSlot) => HolderSlot[];
    curvePlacements: (id: string) => HolderSlot[];
    parameterHolder: (key: string) => HolderSlot | undefined;
    parameterKey: (key: string, includeInactive?: boolean) => string;
    references: () => Generator<{ slot: HolderSlot; target: HolderSlot; }, void, unknown>;
};

export function curveGraph(d: Design): CurveGraph {
    const slots = new Map<string, CurveSlot>(), holders = new Map<string, HolderSlot>();
    const users = new Map<string, HolderSlot[]>();
    for (const id of Object.keys(d.geometry)) {
        const slot = geometryCurveSlot(d, id);
        if (slot) slots.set(slot.key, slot);
    }
    for (const holder of curveHolders(d)) {
        const slot = heldCurveSlot(holder);
        holders.set(holder.key, holder);
        slots.set(slot.key, slot);
        if (isHolderRef(holder.value)) continue;
        const key = holder.value.curve;
        const list = users.get(key);
        if (list) list.push(holder);
        else users.set(key, [holder]);
    }
    const owned = new Map<string, OwnedSlot>(), stack: HolderSlot[] = [];
    const ofHolder = (slot: HolderSlot): CurveSlot => slots.get(slot.key + ".curve")!;
    function holderTarget(slot: HolderSlot): HolderSlot | undefined {
        if (!isHolderRef(slot.value)) return;
        const { ref } = slot.value, key = refKey(ref) ?? "", target = holders.get(key), at = referenceAt(slot);
        check(!slots.has(key), "errors.invalid", at);
        check(target, message("errors.missingHolder", { name: holderLabel(slot), id: ref }), at);
        check(slot.kind === target.kind, message("errors.holderKind", { name: holderLabel(slot) }), at);
        check(!slot.active || target.active, message("errors.inactiveHolder", { name: holderLabel(slot) }), at);
        return target;
    }
    function holder(slot: HolderSlot): OwnedSlot {
        slot = holders.get(slot.key)!;
        const known = owned.get(slot.key);
        if (known) return known;
        const target = holderTarget(slot);
        if (!target) return slot as OwnedSlot;
        const cycle = stack.indexOf(slot);
        check(cycle < 0, message("errors.cycle", { chain: sequence([...stack.slice(cycle), slot].map(s => quotedLocation(s.name, s.label)), " → ") }), referenceAt(slot));
        stack.push(slot);
        try {
            const result = holder(target);
            owned.set(slot.key, result);
            return result;
        }
        finally {
            stack.pop();
        }
    }
    const offset = (slot: CurveSlot): Point => slot.holder ? holder(slot.holder).value.offset ?? [0, 0] : [0, 0];
    const sources = new Map<string, { slot: CurveSlot; curve: Curve; id: string }>();
    function source(slot: CurveSlot): { slot: CurveSlot; curve: Curve; id: string } {
        slot = slots.get(slot.key)!;
        if (!slot.holder) return { slot, curve: slot.value, id: slot.id };
        const owner = holder(slot.holder), known = sources.get(owner.key);
        if (known) return known;
        const id = owner.value.curve, at = ofHolder(owner).location;
        check(geometryAt(d, id), message("errors.missingCurve", { id }), at);
        const found = slots.get(curveKey(id));
        const centerline = owner.kind === "centerline";
        check(found && !found.holder, centerline ? "errors.centerlineOpen" : "errors.expectedCurve", at);
        if (centerline) check(!found.value.closed && found.value.nodes.length >= 2, "errors.centerlineOpen", at);
        check(!slot.closed || found.value.closed, "errors.expectedClosedCurve", at);
        const ids = new Set(found.value.nodes.map(n => n.id));
        for (const key of ["h", "slope", "interpolate"] as const)
            for (const node of Object.keys(owner.value[key] ?? {}))
                check(ids.has(node), message("errors.missingNode", { id: node }), { ...owner.location, path: [...owner.location.path, key, node] });
        const result = { slot: found, curve: found.value, id };
        sources.set(owner.key, result);
        return result;
    }
    function shape(slot: CurveSlot): ProfileCurve {
        const { curve } = source(slot), copy: ProfileCurve = structuredClone(curve);
        if (!slot.holder) return copy;
        const input = holder(slot.holder).value;
        for (const n of copy.nodes) for (const key of ["h", "slope", "interpolate"] as const) {
            const map = input[key];
            if (map && Object.hasOwn(map, n.id)) {
                const value = map[n.id];
                Object.assign(n, { [key]: Array.isArray(value) ? value.slice() : value });
            }
        }
        return copy;
    }
    const materialize = (slot: CurveSlot): ProfileCurve => translateCurve(shape(slot), offset(slot));

    function needsClosed(slot: CurveSlot): boolean {
        return !!users.get(source(slot).id)?.some(user => ofHolder(user).closed);
    }
    function needsOpen(slot: CurveSlot): boolean {
        return !!users.get(source(slot).id)?.some(user => user.kind === "centerline");
    }
    function canUse(from: CurveSlot, candidate: CurveSlot): boolean {
        return !candidate.holder && (!from.closed || candidate.value.closed) &&
            (from.holder?.kind !== "centerline" || !candidate.value.closed);
    }
    let allUsers: ReturnType<typeof geometryUsers> | undefined;
    function canUnlinkShape(slot: CurveSlot): boolean {
        return !!slot.holder && geometryReferenceCount(d, source(slot).id, allUsers ??= geometryUsers(d)) > 1;
    }
    function canUnlink(slot: CurveSlot): boolean {
        return !!slot.holder && (isHolderRef(slot.holder.value) || canUnlinkShape(slot));
    }
    function canUseHolder(from: CurveSlot, candidate: HolderSlot): boolean {
        if (!from.holder || from.holder.kind !== candidate.kind || from.holder.location.kind !== "geo" ||
            candidate.location.kind !== "geo" || !candidate.active) return false;
        for (let slot: HolderSlot | undefined = candidate; slot; slot = holderTarget(slot))
            if (slot.key === from.holder?.key) return false;
        return true;
    }
    let placements: Map<string, HolderSlot[]> | undefined;
    function holderPlacements(slot: HolderSlot): HolderSlot[] {
        if (!placements) {
            placements = new Map();
            for (const item of holders.values()) {
                const key = holder(item).key, items = placements.get(key);
                if (items) items.push(item);
                else placements.set(key, [item]);
            }
        }
        return placements.get(holder(slot).key)!;
    }
    function curvePlacements(id: string): HolderSlot[] {
        return (users.get(id) ?? []).flatMap(holderPlacements);
    }
    function parameterHolder(key: string): HolderSlot | undefined {
        if (!key.startsWith("geo:")) return;
        for (let i = key.lastIndexOf("."); i !== -1; i = key.lastIndexOf(".", i - 1)) {
            const slot = holders.get(key.slice(0, i));
            if (slot) return slot;
        }
    }
    function parameterKey(key: string, includeInactive = false): string {
        const slot = parameterHolder(key);
        return slot && (slot.active || includeInactive) ? holder(slot).key + key.slice(slot.key.length) : key;
    }
    function* references(): Generator<{ slot: HolderSlot; target: HolderSlot; }, void, unknown> {
        for (const slot of holders.values()) {
            const target = holderTarget(slot);
            if (target) yield { slot, target };
        }
    }
    return { slots, holders, holder, ofHolder, offset, source, shape, materialize, canUse, canUseHolder, canUnlink, canUnlinkShape, needsClosed, needsOpen,
        holderPlacements, curvePlacements, parameterHolder, parameterKey, references };
}