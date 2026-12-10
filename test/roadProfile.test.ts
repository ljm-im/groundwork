import assert from "node:assert/strict";
import { test } from "node:test";
import { objectIssues } from "../src/core/checks/issues.ts";
import { geoHolderSlots, geoPointSlots } from "../src/core/design/curveReferences.ts";
import { flattenPath, type Segment } from "../src/core/design/path.ts";
import { parseDesign, serializeDesign } from "../src/core/design/model.ts";
import { numberEdits } from "../src/core/design/numberEdit.ts";
import { parameters, resolveDesign } from "../src/core/design/parameters.ts";
import { type Curve, type Design, type Point } from "../src/core/design/v5.ts";
import { createGrid } from "../src/core/math/geometry.ts";
import { Project } from "../src/core/project.ts";
import { TerrainCache } from "../src/core/terrain/cache.ts";
import { applyLayer, evaluateLayer } from "../src/core/terrain/functions.ts";
import { generateTerrain, initialFields, layout } from "../src/core/terrain/terrain.ts";
import { triangulatedGround } from "../src/core/terrain/ground.ts";
import { gradeRoad, roadProfile } from "../src/core/terrain/roadProfile.ts";
import { hasMessage } from "./localization.ts";
import { addLayer, fixtureCurve, fixtureRoad, rect, syntheticDesign, terrainNode } from "./scenarios.ts";

function line(...points: Point[]): Curve {
    return { closed: false, nodes: points.map((p, i) => ({ id: String(i), mode: "corner", p })) };
}

function roadDesign(curve = line([0, 0], [4, 0])): Design {
    const design = syntheticDesign("ground");
    const centerline = fixtureCurve(design, { curve });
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
    const d = roadDesign(), road = fixtureRoad(d.elements[0].object), id = road.centerline.curve;
    const ground = terrainNode(d.geoNodes[0]).construction;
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
    const d = roadDesign(), { id, label } = d.elements[0], object = fixtureRoad(d.elements[0].object);
    d.elements[0] = { object, prompt: "", labelOffset: [0, 0], showLabel: true, label, id };
    object.centerline.offset = [0, 0];
    object.width = "{input:A}";
    terrainNode(d.geoNodes[0]).function = { type: "ground", value: "{element:road-1.width}" };
    const parsed = parseDesign(d), resolved = resolveDesign(parsed), width = d.inputs.A.value;
    assert.equal(fixtureRoad(resolved.elements[0].object).width, width);
    assert.deepEqual(resolved.geoNodes[0].function, { type: "ground", value: width });
    assert.equal(parsed.elements[0].prompt, undefined);
    const saved = serializeDesign(parsed), keys = Object.keys(JSON.parse(saved));
    assert.equal(keys[keys.indexOf("geoNodes") + 1], "elements");
    assert.deepEqual(JSON.parse(saved).elements[0], { id, label, object: { type: "road", centerline: { curve: object.centerline.curve }, width: "{input:A}" } });
    assert.equal(serializeDesign(parseDesign(saved)), saved);
    fixtureRoad(parsed.elements[0].object).centerline.offset = [2, -3];
    assert.deepEqual(fixtureRoad(resolveDesign(parsed).elements[0].object).centerline.nodes[0].p, [2, -3]);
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
    const d = roadDesign(), road = d.elements[0], centerline = fixtureRoad(road.object).centerline, geometry = d.geometry[centerline.curve];
    assert("curve" in geometry);
    geometry.curve = line([46, 0], [51, 0]);
    const project = new Project(d), profile = fixtureRoad(project.objects[0]);
    assert.equal(profile.startHeight, 4);
    assert.equal(profile.endHeight, undefined);
    assert.equal(profile.maxGrade, 0);
    const issues = objectIssues(project, { kind: "element", id: road.id });
    assert.deepEqual(issues.map(({ kind, location, point }) => ({ kind, location, point })), [{
        kind: "road-undefined-height", point: [48, 0], location: { kind: "element", id: road.id, index: 0, path: ["object", "centerline"] }
    }]);
    assert(!project.issues.some(issue => issue.location?.kind === "geometry" && issue.location.id === centerline.curve));
    assert.equal(roadProfile(line([0, 0], [3, 0]), 1, ([x]) => x % 2 === 0 ? x : undefined).maxGrade, undefined);
});

