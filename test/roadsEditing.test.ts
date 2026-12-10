import "../configs/register-svelte.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { newGeometryName } from "../src/app/state/defaultNames.ts";
import { curveGraph } from "../src/core/design/curveReferences.ts";
import { parseDesign } from "../src/core/design/model.ts";
import { findElementBase, type Design, type Point } from "../src/core/design/v5.ts";
import { addGeometry, removalUseName, removalUses, removeUnusedGeometry, setElementGrading } from "../src/core/edit/geoNodes.ts";
import { holderLayer, placementSelection, validSelection, validSelectionGroup, type SelectionPath } from "../src/core/edit/selection.ts";
import { copySelectionGroup } from "../src/core/edit/selectionCopy.ts";
import { planSelectionRemoval } from "../src/core/edit/selectionRemoval.ts";
import { bounds, type Box } from "../src/core/math/geometry.ts";
import { Project } from "../src/core/project.ts";
import { nextMapHit, ProjectMap } from "../src/render/map.ts";
import { testProjectModel, testTerrainClient } from "./computeFixture.ts";
import { renderMessage } from "./localization.ts";
import { fixtureRoad, terrainNode, openCurve, syntheticDesign } from "./scenarios.ts";

function roads(): { design: Design; owned: string; shared: string; independent: string; paths: SelectionPath[] } {
    const design = syntheticDesign();
    const line = openCurve([{ p: [-23, -8] }, { p: [-5, -8] }], "corner");
    const owned = addGeometry(design, { curve: line }, newGeometryName);
    const shared = addGeometry(design, { curve: line }, newGeometryName);
    const independent = addGeometry(design, { curve: line }, newGeometryName, true);
    for (const [i, curve] of [owned, shared, shared, independent].entries())
        design.elements.push({ id: "road-" + (i + 1), label: "道路 " + (i + 1), object: { type: "road", width: 4, centerline: { curve } } });
    const paths: SelectionPath[] = design.elements.map(({ id }) => [{ kind: "element", id }]);
    return { design, owned, shared, independent, paths };
}

test("Road copies retarget numeric references and keep shared or independent centerlines", () => {
    const { design, owned, shared, independent, paths } = roads();
    fixtureRoad(design.elements[0].object).width = "{element:road-1.width}";
    const copies = copySelectionGroup(design, curveGraph(design), paths, name => name + " 副本", newGeometryName);
    assert.deepEqual(design.elements.map(({ id }) => id), ["road-1", "road-5", "road-2", "road-6", "road-3", "road-7", "road-4", "road-8"]);
    assert.equal(copies.length, 4);
    assert.notEqual(fixtureRoad(design.elements[1].object).centerline.curve, owned);
    const copiedCurve = design.geometry[fixtureRoad(design.elements[1].object).centerline.curve];
    assert("curve" in copiedCurve && "curve" in design.geometry[owned]);
    assert.deepEqual(copiedCurve.curve, design.geometry[owned].curve);
    assert.equal(fixtureRoad(design.elements[1].object).width, "{element:road-5.width}");
    assert.equal(fixtureRoad(design.elements[3].object).centerline.curve, shared);
    assert.equal(fixtureRoad(design.elements[5].object).centerline.curve, shared);
    assert.equal(fixtureRoad(design.elements[7].object).centerline.curve, independent);
});

test("Road removal honors width references and only prunes unused private geometry", () => {
    const { design, owned, shared, independent, paths } = roads();
    const geometryUses = removalUses(design, "geometry", owned);
    assert.equal(geometryUses.length, 1);
    const use = geometryUses[0];
    assert(use.kind === "geometry");
    assert.equal(renderMessage(removalUseName(use)), "“道路 1”.中心线");
    terrainNode(design.geoNodes[0]).function = { type: "ground", value: "{element:road-1.width}" };
    const blocked = planSelectionRemoval(design, curveGraph(design), [paths[0]]);
    assert.equal(blocked.uses.length, 1);
    assert.equal(blocked.perform, undefined);

    const draft = structuredClone(design);
    terrainNode(draft.geoNodes[0]).function = { type: "ground", value: 4 };
    planSelectionRemoval(draft, curveGraph(draft), [paths[0], paths[1], paths[3]]).perform!(draft);
    removeUnusedGeometry(design, draft);
    assert.equal(draft.geometry[owned], undefined);
    assert(draft.geometry[shared]);
    assert(draft.geometry[independent]);
    assert.deepEqual(parseDesign(draft).elements.map(({ id }) => id), ["road-3"]);
});

