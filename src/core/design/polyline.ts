import { type Curve, type ProfileCurve, type ProfileNode, type NodeRecords, type NodeQuantity } from "./v5.ts";
import { nearest, smooth, stations, type Point } from "../math/geometry.ts";
import { flattenPath, neighbor, segmentTangent } from "./path.ts";

export function needsNodeValue(curve: Curve, index: number): boolean {
    return index === 0 || !curve.closed && index === curve.nodes.length - 1;
}

export function interpolates(node: ProfileNode, quantity: NodeQuantity): boolean {
    return node[quantity] === undefined || !!node.interpolate?.includes(quantity);
}

export function setNodeInterpolation(node: ProfileNode, quantity: NodeQuantity, enabled: boolean): void {
    const quantities = (node.interpolate ?? []).filter(key => key !== quantity);
    if (enabled) quantities.push(quantity);
    if (quantities.length) node.interpolate = quantities;
    else delete node.interpolate;
}

export function writeCurveProfile(records: NodeRecords, curve: ProfileCurve, quantities: readonly NodeQuantity[]): void {
    for (const q of quantities) records[q] = Object.fromEntries(curve.nodes.flatMap(n => n[q] === undefined ? [] : [[n.id, n[q]]]));
    const flags = curve.nodes.flatMap(n => n.interpolate?.length ? [[n.id, n.interpolate] as const] : []);
    if (flags.length) records.interpolate = Object.fromEntries(flags);
    else delete records.interpolate;
}

export const profileMix = (a: number, b: number, t: number): number => a + (b - a) * t;

const smoothJoinCosine = Math.cos(.5 * Math.PI / 180);

type Anchor<N> = { index: number; s: number; value: N };
type ProfileSpan<N> = { a: Anchor<N>; b: Anchor<N>; t: number };

type LineProfile<N> = {
    points: Point[];
    corners: Set<number>;
    station: (segment: number, t: number) => number;
    span: (s: number, ease?: boolean) => ProfileSpan<N> | undefined;
    nodeStation: (i: number) => number;
    stationOnSegment: (index: number, point: Point) => number;
    interpolate: <T>(s: number, ease: boolean, read: (a: Anchor<N>, b: Anchor<N>, t: number) => T) => T | undefined;
};

type NumericProfile = Omit<LineProfile<number>, "interpolate"> & {
    value: (s: number, ease?: boolean) => number;
    nodeValue: (index: number, ease: boolean) => number;
};

export function lineProfile<N extends number | string>(line: ProfileCurve<N>, tolerance: number, quantity: NodeQuantity = "h"): LineProfile<N> {
    // Keep at least eight samples per curved segment for stable terrain evaluation.
    const segments = flattenPath(line, tolerance, 3);
    const points = segments.length ? [segments[0].a, ...segments.map(e => e.b)] : line.nodes.map(v => v.p);
    const lengths = stations(points), total = lengths.at(-1) ?? 0;
    const starts = new Map<string | undefined, number>();
    for (const [i, edge] of segments.entries()) if (!starts.has(edge.from)) starts.set(edge.from, i);
    const corners = new Set<number>();
    for (const [i, node] of line.nodes.entries()) {
        const previous = neighbor(line, i, -1), vertex = starts.get(node.id);
        if (previous === undefined || vertex === undefined) continue;
        const [ix, iy] = segmentTangent(line, previous, "end"), [ox, oy] = segmentTangent(line, i, "start");
        const incoming = Math.hypot(ix, iy), outgoing = Math.hypot(ox, oy);
        if (incoming && outgoing && ix / incoming * (ox / outgoing) + iy / incoming * (oy / outgoing) < smoothJoinCosine)
            corners.add(vertex);
    }
    const nodeStation = (i: number): number => lengths[starts.get(line.nodes[i].id)!] ?? total;
    const anchors = line.nodes.flatMap((v, index) => interpolates(v, quantity) ? [] : [{ index, s: nodeStation(index), value: v[quantity]! }]);
    const station = (segment: number, t: number): number => lengths[segment] + t * (lengths[segment + 1] - lengths[segment]);
    const first = anchors[0], last = anchors.at(-1)!;
    const wraps = line.closed && anchors.length > 1;
    const before = wraps ? { ...last, s: last.s - total } : first;
    const after = wraps ? { ...first, s: first.s + total } : last;
    function interpolate<T>(s: number, ease: boolean, read: (a: Anchor<N>, b: Anchor<N>, t: number) => T): T | undefined {
        if (!anchors.length) return;
        let end = 0;
        while (end < anchors.length && !(anchors[end].s >= s)) end++;
        const b = end < anchors.length ? anchors[end] : after;
        const a = end > 0 ? anchors[end - 1] : before;
        const t = a === b ? 0 : (s - a.s) / (b.s - a.s || 1);
        return read(a, b, ease ? smooth(t) : t);
    }
    const spanValue = (a: Anchor<N>, b: Anchor<N>, t: number): ProfileSpan<N> => ({ a, b, t });
    const span = (s: number, ease = false): ProfileSpan<N> | undefined => interpolate(s, ease, spanValue);
    function stationOnSegment(index: number, point: Point): number {
        const a = starts.get(line.nodes[index].id)!, b = starts.get(line.nodes[index + 1]?.id) ?? segments.length;
        const hit = nearest(...point, points.slice(a, b + 1));
        return station(a + hit.segment, hit.t);
    }
    return { points, corners, station, span, nodeStation, stationOnSegment, interpolate };
}

export function numericProfile(line: ProfileCurve<number>, tolerance: number, quantity: NodeQuantity = "h"): NumericProfile {
    const { interpolate, ...profile } = lineProfile(line, tolerance, quantity);
    const value = (s: number, ease = false): number => interpolate(s, ease, (a, b, t) => a === b ? a.value : profileMix(a.value, b.value, t)) ?? 0;
    const nodeValue = (index: number, ease: boolean): number => interpolates(line.nodes[index], quantity)
        ? value(profile.nodeStation(index), ease) : line.nodes[index][quantity]!;
    return { ...profile, value, nodeValue };
}