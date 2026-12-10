import assert from "node:assert/strict";
import { test } from "node:test";
import { objectIssues } from "../src/core/checks/issues.ts";
import { curveGraph, geometrySlot } from "../src/core/design/curveReferences.ts";
import { parseDesign, serializeDesign } from "../src/core/design/model.ts";
import { numberEdits } from "../src/core/design/numberEdit.ts";
import { resolveDesign } from "../src/core/design/parameters.ts";
import { findElementBase, type CurveHolder, type Design, type Point } from "../src/core/design/v5.ts";
import { createBuilding } from "../src/core/edit/geoNodes.ts";
import { History } from "../src/core/edit/history.ts";
import { copySelectionGroup } from "../src/core/edit/selectionCopy.ts";
import { planSelectionRemoval } from "../src/core/edit/selectionRemoval.ts";
import { Project } from "../src/core/project.ts";
import { TerrainCache } from "../src/core/terrain/cache.ts";
import { triangulatedGround } from "../src/core/terrain/ground.ts";
import { generateTerrain } from "../src/core/terrain/terrain.ts";
import { addLayer, fixtureCurve, rect, syntheticDesign, terrainNode } from "./scenarios.ts";

const base = { id: "base1", element: "building-1" };
const selection = { kind: "element" as const, id: base.element };

function buildingDesign(hole = false): Design {
    const d: Design = syntheticDesign("ground");
    const outline = (a: number, b: number): CurveHolder => {
        const holder = fixtureCurve(d, rect(a, a, b, b).outlines[0]);
        assert("curve" in holder);
        return holder;
    };
    const outlines = [outline(-8.5, 8.5)];
    if (hole) outlines.push(outline(-4, 4));
    d.elements.push({ id: base.element, label: "建筑 1", object: { type: "building", outlines, floor: 12 } });
    d.geometry.origin = { label: "坡面圆心", point: [-40, 0] };
    const center = { point: "origin" };
    d.geoNodes.push(addLayer(d, "slope", rect(-40, -40, 40, 40), {
        type: "slope", kind: "radial", lines: [], center, radius: 0, value: 0, rate: .25
    }), base);
    return d;
}

test("A building resolves closed curve placements, required floor and default dimensions", () => {
    const d = buildingDesign(), object = d.elements[0].object;
    assert.equal(object.type, "building");
    assert.throws(() => parseDesign({ ...d, elements: [{ ...d.elements[0], object: { ...object, floor: undefined } }] }), /object\.floor/);
    assert.throws(() => parseDesign({ ...d, elements: [{ ...d.elements[0], object: { ...object, outlines: [] } }] }), /object\.outlines/);
    assert.throws(() => parseDesign({ ...d, elements: [{ ...d.elements[0], object: { ...object, outlines: [{ ref: "{geo:G.construction.outlines.0}" }] } }] }),
        /errors.buildingOutlineReference/);
    const id = object.outlines[0].curve, source = d.geometry[id];
    assert("curve" in source);
    assert.throws(() => parseDesign({ ...d, geometry: { ...d.geometry, [id]: { ...source, curve: { ...source.curve, closed: false } } } }),
        /errors.expectedClosedCurve/);
    const graph = curveGraph(d), own = geometrySlot(d, base.element, 0)!, other = geometrySlot(d, "G", 0)!;
    assert(!graph.canUseHolder(own, other.holder!));
    assert(!graph.canUseHolder(other, own.holder!));
    assert.throws(() => parseDesign({ ...d, geoNodes: [...d.geoNodes, { ...base, id: "base2", disabled: true }] }), /errors.duplicateBuildingBase/);
    for (const property of ["along", "within"]) {
        const strip = addLayer(d, "S", { type: "strip", along: "G", widths: [1, 1], [property]: base.id }, { type: "blend" });
        assert.throws(() => parseDesign({ ...d, geoNodes: [...d.geoNodes, strip] }), new RegExp("construction\\." + property));
    }
    assert.throws(() => parseDesign({ ...d, elements: [{ ...d.elements[0], object: { ...object, height: 0 } }] }), /object\.height/);
    assert.throws(() => parseDesign({ ...d, elements: [{ ...d.elements[0], object: { ...object, apron: "-1" } }] }), /object\.apron/);

    object.outlines[0].offset = [1, 2];
    object.floor = "{input:A} - 4";
    object.height = 6;
    object.apron = 2;
    const ground = terrainNode(d.geoNodes[0]);
    ground.function = { type: "ground", value: "{element:building-1.floor}" };
    const parsed = parseDesign(d), placed = resolveDesign(parsed), building = placed.elements[0].object;
    assert.equal(building.type, "building");
    assert.equal(building.height, 6);
    assert.deepEqual(building.outlines[0].nodes[0].p, [-7.5, -6.5]);
    assert.deepEqual(placed.geoNodes.at(-1), { id: base.id, label: "建筑 1", field: "height",
        construction: { type: "building", outlines: building.outlines, apron: 2 }, function: { type: "building", floor: 3 } });
    assert.deepEqual(placed.geoNodes[0].function, { type: "ground", value: 3 });
    assert.deepEqual(numberEdits(parsed, placed).validate(["elements", 0, "object", "floor"], 9).resolved, [
        { address: ["geoNodes", 0, "function", "value"], value: 9 },
        { address: ["elements", 0, "object", "floor"], value: 9 },
        { address: ["geoNodes", 2, "function", "floor"], value: 9 }
    ]);
    assert.deepEqual(JSON.parse(serializeDesign(parsed)).elements[0].object, { type: "building", outlines: object.outlines, floor: object.floor });
});

