import assert from "node:assert/strict";
import { test } from "node:test";
import { directionRay, indexSnapTargets, projectToRay, squareCorner, type SnapLine, type SnapPoint } from "../src/core/edit/snapping.ts";
import { type Point } from "../src/core/math/geometry.ts";

const point = (x: number, y: number, group = "points", index = 0): SnapPoint => ({ point: [x, y], group, index });
const line = (a: Point, b: Point, group = "line"): SnapLine => ({ a, b, group });
const target: Point = [10, 10];

test("Snapping prefers a nearby node, then a curve, then independent alignment guides", () => {
    const a = point(11, 34), b = point(36, 13), c = point(14, 11), near = line([0, 11], [40, 11]);
    const snap = indexSnapTargets([a, b, c], [near], 1);
    assert.deepEqual(snap(target, 1), { point: c.point, snapped: true, guides: [{ kind: "point", point: c.point }] });
    const edges = indexSnapTargets([a, b], [near], 1);
    assert.deepEqual(edges(target, 1), { point: [10, 11], snapped: true });
    const exclude = { group: near.group };
    assert.deepEqual(edges(target, 1, { exclude }), { point: target });
    assert.deepEqual(edges(target, 1, { alignmentPoints: [a.point, b.point], exclude }), {
        point: [11, 13], snapped: true, guides: [
            { kind: "align", from: a.point, to: [11, 13] },
            { kind: "align", from: b.point, to: [11, 13] }
        ]
    });
});

test("An explicitly related point aligns an axis without collapsing a curve segment", () => {
    const at = point(13, 15, "curve", 1), moving = point(6, 8, "curve", 0);
    const snap = indexSnapTargets([at, moving], [line([0, 10], [40, 10], "curve")], 1);
    const exclude = { group: "curve", indices: [0, 1] };
    assert.deepEqual(snap(target, 1, { alignmentPoints: [at.point], exclude }), {
        point: [13, 10], snapped: true, guides: [{ kind: "align", from: at.point, to: [13, 10] }]
    });
    assert.deepEqual(snap([12, 15], 1, { alignmentPoints: [at.point], exclude }), { point: [12, 15], snapped: true,
        guides: [{ kind: "align", from: at.point, to: [12, 15] }] });
});

test("Direction constraints project to the closest of eight directions or a square corner", () => {
    const origin: Point = [0, 0], pointer: Point = [21, 19], ray = directionRay(origin, pointer);
    assert.deepEqual(projectToRay(ray, pointer), [20, 20]);
    assert.deepEqual(projectToRay(directionRay(origin, [-8, 2]), [-8, 2]), [-8, 0]);
    assert.deepEqual(projectToRay(directionRay(origin, [2, -8]), [2, -8]), [0, -8]);
    assert.deepEqual(squareCorner([3, 2], [-1, 12]), [-7, 12]);
});

test("A fixed snap index measures the threshold in current screen pixels", () => {
    const c = point(15, 10), snap = indexSnapTargets([c], [], 1);
    assert.equal(snap(target, 1).guides?.[0].kind, "point");
    assert.deepEqual(snap(target, 2), { point: target });
    assert.equal(snap(target, 2, { alignmentPoints: [c.point] }).guides?.[0].kind, "align");
    const edge = indexSnapTargets([], [line([0, 40], [60, 40])], 1);
    assert.deepEqual(edge(target, .1).point, [10, 40]);
    assert.deepEqual(edge(target, 1).point, target);
});

const alignmentPoints: Point[] = [[0, 10], [20, 0]];

test("An alignment intersection captures both axes within twelve pixels", () => {
    const [a, b] = alignmentPoints, snap = indexSnapTargets([], [], 1);
    assert.deepEqual(snap([28, 10], 1, { alignmentPoints }), {
        point: [20, 10], snapped: true, guides: [
            { kind: "align", from: b, to: [20, 10] },
            { kind: "align", from: a, to: [20, 10] }
        ]
    });
    assert.deepEqual(snap([27, 17], 1, { alignmentPoints }).point, [20, 10]);
    assert.deepEqual(snap([29, 19], 1, { alignmentPoints }), { point: [29, 19] });
    assert.deepEqual(snap([32, 10], 1, { alignmentPoints }), {
        point: [32, 10], snapped: true, guides: [{ kind: "align", from: a, to: [32, 10] }]
    });
});

test("Alignment intersections favor the closest candidate and keep input order on ties", () => {
    const [a, b] = alignmentPoints, snap = indexSnapTargets([], [], 1);
    assert.deepEqual(snap([10.5, 5], 1, { alignmentPoints }).point, [20, 10]);
    assert.deepEqual(snap([10, 5], 1, { alignmentPoints }), {
        point: [0, 0], snapped: true, guides: [
            { kind: "align", from: a, to: [0, 0] },
            { kind: "align", from: b, to: [0, 0] }
        ]
    });
});

test("An excluded point blocks intersection snapping and allows independent alignment", () => {
    const [a] = alignmentPoints, blocked = point(20, 10);
    const snap = indexSnapTargets([blocked], [], 1);
    const options = { alignmentPoints, exclude: { group: blocked.group, indices: [blocked.index] } };
    assert.deepEqual(snap([24, 13], 1, options), {
        point: [24, 10], snapped: true, guides: [{ kind: "align", from: a, to: [24, 10] }]
    });
    assert.deepEqual(snap([27, 17], 1, options), { point: [27, 17] });
    assert.deepEqual(snap([30, 16], 1, options), { point: [30, 16] });
});

test("An intersection cannot coincide with an alignment point", () => {
    const snap = indexSnapTargets([], [], 1);
    assert.deepEqual(snap([22, 17], 1, { alignmentPoints: [[15, 10]] }), { point: [22, 17] });
    assert.deepEqual(snap([27, 17], 1, { alignmentPoints: [...alignmentPoints, [20, 10]] }), { point: [27, 17] });
});

test("Line snapping takes priority over an alignment intersection", () => {
    const snap = indexSnapTargets([], [line([20, 18], [34, 18])], 1);
    assert.deepEqual(snap([27, 17], 1, { alignmentPoints }), { point: [27, 18], snapped: true });
});