const base = { id: "base1", element: "road-1" };

test("Road bases resolve from their owner and reject authored terrain properties and strip references", () => {
    const d = roadDesign(), { id, label } = d.elements[0], object = fixtureRoad(d.elements[0].object);
    const old = parseDesign(serializeDesign(d));
    assert.deepEqual(old.geoNodes.map(node => node.id), ["G"]);
    assert(!new Project(old).objects[0].graded);
    d.geoNodes.push(base);
    for (const key of ["label", "showLabel", "labelOffset", "prompt", "field", "construction", "function", "fill", "outline", "extra"])
        assert.throws(() => parseDesign({ ...d, geoNodes: [d.geoNodes[0], { ...base, [key]: true }] }),
            new RegExp("geoNodes\\[1\\]\\." + key + " errors.elementBaseKeys"));
    assert.throws(() => parseDesign({ ...d, geoNodes: [d.geoNodes[0], { ...base, element: "missing" }] }),
        /geoNodes\[1\]\.element errors.missingElement/);
    assert.throws(() => parseDesign({ ...d, geoNodes: [...d.geoNodes, { ...base, id: "base2", disabled: true }] }),
        /geoNodes\[2\]\.element errors.duplicateRoadBase/);
    assert.throws(() => parseDesign({ ...d, geoNodes: [d.geoNodes[0], { ...base, disabled: false }] }), /geoNodes\[1\]\.disabled/);
    const ground = terrainNode(d.geoNodes[0]);
    assert.throws(() => parseDesign({ ...d, geoNodes: [{ ...ground, function: { type: "road", smoothing: 20 } }] }),
        /geoNodes\[0\]\.function\.type/);
    assert.throws(() => parseDesign({ ...d, geoNodes: [{ ...ground, construction: { type: "road" } }] }),
        /geoNodes\[0\]\.construction\.type/);
    for (const property of ["along", "within"]) {
        const strip = addLayer(d, "S", { type: "strip", along: "G", widths: [1, 1], [property]: base.id }, { type: "blend" });
        assert.throws(() => parseDesign({ ...d, geoNodes: [...d.geoNodes, strip] }), new RegExp("construction\\." + property));
    }

    object.centerline.offset = [2, -3];
    const resolved = resolveDesign(parseDesign(d)), road = fixtureRoad(resolved.elements[0].object);
    const placed = resolved.geoNodes[1];
    assert.deepEqual(placed, { id: base.id, label, field: "height",
        construction: { type: "road", centerline: road.centerline, width: 3, shoulder: 2 }, function: { type: "road", smoothing: 20 } });
    assert.deepEqual(road.centerline.nodes[0].p, [2, -3]);
    assert.deepEqual(geoHolderSlots(base, 1), []);
    assert.deepEqual(geoPointSlots(base, 1), []);
    assert(![...parameters(d).keys()].some(key => key.startsWith("geo:base1")));

    object.width = 6;
    object.shoulder = "{input:A} - 3";
    object.smoothing = "{element:road-1.shoulder} * 2";
    ground.function = { type: "ground", value: "{element:" + id + ".smoothing}" };
    d.geoNodes[1] = { ...base, disabled: true };
    const edited = resolveDesign(parseDesign(d));
    assert.deepEqual(edited.geoNodes[1].construction, { ...placed.construction, width: 6, shoulder: 4 });
    assert.deepEqual(edited.geoNodes[1].function, { type: "road", smoothing: 8 });
    assert.deepEqual(edited.geoNodes[0].function, { type: "ground", value: 8 });
    const change = numberEdits(d, edited).validate(["elements", 0, "object", "shoulder"], 9);
    assert.deepEqual(change.resolved, [
        { address: ["geoNodes", 0, "function", "value"], value: 18 },
        { address: ["elements", 0, "object", "shoulder"], value: 9 },
        { address: ["geoNodes", 1, "construction", "shoulder"], value: 9 },
        { address: ["elements", 0, "object", "smoothing"], value: 18 },
        { address: ["geoNodes", 1, "function", "smoothing"], value: 18 }
    ]);
    object.shoulder = 2;
    object.smoothing = 20;
    assert.deepEqual(JSON.parse(serializeDesign(d)).geoNodes[1], { ...base, disabled: true });
    assert.deepEqual(JSON.parse(serializeDesign(d)).elements[0].object, { type: "road", centerline: object.centerline, width: 6 });
    for (const key of ["shoulder", "smoothing"] as const) {
        object[key] = "0 - 1";
        assert.throws(() => parseDesign(d), new RegExp("object\\." + key + " errors.invalid"));
        object[key] = 0;
        assert.doesNotThrow(() => parseDesign(d));
    }
});