test("Building grading only writes its footprint and apron and measures cut and fill against the input", () => {
    const d = buildingDesign(), before = generateTerrain({ ...d, geoNodes: d.geoNodes.slice(0, -1) }), project = new Project(d);
    const { terrain, objects: [building] } = project, { grid } = terrain, grade = terrain.buildingGrades.get(base.id)!;
    assert.equal(building.type, "building");
    assert.equal(building.area, 17 * 17);
    const original = before.fields.height.values, graded = terrain.fields.height.values, region = terrain.regions.get(base.id)!;
    const footprint = new Set(grade.footprint.indices), cells = new Set(region.cells);
    assert(footprint.size > 0 && footprint.size < cells.size);
    for (const k of footprint) assert.equal(graded[k], 12);
    for (let k = 0; k < grid.size; k++) if (!cells.has(k)) assert.equal(graded[k], original[k]);
    const cut = original[grid.index(7.5, 8.5)] - 12, fill = 12 - original[grid.index(-8.5, .5)];
    assert.deepEqual([grade.maxCut, grade.maxFill], [cut, fill]);
    assert.deepEqual([building.maxCut, building.maxFill], [cut, fill]);

    const at = (x: number): number => grid.index(x, .5);
    assert.equal(graded[at(10.5)], original[at(10.5)]);
    assert(graded[at(8.5)] < graded[at(9.5)] && graded[at(9.5)] < graded[at(10.5)]);
    assert.equal(graded[at(9.5)], Math.fround((12 + original[at(9.5)]) / 2));
    assert(region.shape.boundary().flat().length > 0);

    const ring = new Project(buildingDesign(true));
    assert(ring.objects[0].type === "building");
    assert.equal(ring.objects[0].area, 17 * 17 - 8 * 8);
    const hole = grid.index(.5, .5);
    assert.equal(ring.terrain.fields.height.values[hole], original[hole]);
    assert(!ring.terrain.regions.get(base.id)!.shape.contains([.5, .5]));
    assert(ring.terrain.regions.get(base.id)!.shape.contains([3.5, .5]));
});

