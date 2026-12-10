import { curveGraph, curveSlotName, geoHolderSlots, geoPointSlots, geometryAt, geometryReferenceCount, geometryUsers, isHolderRef, pointSource, samePointSource, type GeometryHolderSlot, type HolderSlot } from "../design/curveReferences.ts";
import { type Address } from "../design/address.ts";
import { MessageError, message, qualifiedName, sequence, type Message } from "../message.ts";
import { quotedLocation, type Location } from "../design/problems.ts";
import { findElementBase, isElementBase, type Design, type Element, type GeoFunction, type GeoNode, type TerrainNode, type ClosedCurve, type Curve, type CurveHolder, type Point, type PointHolder, type Strip } from "../design/v5.ts";
import { declarationLabel, defaultInputRange, heightId, isBuiltin } from "../design/defaults.ts";
import { displayReading } from "../design/display.ts";
import { fieldPrecision, fieldSettings } from "../design/defaults.ts";
import { constructionCenter } from "../design/regions.ts";
import { type Ground } from "../terrain/ground.ts";
import { canWrite, fillFunctionParameters, functionTable, stripWidths } from "../design/functionTable.ts";
import { parameters, parameterUsers, readAt, referenceSlots, slotName, writeAt, type Slot } from "../design/parameters.ts";

type IndexedName = (index: number) => string;
export type GeometryName = (kind: "point" | "curve", index: number) => string;

export function nextName(used: Iterable<string>, name: IndexedName): string {
    const taken = new Set(used);
    let i = 1, candidate = name(i);
    while (taken.has(candidate)) candidate = name(++i);
    return candidate;
}

export function nextId(used: Iterable<string>, prefix: string): string {
    return nextName(used, index => prefix + index);
}