test("Smoothing integrates station segments including a shorter final interval", () => {
    const spine = (length: number): Segment[] => flattenPath(line([0, 0], [length, 0]), .125);
    const planar = ([x]: Point): number => 2 * x + 3;
    const { profile: plane } = gradeRoad(spine(3.5), 1, 4, planar);
    assert.deepEqual(plane, roadProfile(line([0, 0], [3.5, 0]), 1, planar));

    const { profile: short, groundProfile } = gradeRoad(spine(3.5), 1, 4, ([x]) => [0, 2, 0, 4][x] ?? 8);
    assert.deepEqual(groundProfile?.points.map(point => point[2]), [0, 2, 0, 4, 8]);
    assert.deepEqual(groundProfile?.points.map(point => point.slice(0, 2)), short?.points.map(point => point.slice(0, 2)));
    assert.equal(short?.points[2][2], 2.25);
    assert.equal(short?.points[3][2], 4.5);
    assert.deepEqual([short?.startHeight, short?.endHeight], [0, 8]);

    const wave = ([x]: Point): number => Math.sin(x * Math.PI / 4);
    const { profile: raw } = gradeRoad(spine(16), 1, 0, wave);
    const { profile: smoothed } = gradeRoad(spine(16), 1, 1, wave);
    const { profile: more } = gradeRoad(spine(16), 1, 4, wave);
    assert.deepEqual(raw, roadProfile(line([0, 0], [16, 0]), 1, wave));
    assert(raw!.maxGrade! > smoothed!.maxGrade! && smoothed!.maxGrade! > more!.maxGrade!);
    assert.deepEqual([more?.startHeight, more?.endHeight], [raw?.startHeight, raw?.endHeight]);
});

test("Road grading levels the cross slope, blends the shoulders and only writes within the capsule", () => {
    const d = roadDesign(line([-10, .5], [10, .5])), object = fixtureRoad(d.elements[0].object);
    object.width = 4;
    object.shoulder = 3;
    d.geoNodes.push(base);
    const resolved = resolveDesign(d), node = resolved.geoNodes[1], { grid, regions } = layout(resolved);
    const state = initialFields(resolved, grid), { values, defined } = state.fields.height;
    for (let k = 0; k < values.length; k++) values[k] = 8 + grid.point(k)[1];
    defined.fill(1);
    const region = regions.get(base.id)!, original = values.slice();
    const hole = grid.index(2.5, 1.5);
    defined[hole] = 0;
    const output = evaluateLayer(node, region, state);
    assert(output.road?.profile);
    assert(!output.cells.includes(hole));
    assert.deepEqual(region.shape.box, [-15, -4.5, 15, 5.5]);
    assert(region.shape.contains([-15, .5]) && !region.shape.contains([-15, .6]));
    assert(region.shape.boundary().flat().length > 0);
    applyLayer(output, node, state);
    assert.equal(defined[hole], 0);
    for (let k = 0; k < values.length; k++) if (!region.cells.includes(k)) assert.equal(values[k], original[k]);
    const at = (y: number): number => values[grid.index(.5, y)];
    for (let dy = -2; dy <= 2; dy++) assert.equal(at(.5 + dy), 8.5);
    assert(8.5 < at(3.5) && at(3.5) < at(4.5) && at(4.5) < at(5.5));
    assert.equal(at(5.5), 13.5);

    for (let k = 0; k < values.length; k++) values[k] = 8 + grid.point(k)[0] / 4;
    defined.fill(1);
    const plane = values.slice();
    applyLayer(evaluateLayer(node, region, state), node, state);
    for (const k of region.cells) if (Math.abs(grid.point(k)[0]) < 10) assert.equal(values[k], plane[k]);
});

