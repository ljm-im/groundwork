import { clamp, type Point } from "./geometry.ts";

type Segment = {
    a: Point;
    b: Point;
};
export type IndexedSegment<T extends Segment> = {
    segment: T;
    order: number;
    dx: number;
    dy: number;
    denominator: number;
    length: number;
    padding: number;
    left: number;
    right: number;
    bottom: number;
    top: number;
};
type Metric<T extends Segment> = (x: number, y: number, entry: IndexedSegment<T>) => number;
type BucketRow<T extends Segment> = {
    columns: Map<number, IndexedSegment<T>[]>;
    entries: IndexedSegment<T>[];
};

export function segmentProjection(x: number, y: number, entry: IndexedSegment<Segment>): number {
    const { segment: { a }, dx, dy, denominator } = entry;
    return clamp(((x - a[0]) * dx + (y - a[1]) * dy) / denominator);
}

export function segmentSquaredDistance(x: number, y: number, entry: IndexedSegment<Segment>): number {
    const { segment: { a }, dx, dy } = entry;
    const t = segmentProjection(x, y, entry);
    const ax = a[0] + dx * t, ay = a[1] + dy * t;
    return (x - ax) ** 2 + (y - ay) ** 2;
}

type SegmentIndex<T extends Segment> = {
    forRow: (y: number, margin: number, visit: (entry: IndexedSegment<T>) => void) => void;
    withinRange: (x: number, y: number, near: number, far: number) => number;
    nearest: (x: number, y: number, limit?: number, metric?: Metric<T>) => IndexedSegment<T> | undefined;
    within: (x: number, y: number, limit: number) => boolean;
};

// Register the radius-expanded bounds so a query can read just its own bucket.
export function indexSegments<T extends Segment>(segments: readonly T[], radius: number): SegmentIndex<T> {
    const rows = new Map<number, BucketRow<T>>();
    const overflow: IndexedSegment<T>[] = [], empty: readonly IndexedSegment<T>[] = [];
    const bin = (value: number): number => Math.floor(value / radius);
    const entries = segments.map((segment, order): IndexedSegment<T> => {
        const { a, b } = segment, dx = b[0] - a[0], dy = b[1] - a[1];
        const padding = 8 * Number.EPSILON * Math.max(1, radius, Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1]));
        const reach = radius + padding;
        return { segment, order, dx, dy, denominator: dx * dx + dy * dy || 1, length: Math.hypot(dx, dy), padding,
            left: Math.min(a[0], b[0]) - reach, right: Math.max(a[0], b[0]) + reach,
            bottom: Math.min(a[1], b[1]) - reach, top: Math.max(a[1], b[1]) + reach };
    });

    for (const entry of entries) {
        const left = bin(entry.left), right = bin(entry.right), bottom = bin(entry.bottom), top = bin(entry.top);
        // Keep very long edges and grids with unrepresentable bucket coordinates sparse.
        if (![left, right, bottom, top].every(Number.isSafeInteger) || (right - left + 1) * (top - bottom + 1) > 256) {
            overflow.push(entry);
            continue;
        }
        for (let j = bottom; j <= top; j++) {
            let row = rows.get(j);
            if (!row) rows.set(j, row = { columns: new Map(), entries: [] });
            row.entries.push(entry);
            for (let i = left; i <= right; i++) {
                const bucket = row.columns.get(i);
                if (bucket) bucket.push(entry);
                else row.columns.set(i, [entry]);
            }
        }
    }

    function find(x: number, y: number, limit: number, metric: Metric<T>, firstMatch: boolean): IndexedSegment<T> | undefined {
        const i = bin(x), j = bin(y), local = rows.get(j)?.columns.get(i);
        let hit: IndexedSegment<T> | undefined, best = limit;
        const fallback = Number.isSafeInteger(i) && Number.isSafeInteger(j) ? overflow : entries;
        let candidates: readonly IndexedSegment<T>[] = local ?? empty;
        for (let pass = 0; pass < 2; pass++, candidates = fallback) {
            for (let k = 0; k < candidates.length; k++) {
                const edge = candidates[k], d = metric(x, y, edge);
                if (d < best || d === best && d < Infinity && (!hit || edge.order < hit.order)) {
                    if (firstMatch) return edge;
                    best = d;
                    hit = edge;
                }
            }
        }
        return hit;
    }

    function withinRange(x: number, y: number, near: number, far: number): number {
        const i = bin(x), j = bin(y);
        let candidates: readonly IndexedSegment<T>[] = rows.get(j)?.columns.get(i) ?? empty;
        const fallback = Number.isSafeInteger(i) && Number.isSafeInteger(j) ? overflow : entries;
        let match = 0;
        for (let pass = 0; pass < 2; pass++, candidates = fallback) {
            for (let k = 0; k < candidates.length; k++) {
                const edge = candidates[k];
                if (x < edge.left || x > edge.right || y < edge.bottom || y > edge.top) continue;
                const d = segmentSquaredDistance(x, y, edge);
                if (d <= near && d < Infinity) return 1;
                if (d <= far && d < Infinity) match = 2;
            }
        }
        return match;
    }

    const seen = new Set<number>();
    function forRow(y: number, margin: number, visit: (entry: IndexedSegment<T>) => void): void {
        const bottom = bin(y - margin), top = bin(y + margin);
        if (!Number.isSafeInteger(bottom) || !Number.isSafeInteger(top)) {
            for (const edge of entries) visit(edge);
            return;
        }
        if (bottom === top) {
            for (const edge of rows.get(bottom)?.entries ?? empty) visit(edge);
        }
        else {
            seen.clear();
            function visitRow(row: BucketRow<T> | undefined): void {
                for (const edge of row?.entries ?? empty) {
                    if (seen.has(edge.order)) continue;
                    seen.add(edge.order);
                    visit(edge);
                }
            }
            if (top - bottom + 1 <= rows.size) {
                for (let j = bottom; j <= top; j++) visitRow(rows.get(j));
            }
            else for (const [j, row] of rows) {
                if (j >= bottom && j <= top) visitRow(row);
            }
        }
        for (const edge of overflow) visit(edge);
    }

    return {
        forRow, withinRange,
        nearest: (x: number, y: number, limit = radius * radius, metric: Metric<T> = segmentSquaredDistance) => find(x, y, limit, metric, false),
        within: (x: number, y: number, limit: number) => !!find(x, y, limit, segmentSquaredDistance, true)
    };
}