export function nextSectionId(used: Iterable<string>): string {
    const ids = new Set(used);
    return [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find(id => !ids.has(id)) ?? nextId(ids, "S");
}

export function nodeIds(d: Design) {
    const used = new Set(Object.values(d.geometry).flatMap(item => "curve" in item ? item.curve.nodes.map(v => v.id) : []));
    let i = 1;
    return () => {
        while (used.has("p" + i)) i++;
        return "p" + i++;
    };
}

export const tenth = (value: number | undefined): number => Math.round((value ?? 0) * 10) / 10;

function insert<N extends GeoNode>(d: Design, node: N, above?: string): N {
    const index = d.geoNodes.findIndex(n => n.id === above);
    d.geoNodes.splice(index < 0 ? d.geoNodes.length : index + 1, 0, node);
    return node;
}
export const terrainIds = (d: Design): string[] => [...d.geoNodes, ...d.elements].map(item => item.id);
const geoId = (d: Design): string => nextId(terrainIds(d), "geo-");

function identity(d: Design, name: IndexedName): { id: string; label: string; } {
    const ordinaryIds = [...d.geoNodes.filter(n => !isElementBase(n)), ...d.elements].map(n => n.id);
    const number = Number(nextId(ordinaryIds, "geo-").slice(4));
    return { id: geoId(d), label: name(number) };
}
export function createOutline(d: Design, path: ClosedCurve, name: IndexedName, geometryName: GeometryName, above?: string): TerrainNode {
    return insert(d, { ...identity(d, name), field: heightId, construction: { type: "outline", outlines: [{ curve: addGeometry(d, { curve: path }, geometryName) }] },
        function: defaultFunction(d, "flat", geometryName) }, above);
}
export type StripSource = Pick<Strip, "along" | "outline" | "range" | "within">;

export function stripConstruction({ along, outline, range, within }: StripSource): Strip<number> {
    return { type: "strip", along, ...(outline !== undefined && { outline }), ...(range && { range }),
        ...(within !== undefined && { within }), widths: stripWidths(within !== undefined).map(p => Number(p.default)) as [number, number] };
}
export function stripRange(points: readonly string[]): Strip["range"] {
    if (points.length !== 2 || points[0] === points[1]) return;
    return { from: points[0], to: points[1] };
}
export function createStrip(d: Design, source: StripSource, name: IndexedName): TerrainNode {
    const construction = stripConstruction(source);
    return insert(d, { ...identity(d, name), field: heightId, construction,
        function: { type: source.within === undefined ? "blend" : "split" } }, source.along);
}
export function setStripSource(n: TerrainNode, source: StripSource): void {
    if (n.construction.type === "strip") n.construction = { ...stripConstruction(source), widths: n.construction.widths };
}
export function mapEditReferences(formula: string, mapKey: (key: string) => string): string {
    return formula.replace(/\{([^{}]+)\}/g, (_text, key: string) => "{" + mapKey(key) + "}");
}

export function retargetCopiedReferences(formula: string, from: string, to: string, remap: (key: string, next: string) => string): string {
    return mapEditReferences(formula, key => key === from || key.startsWith(from + ".") ? remap(key, to + key.slice(from.length)) : key);
}

export function copyGeo(d: Design, original: TerrainNode, name: (label: string) => string, geometryName: GeometryName): TerrainNode {
    const copy = structuredClone(original);
    copy.id = geoId(d);
    copy.label = name(copy.label);

    const from = "geo:" + original.id, to = "geo:" + copy.id, graph = curveGraph(d);
    const slots = parameters(d, undefined, graph, true);
    const inside = (at: Location | undefined): boolean => at?.kind === "geo" && at.id === original.id;
    const holders = geoHolderSlots(copy, d.geoNodes.length);
    for (const holder of holders) if (isHolderRef(holder.value))
        holder.value.ref = retargetCopiedReferences(holder.value.ref, from, to, (key, next) =>
            inside(graph.holders.get(key)?.location) ? next : key);
    copyHeldGeometry(d, [
        ...holders.flatMap(({ value }) => isHolderRef(value) ? [] : [value]),
        ...geoPointSlots(copy, d.geoNodes.length).map(slot => slot.value)
    ], inside, geometryName);
    for (const slot of slots.values()) if (slot.owner === "geo" && slot.id === original.id) {
        const { path } = slot.location, value = readAt(copy, path);
        if (typeof value === "string") writeAt(copy, path, retargetCopiedReferences(value, from, to, (key, next) =>
            inside((slots.get(key) ?? graph.parameterHolder(key))?.location) ? next : key));
    }
    return insert(d, copy, original.id);
}
export function enableGeo(n: GeoNode, enabled: boolean): void {
    if (enabled) delete n.disabled;
    else n.disabled = true;
}
export function createBuilding(d: Design, path: ClosedCurve, ground: Ground, name: IndexedName, geometryName: GeometryName): Element {
    const id = nextId(terrainIds(d), "building-"), label = nextName(d.elements.map(element => element.label), name);
    const center = constructionCenter({ type: "outline", outlines: [path] }, d.grid.step);
    const height = ground(center) ?? ground(path.nodes[0].p) ?? 0;
    const precision = fieldPrecision(fieldSettings(d.fields, heightId)), rounded = Math.round(height / precision) * precision;
    const floor = Number.isFinite(rounded) ? Number(displayReading(rounded, precision)) : height;
    const curve = addGeometry(d, { curve: path }, geometryName);
    const building: Element = { id, label, object: { type: "building", outlines: [{ curve }], floor } };
    d.elements.push(building);
    setElementGrading(d, id, true);
    return building;
}

export function setElementGrading(d: Design, id: string, enabled: boolean): void {
    const base = findElementBase(d, id);
    if (base) enableGeo(base, enabled);
    else if (enabled && d.elements.some(element => element.id === id))
        d.geoNodes.push({ id: nextId(terrainIds(d), "base"), element: id });
}

export function removeElements(d: Design, ids: ReadonlySet<string>): void {
    d.elements = d.elements.filter(element => !ids.has(element.id));
    d.geoNodes = d.geoNodes.filter(n => !isElementBase(n) || !ids.has(n.element));
}

export function reorderGeo(d: Design, id: string, index: number): void {
    const stack = d.geoNodes.filter(n => n.id !== id);
    stack.splice(index, 0, d.geoNodes.find(n => n.id === id)!);
    const order = new Map(stack.flatMap((n, i) => isElementBase(n) ? [] : [[n.id, { index: i, label: n.label }] as const]));
    for (const [i, n] of stack.entries()) {
        if (isElementBase(n) || n.construction.type !== "strip") continue;
        const c = n.construction, along = order.get(c.along), within = c.within === undefined ? undefined : order.get(c.within);
        if ((along?.index ?? -1) >= i || (within?.index ?? -1) >= i) throw new MessageError("errors.stripOrder");
        if (along && within && within.index > along.index) throw new MessageError(message("errors.withinAbove",
            { within: quotedLocation(within.label), along: quotedLocation(along.label) }));
    }
    d.geoNodes = stack;
}
type StripNode = TerrainNode & { construction: Strip };

export function stripUsers(d: Design, id: string): StripNode[] {
    return d.geoNodes.filter((n): n is StripNode => !isElementBase(n) && n.construction.type === "strip" && (n.construction.along === id || n.construction.within === id));
}
export function outlineUsers(d: Design, owner: string, index: number): StripNode[] {
    return stripUsers(d, owner).filter(({ construction: c }) => c.along === owner && c.outline === index);
}
export function isLastInitializer(d: Design, id: string): boolean {
    return removesLastInitializer(d, new Set([id]));
}

export function removesLastInitializer(d: Design, ids: ReadonlySet<string>): boolean {
    const initializers = d.geoNodes.filter(n => !isElementBase(n) && functionTable[n.function.type].initial);
    return !!initializers.length && initializers.every(n => ids.has(n.id));
}

export const requiredInitializer = "errors.requiredInitializer" as const;

export function deleteGeo(d: Design, id: string): true | undefined {
    if (!d.geoNodes.some(n => n.id === id && !isElementBase(n))) return;
    if (isLastInitializer(d, id)) throw new MessageError(requiredInitializer);
    requireUnused(removalUses(d, "geo", id));
    d.geoNodes = d.geoNodes.filter(n => n.id !== id);
    return true;
}
export function rangeUsers(d: Design, owner: string, index: number, nodes: readonly string[]): StripNode[] {
    return outlineUsers(d, owner, index).filter(({ construction: { range } }) =>
        range && (nodes.includes(range.from) || nodes.includes(range.to)));
}

export type RemovalUse = { kind: "parameter"; slot: Slot } | { kind: "curve"; slot: HolderSlot } |
    { kind: "geometry"; slot: GeometryHolderSlot } |
    { kind: "strip"; node: TerrainNode; property: "inspector.stripAlong" | "inspector.stripWithin" } |
    { kind: "output"; node: TerrainNode };

export function curveRemovalUses(d: Design, matches: (slot: HolderSlot) => boolean): RemovalUse[] {
    return [...curveGraph(d).references()].flatMap(({ slot, target }) =>
        matches(target) && !matches(slot) ? [{ kind: "curve" as const, slot }] : []);
}

export function parameterRemovalUses(d: Design, match: (location: Location) => boolean): RemovalUse[] {
    return [...curveRemovalUses(d, slot => match(slot.location)), ...parameterUsers(d, match).map(slot => ({ kind: "parameter" as const, slot }))];
}

export function removalUses(d: Design, kind: "geo" | "input" | "field" | "geometry" | "mark" | "element", id: string): RemovalUse[] {
    if (kind === "geometry") return (geometryUsers(d).get(id) ?? []).map(slot => ({ kind, slot }));
    const uses: RemovalUse[] = referenceSlots(d, kind, id)
        .map(slot => ({ kind: "parameter", slot }));
    if (kind === "geo") uses.push(...curveRemovalUses(d, slot => slot.location.kind === "geo" && slot.location.id === id));
    if (kind === "geo") return [...uses, ...stripUsers(d, id).map((node): RemovalUse => ({
        kind: "strip", node, property: node.construction.along === id ? "inspector.stripAlong" : "inspector.stripWithin"
    }))];
    if (kind === "field") return [...uses, ...d.geoNodes.flatMap(node => !isElementBase(node) && node.field === id ? [{ kind: "output" as const, node }] : [])];
    return uses;
}

export function removalUseName(use: RemovalUse): Message {
    if (use.kind === "parameter") return slotName(use.slot);
    if (use.kind === "curve" || use.kind === "geometry") {
        const { slot } = use;
        if (slot.location.kind === "element" && slot.label) return qualifiedName(quotedLocation(slot.name), slot.label);
        return quotedLocation(curveSlotName(slot));
    }
    return quotedLocation(use.node.label, message(use.kind === "strip" ? use.property : "common.outputTo"));
}

export function requireUnused(uses: RemovalUse[]): void {
    if (uses.length) throw new MessageError(message("errors.referenced", { uses: sequence(uses.map(removalUseName), "\n") }));
}

export function removeDeclaration(d: Design, kind: "input" | "field" | "geometry", id: string): void {
    const table = kind === "input" ? d.inputs : kind === "field" ? d.fields : d.geometry;
    if (kind !== "geometry" && isBuiltin(kind, id)) throw new MessageError(message(kind === "field" ? "errors.builtinField" : "errors.builtinInput", { name: declarationLabel(d, kind, id)! }));
    requireUnused(removalUses(d, kind, id));
    if (kind === "geometry") {
        if (!d.geometry[id].independent) throw new MessageError("errors.independentGeometry");
        setGeometryIndependent(d, id, false);
    }
    else delete table[id];
}
export function addInput(d: Design, name: IndexedName, value = 0): string {
    const id = nextId(Object.keys(d.inputs), "v");
    d.inputs[id] = { label: name(Number(id.slice(1))), value, range: defaultInputRange(id) };
    return id;
}
export function addField(d: Design, name: IndexedName): string {
    const id = nextId(Object.keys(d.fields), "field");
    d.fields[id] = { label: name(Number(id.slice(5))) };
    return id;
}

export function addGeometry(d: Design, shape: { point: Point } | { curve: Curve }, name: GeometryName, independent = false): string {
    const kind = "point" in shape ? "point" : "curve";
    const id = nextId(Object.keys(d.geometry), kind + "-");
    const label = nextName(Object.values(d.geometry).map(item => item.label), index => name(kind, index));
    d.geometry[id] = { ...shape, label, ...(independent && { independent: true as const }) };
    return id;
}

export function copyGeometry(d: Design, id: string, name: GeometryName, independent = false): string {
    const item = geometryAt(d, id)!;
    return addGeometry(d, "point" in item ? { point: structuredClone(item.point) } : { curve: structuredClone(item.curve) }, name, independent);
}

export function copyHeldGeometry(d: Design, holders: (PointHolder | CurveHolder)[], inside: (location: Location) => boolean, name: GeometryName,
    group?: ReturnType<typeof curveGraph>): void {
    const users = geometryUsers(d), copies = new Map<string, string>();
    for (const holder of holders) {
        if ("node" in holder && !group) continue;
        const id = "point" in holder ? holder.point : holder.curve;
        if (geometryAt(d, id)?.independent || !users.get(id)?.every(user => inside(user.location)) ||
            group?.curvePlacements(id).some(placement => !inside(placement.location))) continue;
        const copy = copies.get(id) ?? copyGeometry(d, id, name);
        copies.set(id, copy);
    }
    for (const holder of holders) {
        const copy = copies.get("point" in holder ? holder.point : holder.curve);
        if (copy === undefined) continue;
        if ("point" in holder) holder.point = copy;
        else holder.curve = copy;
    }
}

export function setGeometryIndependent(d: Design, id: string, independent: boolean): void {
    const item = geometryAt(d, id)!;
    if (independent) item.independent = true;
    else delete item.independent;
}

export function removeUnusedGeometry(before: Design, after: Design): void {
    const oldUsers = geometryUsers(before), remaining = geometryUsers(after);
    for (const id of Object.keys(before.geometry))
        if (geometryReferenceCount(before, id, oldUsers) > 0 && geometryReferenceCount(after, id, remaining) === 0)
            delete after.geometry[id];
}

export function holdPoint(d: Design, point: Point, name: GeometryName): Extract<PointHolder, { point: string }> {
    return { point: addGeometry(d, { point }, name) };
}

export function canUnlinkPoint(d: Design, holder: PointHolder, users = geometryUsers(d)): boolean {
    return "node" in holder || geometryReferenceCount(d, holder.point, users) > 1;
}

export function pointMenuReference(d: Design, id: string, users = geometryUsers(d)): PointHolder {
    const first = users.get(id)?.[0]?.value;
    return { point: id, ...(first?.offset?.some(Boolean) && { offset: [...first.offset] }) };
}

export function setPointReference(d: Design, path: Address, name: GeometryName, target?: PointHolder): void {
    const current = readAt(d, path) as PointHolder;
    if (!target) {
        if (!canUnlinkPoint(d, current)) return;
        const point = holdPoint(d, [...pointSource(d, current)], name);
        writeAt(d, path, { ...point, ...(current.offset && { offset: current.offset }) });
        return;
    }
    if (samePointSource(current, target)) return;
    pointSource(d, target);
    writeAt(d, path, structuredClone(target));
}

export function allowedFunctions(n: TerrainNode): GeoFunction["type"][] {
    return (Object.keys(functionTable) as (keyof typeof functionTable)[]).filter((type): type is GeoFunction["type"] => {
        const spec = functionTable[type];
        return type !== "road" && type !== "building" && (!spec.construction || n.construction.type === spec.construction) && canWrite(type, n.field);
    });
}

export function defaultFunction(d: Design, type: GeoFunction["type"], name: GeometryName, geometry: { shore?: ClosedCurve; center?: Point; slope?: "path" | "radial"; id?: string } = {}): GeoFunction {
    let f;
    if (type === "coast") {
        if (!geometry.shore || !geometry.center) throw Error("Missing shore or harbor center");
        f = { type, shore: { curve: addGeometry(d, { curve: geometry.shore }, name) }, harbor: { center: holdPoint(d, geometry.center, name) } };
    }
    else if (type === "slope") {
        if (!geometry.center) throw Error("Missing slope center");
        f = { type, kind: geometry.slope ?? "path", center: holdPoint(d, geometry.center, name), lines: [] };
    }
    else f = { type };
    if (type === "erosion" && !geometry.id) throw Error("Erosion requires a terrain element ID");
    return fillFunctionParameters(f as GeoFunction, [], geometry.id);
}