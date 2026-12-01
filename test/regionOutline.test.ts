import assert from "node:assert/strict";
import { test } from "node:test";
import { makeShape, rasterRegion, trace, type RegionShape } from "../src/core/design/regions.ts";
import { shapePath } from "../src/core/edit/paths.ts";
import { bounds, createGrid, type Point } from "../src/core/math/geometry.ts";
import { regionOutline, tracePaths } from "../src/render/regionOutline.ts";

const tolerance = 1 / 8, step = tolerance / Math.SQRT2;
let index = 0;
const circle = shapePath("circle", [0, 0], [9, 0], () => String(index++));
const source = makeShape({ id: "A", label: "A", field: "height", construction: { type: "outline", outlines: [circle] },
    function: { type: "flat", amount: 1 } }, new Map(), tolerance);

function strip(range = false): RegionShape {
    return makeShape({ id: "B", label: "B", field: "height", function: { type: "blend" }, construction: {
        type: "strip", of: ["A"], widths: [2, 3], ...(range && { range: { from: "0", to: "1" } })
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