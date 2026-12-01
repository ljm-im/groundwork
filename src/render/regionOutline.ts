import { type Point } from "../core/design/v5.ts";
import { type Segment } from "../core/design/path.ts";
import { type Region } from "../core/design/regions.ts";

type Vertex = {
    point: Point;
    edges: number[];
};

export function tracePaths(segments: readonly Segment[], step: number): { points: Point[]; closed: boolean; }[] {
    if (!segments.length) return [];
    const tolerance = step / 1000, size = step / 2, [x0, y0] = segments[0].a;
    const buckets = new Map<number, Map<number, Vertex[]>>();
    function vertex(point: Point): Vertex {
        const x = point[0] - x0, y = point[1] - y0;
        for (let j = Math.round((y - tolerance) / size); j <= Math.round((y + tolerance) / size); j++) {
            const row = buckets.get(j);
            if (!row) continue;
            for (let i = Math.round((x - tolerance) / size); i <= Math.round((x + tolerance) / size); i++) {
                const match = row.get(i)?.find(({ point: p }) => (p[0] - point[0]) ** 2 + (p[1] - point[1]) ** 2 <= tolerance ** 2);
                if (match) return match;
            }
        }
        const i = Math.round(x / size), j = Math.round(y / size), next: Vertex = { point, edges: [] };
        let row = buckets.get(j);
        if (!row) buckets.set(j, row = new Map());
        let bucket = row.get(i);
        if (!bucket) row.set(i, bucket = []);
        bucket.push(next);
        return next;
    }
    const edges = segments.map(({ a, b }, index) => {
        const start = vertex(a), end = vertex(b);
        start.edges.push(index);
        end.edges.push(index);
        return [start, end] as const;
    });
    const used = new Uint8Array(edges.length), paths: { points: Point[]; closed: boolean }[] = [];
    function walk(start: Vertex, edge: number): void {
        const points = [start.point];
        let at = start;
        while (edge >= 0) {
            used[edge] = 1;
            const [a, b] = edges[edge];
            at = at === a ? b : a;
            if (at === start) break;
            points.push(at.point);
            edge = at.edges.find(next => !used[next]) ?? -1;
        }
        paths.push({ points, closed: at === start });
    }
    // Start open chains at their ends so each is stroked continuously.
    edges.forEach(([a, b], i) => {
        if (!used[i] && (a.edges.length === 1 || b.edges.length === 1)) walk(a.edges.length === 1 ? a : b, i);
    });
    edges.forEach(([a], i) => {
        if (!used[i]) walk(a, i);
    });
    return paths;
}

const outlines = new WeakMap<Region, { path: Path2D; closed: boolean }>();

export function regionOutline(region: Region, spacing: number): { path: Path2D; closed: boolean; } {
    const cached = outlines.get(region);
    if (cached) return cached;
    const path = new Path2D(), edges = region.shape.boundary();
    let closed = true;
    if (region.shape.cross) {
        const paths = tracePaths(edges.flat(), spacing / (8 * Math.SQRT2));
        for (const ring of paths) {
            path.moveTo(...ring.points[0]);
            for (let i = 1; i < ring.points.length; i++) path.lineTo(...ring.points[i]);
            if (ring.closed) path.closePath();
            else closed = false;
        }
    }
    else for (const outline of edges) {
        if (!outline.length) continue;
        path.moveTo(...outline[0].a);
        for (const { b } of outline) path.lineTo(...b);
        path.closePath();
    }
    const result = { path, closed };
    outlines.set(region, result);
    return result;
}