test("Road checks report a missing input once and locate the largest change on the grid", () => {
    const d = roadDesign(line([46, 0], [51, 0]));
    const before = new Project(d);
    d.geoNodes.push(base);
    const project = new Project(d), road = project.objects[0];
    assert.deepEqual(project.terrain.fields, before.terrain.fields);
    assert.deepEqual(road, before.objects[0]);
    assert.deepEqual(project.terrain.roadProfiles.get(base.id), { missing: [48, 0] });
    const issues = objectIssues(project, { kind: "element", id: base.element });
    assert.deepEqual(issues.map(i => [i.kind, i.element, i.geoNode, i.point, i.location?.kind]), [
        ["road-base-undefined", base.element, base.id, [48, 0], "element"]
    ]);

    const working = roadDesign(line([-12, .5], [12, .5]));
    working.geoNodes.push(base, addLayer(working, "fill", rect(-2, -2, 3, 3), { type: "flat", amount: 1.25 }));
    const covered = new Project(working);
    assert(covered.objects[0].graded);
    assert(fixtureRoad(covered.objects[0]).points.every(([, , z]) => z === 4));
    const changed = objectIssues(covered, { kind: "element", id: base.element }).filter(i => i.kind === "road-surface-changed");
    assert.deepEqual(changed.map(i => [i.kind, i.element, i.geoNode, i.point, i.message.params?.value]), [
        ["road-surface-changed", base.element, base.id, [-1.5, 1.5], "1.3 m"]
    ]);
});

test("Roads are not reported as changed when triangulation samples across different grade segments", () => {
    const d = roadDesign(line([-7.8, -.3], [.25, .23], [4, 4]));
    const road = fixtureRoad(d.elements[0].object);
    road.smoothing = 0;
    d.geoNodes.push(addLayer(d, "terrace", rect(0, -10, 11, 10), { type: "flat", amount: 5 }), base);

    const { terrain, objects, issues } = new Project(d), ground = triangulatedGround(terrain);
    assert(fixtureRoad(objects[0]).points.some(([x, y, z]) => Math.abs(ground([x, y])! - z!) > .05));
    assert(!issues.some(i => i.kind === "road-surface-changed"));
});

test("A shoulder suppresses untreated height warnings from the road base", () => {
    const d = roadDesign(line([-8, .5], [8, .5]));
    d.geoNodes.push(addLayer(d, "terrace", rect(-10, 1, 10, 10), { type: "flat", amount: 5 }), base);
    const untreated = (): boolean => new Project(d).issues.some(i => i.kind === "untreated-height" && i.element === base.element);
    assert(!untreated());
    fixtureRoad(d.elements[0].object).shoulder = 0;
    assert(untreated());
});

test("Incremental road grading matches a full evaluation across geometry, parameters and enablement", () => {
    const d = roadDesign(line([-18, .5], [20, .5])), object = fixtureRoad(d.elements[0].object);
    const terrace = addLayer(d, "terrace", rect(-8, -6, 3, 6), { type: "flat", amount: 5 });
    d.geoNodes.push(terrace, base);
    const cache = new TerrainCache();
    const compare = (): void => {
        const incremental = cache.generate(d), full = generateTerrain(d);
        assert.deepEqual(incremental.fields, full.fields);
        assert.deepEqual(incremental.roadProfiles, full.roadProfiles);
        assert.deepEqual(incremental.shore, full.shore);
    };
    compare();
    assert(terrace.construction.type === "outline" && "curve" in terrace.construction.outlines[0]);
    terrace.construction.outlines[0].offset = [3, 2];
    compare();
    assert.deepEqual(cache.recomputed, ["terrace", base.id]);
    for (const [key, value] of [["width", 6], ["shoulder", 0], ["smoothing", 8]] as const) {
        object[key] = value;
        compare();
        assert.deepEqual(cache.recomputed, [base.id]);
    }
    d.geoNodes[2] = { ...base, disabled: true };
    compare();
    d.geoNodes[2] = base;
    compare();
    assert.deepEqual(cache.recomputed, [base.id]);
    d.elements[0].label = "新道路";
    compare();
    assert.deepEqual(cache.recomputed, []);
});