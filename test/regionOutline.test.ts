import assert from "node:assert/strict";
import { test } from "node:test";
import { makeShape, rasterRegion, trace, type RegionShape } from "../src/core/design/regions.ts";
import { shapePath } from "../src/core/edit/paths.ts";
import { bounds, createGrid, type Point } from "../src/core/math/geometry.ts";
import { type Strip } from "../src/core/design/v5.ts";
import { regionOutline, tracePaths } from "../src/render/regionOutline.ts";
import { resolvedRect } from "./scenarios.ts";

const tolerance = 1 / 8, step = tolerance / Math.SQRT2;
let index = 0;
const circle = shapePath("circle", [0, 0], [9, 0], () => String(index++));
const source = makeShape({ id: "A", label: "A", field: "height", construction: { type: "outline", outlines: [circle] },
    function: { type: "flat", amount: 1 } }, new Map(), tolerance);

function strip(range = false): RegionShape {
    return makeShape({ id: "B", label: "B", field: "height", function: { type: "blend" }, construction: {
        type: "strip", along: "A", ...(range && { outline: 0, range: { from: "0", to: "1" } }), widths: [2, 3]
    } }, new Map([["A", source]]), tolerance);
}

test("A traced circular strip has two rings and a partial strip has one", () => {
    for (const [partial, count] of [[false, 2], [true, 1]] as const) {
        const paths = tracePaths(strip(partial).boundary().flat(), step);
        assert.equal(paths.length, count);
        assert(paths.every(path => path.closed));
    }
    const ring = tracePaths([{ a: [1, 0], b: [0, 0] }, { a: [0, 1], b: [1, 0] }, { a: [0, 0], b: [step / 1500, 1] }], step);
    assert.equal(ring.length, 1);
    assert(ring[0].closed);
});

test("A strip follows all rings, a hole or a ranged part clipped by another region", () => {
    const outside = resolvedRect(-20, -20, 20, 20).outlines[0], hole = resolvedRect(-8, -8, 8, 8).outlines[0];
    const flat = { type: "flat", amount: 1 } as const;
    const upper = makeShape({ id: "A", label: "A", field: "height", function: flat,
        construction: { type: "outline", outlines: [outside, hole] } }, new Map(), tolerance);
    const lower = makeShape({ id: "B", label: "B", field: "height", function: flat,
        construction: resolvedRect(6, -2, 10, 10) }, new Map(), tolerance);
    const shapes = new Map([["B", lower], ["A", upper]]);
    const band = (source: Partial<Strip<number>> = {}): RegionShape =>
        makeShape({ id: "S", label: "S", field: "height", function: { type: "split" },
            construction: { type: "strip", along: "A", widths: [1, 2], ...source } }, shapes, tolerance);
    const all = band(), inner = band({ outline: 1 }), part = band({ outline: 1, range: { from: "1", to: "2" } });
    assert(all.contains([19.5, 0]) && all.contains([-7.5, 0]));
    assert(!inner.contains([19.5, 0]) && inner.contains([-7.5, 0]));
    assert(part.contains([7.5, 0]) && !part.contains([-7.5, 0]) && !part.contains([6.1, 8.5]));

    const limited = band({ outline: 1, within: "B" }), both = band({ outline: 1, range: { from: "1", to: "2" }, within: "B" });
    assert(limited.contains([6.1, 8.5]) && !both.contains([6.1, 8.5]));
    assert(both.contains([7.5, 0]) && !both.contains([7.5, -2.5]));
    assert(both.contains([8.5, -2.5]) && !both.contains([8.5, -4]));
    assert.deepEqual(both.spine?.map(({ a, b }) => [a, b]), [[[8, -2], [8, 8]]]);
});

test("The rendered strip reaches beyond the sample grid and clipped traces are stroke-only", t => {
    const shape = strip(), grid = createGrid({ xMin: -14, xMax: 0, yMin: -14, yMax: 14, step: 1 });
    const region = rasterRegion(grid, shape), descriptor = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
    assert(region.cells.length);
    class CanvasPath {
        points: Point[] = [];
        rings = 0;
        moveTo(x: number, y: number): void {
            this.points.push([x, y]);
        }
        lineTo(x: number, y: number): void {
            this.points.push([x, y]);
        }
        closePath(): void {
            this.rings++;
        }
    }
    Object.defineProperty(globalThis, "Path2D", { configurable: true, value: CanvasPath });
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, "Path2D", descriptor);
        else Reflect.deleteProperty(globalThis, "Path2D");
    });
    const rendered = regionOutline(region, grid.step);
    assert.equal(regionOutline(region, grid.step), rendered);
    assert(rendered.closed);
    const outline = rendered.path as unknown as CanvasPath;
    const actual = bounds(outline.points), expected = bounds(shape.boundary().flatMap(edges => edges.flatMap(edge => [edge.a, edge.b])));
    assert(actual[2] > grid.xMax);
    assert(actual.every((value, i) => Math.abs(value - expected[i]) < step / 1000));
    assert.equal(outline.rings, 2);

    const boundary = (): import("../src/core/design/path.ts").Segment[][] => trace(shape, tolerance, [-15, -15, 0, 15]);
    const clipped = regionOutline({ ...region, shape: { ...shape, boundary } }, grid.step);
    assert(!clipped.closed);
    assert((clipped.path as unknown as CanvasPath).points.length);
});