test("Road bases stay at their stack positions, copy and delete with roads, and restore as road selections", () => {
    const { design, paths } = roads();
    const [first, second] = design.elements;
    design.elements[3].id = "base1";
    setElementGrading(design, first.id, true);
    setElementGrading(design, second.id, true);
    const a = findElementBase(design, first.id)!, b = findElementBase(design, second.id)!;
    assert.equal(a.id, "base2");
    assert.deepEqual(design.geoNodes.slice(-2), [a, b]);
    setElementGrading(design, second.id, false);
    assert.equal(b.disabled, true);
    setElementGrading(design, second.id, true);
    assert(!Object.hasOwn(b, "disabled"));
    setElementGrading(design, second.id, false);

    const graph = curveGraph(design), stale: SelectionPath = [{ kind: "geoNode", id: b.id }];
    assert.deepEqual(validSelection(design, graph, stale), paths[1]);
    assert.deepEqual(validSelectionGroup(design, graph, [paths[0], stale]), paths.slice(0, 2));
    assert.deepEqual(copySelectionGroup(design, graph, [stale], name => name, newGeometryName), []);

    const copies = copySelectionGroup(design, graph, paths.slice(0, 2), name => name + " 副本", newGeometryName);
    const aCopy = findElementBase(design, copies[0][0].id)!, bCopy = findElementBase(design, copies[1][0].id)!;
    assert.deepEqual(design.geoNodes.slice(-4), [a, aCopy, b, bCopy]);
    assert.equal(aCopy.disabled, undefined);
    assert.equal(bCopy.disabled, true);
    planSelectionRemoval(design, curveGraph(design), [paths[1], copies[0]]).perform!(design);
    assert.deepEqual(design.geoNodes.slice(-2), [a, bCopy]);
    assert.doesNotThrow(() => parseDesign(design));
});

test("Road bands take precedence over landforms and box hits use the whole painted band", async () => {
    const { Editor } = await import("../src/app/state/session.svelte.ts");
    const { design } = roads(), editor = new Editor(testTerrainClient());
    design.elements.splice(1);
    setElementGrading(design, "road-1", true);
    const project = new Project(design);
    const map: ProjectMap = Object.assign(Object.create(ProjectMap.prototype), { width: 1000, height: 800, markBoxes: [] });
    map.fit(project.terrain, false);
    Object.assign(editor, { project: testProjectModel(project), map });
    const root = { kind: "element", id: "road-1" } as const, holder = holderLayer("centerline");
    const view = editor.mapView!, point = map.screen([-13, -8]);
    assert.deepEqual(nextMapHit(map.objectHits(view, point), null)?.path, [root]);
    assert.deepEqual(nextMapHit(map.objectHits(view, point), [root])?.path, [root, holder]);
    assert.deepEqual(nextMapHit(map.objectHits(view, point), [root, holder])?.path, placementSelection(design, editor.curves, root, holder));
    const rect = (a: Point, b: Point): Box => bounds([map.screen(a), map.screen(b)]);
    assert.deepEqual(map.hitsInRect(view, rect([-23, -9], [-5, -7]), "road"), []);
    assert.deepEqual(map.hitsInRect(view, rect([-23, -11], [-5, -5]), "road"), [[root]]);
    assert(!map.hitsInRect(view, rect([-29, -13], [-3, -3]), "geoNode").some(([root]) => root.id === "base1"));
    assert(![...map.terrainHits(view, [-13, -5])].some(hit => hit.id === "base1"));
    const hidden = { ...view, layers: { ...view.layers, objects: false } };
    assert.equal(nextMapHit(map.objectHits(hidden, point), null)?.path[0].kind, "geoNode");
    assert.deepEqual(nextMapHit(map.objectHits({ ...hidden, selectionPaths: [[root]] }, point), [root])?.path, [root, holder]);
    editor.dispose();
});