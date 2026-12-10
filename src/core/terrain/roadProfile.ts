import { flattenPath, type Segment } from "../design/path.ts";
import { type Curve, type Point } from "../design/v5.ts";
import { mixPoint, stations } from "../math/geometry.ts";
import { type Ground } from "./ground.ts";

import { type RoadGrade, type RoadProfile } from "../design/results.ts";

export function spineStations(spine: readonly Segment[]): Float64Array {
    return stations([spine[0].a, ...spine.map(segment => segment.b)]);
}

function roadSamples(spine: readonly Segment[], step: number): { length: number; positions: Point[]; distances: number[] } {
    const along = spineStations(spine), length = along.at(-1)!;
    const positions: Point[] = [], distances: number[] = [];
    let segment = 0;
    function sample(s: number): void {
        while (s > along[segment + 1]) segment++;
        const span = along[segment + 1] - along[segment], { a, b } = spine[segment];
        positions.push(s === length ? spine.at(-1)!.b : mixPoint(a, b, span ? (s - along[segment]) / span : 0));
        distances.push(s);
    }
    sample(0);
    for (let i = 1; i * step < length - 1e-9; i++) sample(i * step);
    if (length > 0) sample(length);
    return { length, positions, distances };
}

function summarize<Z extends number | undefined>({ length, positions, distances }: ReturnType<typeof roadSamples>, heights: Z[]): RoadProfile<Z> {
    let maxGrade: number | undefined;
    const points = positions.map(([x, y], i): [number, number, Z] => {
        const z = heights[i], previous = heights[i - 1];
        if (i && z !== undefined && previous !== undefined)
            maxGrade = Math.max(maxGrade ?? 0, Math.abs(z - previous) / (distances[i] - distances[i - 1]));
        return [x, y, z];
    });
    return { length, points, startHeight: heights[0], endHeight: heights.at(-1)!, maxGrade };
}

export function roadProfile(centerline: Curve, step: number, ground: Ground): RoadProfile {
    const samples = roadSamples(flattenPath(centerline, step / 8), step);
    return summarize(samples, samples.positions.map(ground));
}

function mix(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function windowAverage(distances: number[], heights: number[], width: number): number[] {
    if (!width) return heights;
    // Accumulate the integral of each full segment once, including the final short segment.
    const length = distances.at(-1)!, integrals = [0];
    for (let i = 1; i < heights.length; i++)
        integrals.push(integrals[i - 1] + (heights[i - 1] + heights[i]) / 2 * (distances[i] - distances[i - 1]));
    let left = 0, right = 0;
    function heightAt(i: number, s: number): number {
        return mix(heights[i], heights[i + 1], (s - distances[i]) / (distances[i + 1] - distances[i]));
    }
    return heights.map((z, i) => {
        const s = distances[i], half = Math.min(width / 2, s, length - s);
        const lo = s - half, hi = s + half;
        if (lo === hi) return z;
        while (distances[left + 1] < lo) left++;
        while (distances[right + 1] < hi) right++;
        if (left === right) return (heightAt(left, lo) + heightAt(right, hi)) / 2;
        const start = (heightAt(left, lo) + heights[left + 1]) / 2 * (distances[left + 1] - lo);
        const end = (heights[right] + heightAt(right, hi)) / 2 * (hi - distances[right]);
        return (start + (integrals[right] - integrals[left + 1]) + end) / (hi - lo);
    });
}

export function gradeRoad(spine: readonly Segment[], step: number, smoothing: number, ground: Ground): RoadGrade {
    const samples = roadSamples(spine, step), heights: number[] = [];
    for (const point of samples.positions) {
        const height = ground(point);
        if (height === undefined) return { missing: point };
        heights.push(height);
    }
    const groundProfile = summarize(samples, heights);
    return { profile: smoothing ? summarize(samples, windowAverage(samples.distances, heights, smoothing)) : groundProfile, groundProfile };
}

export function roadHeightAt({ length, points }: RoadProfile<number>, step: number, s: number): number {
    if (s >= length) return points.at(-1)![2];
    const i = Math.min(Math.floor(s / step), points.length - 2);
    const start = i * step, end = i + 2 === points.length ? length : (i + 1) * step;
    return mix(points[i][2], points[i + 1][2], (s - start) / (end - start));
}