test("Building issues refer to the base and select the owning building", () => {
    const d = buildingDesign(), object = d.elements[0].object;
    assert.equal(object.type, "building");
    const outside = new Project(d);
    object.outlines[0].offset = [80, 0];
    outside.update();
    const issues = (): ReturnType<typeof objectIssues> => objectIssues(outside, selection);
    const missing = issues().find(i => i.kind === "building-base-undefined")!;
    assert.deepEqual([missing.geoNode, missing.element, missing.location?.kind], [base.id, base.element, "element"]);
    assert(outside.terrain.regions.get(base.id)!.shape.contains(missing.point));
    assert(!outside.objects[0].graded);

    object.outlines[0].offset = [40, 0];
    outside.update();
    const mixed = outside.terrain.buildingGrades.get(base.id)!;
    assert(mixed.footprint.indices.length > 0);
    assert(mixed.missing);

    object.outlines[0].offset = [0, 0];
    object.apron = 0;
    object.floor = 7;
    outside.update();
    assert(issues().some(i => i.kind === "untreated-height" && i.element === base.element && i.geoNode === base.id));
    object.apron = 2;
    outside.update();
    assert(!issues().some(i => i.kind === "untreated-height"));
    d.geoNodes.push(addLayer(d, "fill", rect(-1, -1, 1, 1), { type: "flat", amount: 1.25 }));
    outside.update();
    const changed = issues().find(i => i.kind === "building-floor-changed")!;
    assert.deepEqual([changed.point, changed.geoNode, changed.element, changed.message.params?.value],
        [[-.5, .5], base.id, base.element, "1.3 m"]);
});

test("The building cache matches a full evaluation and ignores name and height edits", () => {
    const d = buildingDesign(), object = d.elements[0].object;
    assert.equal(object.type, "building");
    const cache = new TerrainCache();
    const compare = (expected: string[]): void => {
        const incremental = cache.generate(d), full = generateTerrain(d);
        assert.deepEqual(incremental.fields, full.fields);
        assert.deepEqual(incremental.shore, full.shore);
        assert.deepEqual(incremental.buildingGrades, full.buildingGrades);
        assert.deepEqual(cache.recomputed, expected);
    };
    compare(["G", "slope", base.id]);
    object.outlines[0].offset = [2, -3] as Point;
    compare([base.id]);
    object.floor = 10;
    compare([base.id]);
    object.apron = 3;
    compare([base.id]);
    d.geoNodes[2] = { ...base, disabled: true };
    compare([]);
    d.geoNodes[2] = base;
    compare([base.id]);
    const slope = terrainNode(d.geoNodes[1]).function;
    assert.equal(slope.type, "slope");
    slope.rate = .15;
    compare(["slope", base.id]);
    d.elements[0].label = "新建筑";
    object.height = 8;
    compare([]);
});

test("Creating, copying and deleting a building keep its base in the same edit", () => {
    const d = buildingDesign();
    d.elements = [];
    d.geoNodes.pop();
    const history = new History(d);
    const path = rect(-9, -16, 4, -7).outlines[0].curve, ground = triangulatedGround(new Project(d).terrain);
    const name = (n: number): string => "建筑 " + n;
    const geometryName = (_kind: string, n: number): string => "曲线 " + n;
    const building = createBuilding(d, path, ground, name, geometryName);
    assert.equal(building.object.type, "building");
    assert.equal(building.object.floor, Number(ground([-2.5, -11.5])!.toFixed(1)));
    const base = findElementBase(d, building.id)!;
    assert.equal(d.geoNodes.at(-1), base);
    assert(history.record(d));
    assert.deepEqual(history.step(false)?.elements, []);
    assert.equal(history.peek(true)?.geoNodes.length, 3);

    const paths = [[{ kind: "element", id: building.id }]] as const;
    const copies = copySelectionGroup(d, curveGraph(d), paths, label => label + " 副本", geometryName);
    assert.equal(copies.length, 1);
    const copyBase = findElementBase(d, copies[0][0].id);
    assert.equal(d.geoNodes.at(-2), base);
    assert.equal(d.geoNodes.at(-1), copyBase);
    planSelectionRemoval(d, curveGraph(d), [...paths, ...copies]).perform!(d);
    assert.equal(d.elements.length, 0);
    assert.equal(d.geoNodes.length, 2);

    const fallback = createBuilding(d, path, point => point === path.nodes[0].p ? 1.24 : undefined, name, geometryName);
    assert(fallback.object.type === "building" && fallback.object.floor === 1.2);
    const zero = createBuilding(d, path, () => undefined, name, geometryName);
    assert(zero.object.type === "building" && zero.object.floor === 0);
});