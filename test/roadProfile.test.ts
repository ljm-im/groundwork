import assert from "node:assert/strict";
import { test } from "node:test";
import { objectIssues } from "../src/core/checks/issues.ts";
import { parseDesign, serializeDesign } from "../src/core/design/model.ts";
import { resolveDesign } from "../src/core/design/parameters.ts";
import { type Curve, type Design, type Point } from "../src/core/design/v5.ts";
import { createGrid } from "../src/core/math/geometry.ts";
import { Project } from "../src/core/project.ts";
import { triangulatedGround } from "../src/core/terrain/ground.ts";
import { roadProfile } from "../src/core/terrain/roadProfile.ts";
import { hasMessage } from "./localization.ts";
import { fixtureCurve, syntheticDesign } from "./scenarios.ts";

function line(...points: Point[]): Curve {
    return { closed: false, nodes: points.map((p, i) => ({ id: String(i), mode: "corner", p })) };
}

function roadDesign(): Design {
    const design = syntheticDesign("ground");
    const centerline = fixtureCurve(design, { curve: line([0, 0], [4, 0]) });
    assert("curve" in centerline);
    design.elements.push({ id: "road-1", label: "道路 1", object: { type: "road", centerline, width: 3 } });
    return design;
}

test("Roads have a required list and share their ID namespace with landforms", () => {
    const d = roadDesign(), { elements, ...old } = d;
    assert.throws(() => parseDesign(old), hasMessage("errors.missingList", { name: { key: "objects.title" } }));
    d.geoNodes[0].id = elements[0].id;
    assert.throws(() => parseDesign(d), /elements\[0\]\.id errors.missingOrDuplicate/);
});

test("A road centerline only accepts an open curve and its own offset", () => {
    const d = roadDesign(), road = d.elements[0].object, id = road.centerline.curve;
    const ground = d.geoNodes[0].construction;
    assert(ground.type === "outline");
    const outline = ground.outlines[0];
    assert("curve" in outline);
    assert.throws(() => parseDesign({ ...d, geometry: { ...d.geometry, [id]: d.geometry[outline.curve] } }),
        hasMessage("errors.centerlineOpen"));
    assert.throws(() => parseDesign({ ...d, geometry: { ...d.geometry, [id]: { label: "点", point: [0, 0] } } }),
        hasMessage("errors.centerlineOpen"));
    Object.assign(road, { centerline: { ref: "{geo:G.construction.outlines.0}" } });
    assert.throws(() => parseDesign(d), hasMessage("errors.centerlineReference"));
    for (const width of [0, -1, "0 - 2"]) {
        Object.assign(road, { centerline: { curve: id }, width });
        assert.throws(() => parseDesign(d), /elements\[0\]\.object\.width errors.invalid/);
    }
});

test("Road width is an authored parameter and road defaults serialize in design order", () => {
    const d = roadDesign(), { id, label, object } = d.elements[0];
    d.elements[0] = { object, prompt: "", labelOffset: [0, 0], showLabel: true, label, id };
    object.centerline.offset = [0, 0];
    object.width = "{input:A}";
    d.geoNodes[0].function = { type: "ground", value: "{element:road-1.width}" };
    const parsed = parseDesign(d), resolved = resolveDesign(parsed), width = d.inputs.A.value;
    assert.equal(resolved.elements[0].object.width, width);
    assert.deepEqual(resolved.geoNodes[0].function, { type: "ground", value: width });
    assert.equal(parsed.elements[0].prompt, undefined);
    const saved = serializeDesign(parsed), keys = Object.keys(JSON.parse(saved));
    assert.equal(keys[keys.indexOf("geoNodes") + 1], "elements");
    assert.deepEqual(JSON.parse(saved).elements[0], { id, label, object: { type: "road", centerline: { curve: object.centerline.curve }, width: "{input:A}" } });
    assert.equal(serializeDesign(parseDesign(saved)), saved);
    parsed.elements[0].object.centerline.offset = [2, -3];
    assert.deepEqual(resolveDesign(parsed).elements[0].object.centerline.nodes[0].p, [2, -3]);
    assert.deepEqual(object.centerline.offset, [0, 0]);
});

test("Road stations sample a triangulated plane at the grid spacing and include the endpoint", () => {
    const terrain = new Project(syntheticDesign("ground")).terrain;
    const grid = createGrid({ xMin: 0, xMax: 6, yMin: 0, yMax: 6, step: 1 });
    const values = Float32Array.from({ length: grid.size }, (_, i) => {
        const [x, y] = grid.point(i);
        return 2 * x + 3 * y;
    });
    const ground = triangulatedGround({ ...terrain, grid, fields: { height: { values, defined: new Uint8Array(grid.size).fill(1) } } });
    const from: Point = [1, 2], to: Point = [4.5, 2];
    assert.deepEqual(roadProfile(line(from, to), 1, ground), {
        length: 3.5, points: [[1, 2, 8], [2, 2, 10], [3, 2, 12], [4, 2, 14], [4.5, 2, 15]],
        startHeight: 8, endHeight: 15, maxGrade: 2
    });
    assert.equal(roadProfile(line(from, [4, 2]), 1, ground).points.length, 4);
    assert.equal(roadProfile(line(from, from), 1, ground).maxGrade, undefined);
});

test("Road warnings identify the first station without ground and grades skip gaps", () => {
    const d = roadDesign(), road = d.elements[0], geometry = d.geometry[road.object.centerline.curve];
    assert("curve" in geometry);
    geometry.curve = line([46, 0], [51, 0]);
    const project = new Project(d), profile = project.objects[0];
    assert.equal(profile.startHeight, 4);
    assert.equal(profile.endHeight, undefined);
    assert.equal(profile.maxGrade, 0);
    const issues = objectIssues(project, { kind: "element", id: road.id });
    assert.deepEqual(issues.map(({ kind, location, point }) => ({ kind, location, point })), [{
        kind: "road-undefined-height", point: [48, 0], location: { kind: "element", id: road.id, index: 0, path: ["object", "centerline"] }
    }]);
    assert(!project.issues.some(issue => issue.location?.kind === "geometry" && issue.location.id === road.object.centerline.curve));
    assert.equal(roadProfile(line([0, 0], [3, 0]), 1, ([x]) => x % 2 === 0 ? x : undefined).maxGrade, undefined);
});