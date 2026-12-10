import { fieldSettings } from "../design/defaults.ts";
import { type Design, type ResolvedDesign, type ResolvedGeoNode, type Point } from "../design/v5.ts";
import { resolveDesign } from "../design/parameters.ts";
import { fieldExpressions, functionTable } from "../design/functionTable.ts";
import { references } from "../design/expression.ts";
import { type Region, type RegionShape } from "../design/regions.ts";
import { type Terrain } from "../design/results.ts";
import { sampleDefined, type Box, type Grid } from "../math/geometry.ts";
import { applyLayer, evaluateLayer, type LayerOutput } from "./functions.ts";
import { canvasGrid, intersects, makeShape, rasterRegion } from "../design/regions.ts";
import { emptyField, finishTerrain, initialFields } from "./terrain.ts";
import { type WorkPool } from "../math/work.ts";

type Geometry = {
    key: string;
    shape: RegionShape;
    revision: number;
    region?: Region;
};
type Layer = {
    key: string;
    revision: number;
    output: LayerOutput;
};
type Writer = {
    id: string;
    field: string;
    box: Box;
    revision: number;
};

function inputs(node: ResolvedGeoNode): Set<string> {
    const fields = new Set<string>(), f = node.function;
    if (functionTable[f.type].reading !== "none") fields.add(node.field);
    for (const expression of fieldExpressions(f))
        for (const ref of references(expression)) fields.add(ref.slice("field:".length));
    return fields;
}

function readBox(n: ResolvedGeoNode, shape: RegionShape, grid: Grid): Box {
    const f = n.function, spec = functionTable[f.type];
    if (spec.readArea === "canvas") return [grid.xMin, grid.yMin, grid.xMax, grid.yMax];
    let extra = 0;
    if (f.type === "road") extra = 2 * grid.step;
    else if (f.type === "noise" && f.warp) extra = f.warp + 2 * grid.step;
    else if (spec.reading === "neighborhood" && n.construction.type === "strip") extra = Math.max(...n.construction.widths) + 2 * grid.step;
    const [x0, y0, x1, y1] = shape.box;
    return [x0 - extra, y0 - extra, x1 + extra, y1 + extra];
}

// Keep each layer's writes, never its entire composite. Replaying them in current
// stack order restores overwritten or deleted areas without mutating an older project.
export class TerrainCache {
    private geometry = new Map<string, Geometry>();
    private layers = new Map<string, Layer>();
    private gridKey = "";
    private serial = 0;
    private designKey = "";
    recomputed: string[] = [];
    timings = new Map<string, number>();
    layerTimings = new Map<string, number>();
    makeShapeTime = 0;

    clear(): void {
        this.geometry.clear();
        this.layers.clear();
        this.designKey = this.gridKey = "";
        this.recomputed = [];
        this.timings.clear();
        this.layerTimings.clear();
        this.makeShapeTime = 0;
    }

    missing(d: Design): "base" | "natural" | null {
        return this.missingResolved(resolveDesign(d));
    }

    missingResolved(d: ResolvedDesign): "base" | "natural" | null {
        if (!this.gridKey) return "base";
        return this.designKey === this.terrainKey(d) ? null : "natural";
    }

    private terrainKey(d: ResolvedDesign): string {
        return JSON.stringify([d.grid.step, Object.keys(d.fields), d.inputs, d.geoNodes.map(n => [n.id, n.disabled, n.construction, n.field, n.function])]);
    }

    inputAt(d: ResolvedDesign, terrain: Terrain, owner: string, field: string, p: Point): number | undefined {
        if (!fieldSettings(d.fields, field)) return;
        const { grid } = terrain, samples = emptyField(grid);
        const state = { grid, fields: { [field]: samples } };
        for (const n of d.geoNodes) {
            if (n.id === owner) break;
            const layer = this.layers.get(n.id);
            if (layer && n.field === field) applyLayer(layer.output, n, state);
        }
        return sampleDefined(grid, samples.values, samples.defined, ...p);
    }

    preview(d: ResolvedDesign, pool?: WorkPool): Terrain {
        return this.fork().generateResolved(d, pool);
    }

    fork(): TerrainCache {
        const copy = new TerrainCache();
        copy.geometry = new Map(this.geometry);
        copy.layers = this.layers;
        copy.gridKey = this.gridKey;
        copy.designKey = this.designKey;
        copy.serial = this.serial;
        return copy;
    }

    generate(d: Design): Terrain {
        return this.generateResolved(resolveDesign(d));
    }

    generateResolved(d: ResolvedDesign, pool?: WorkPool): Terrain {
        pool?.begin();
        const shapes = new Map<string, RegionShape>(), current = new Map<string, Geometry>();
        const regions = new Map<string, Region>(), times = new Map<string, number>(), layerTimes = new Map<string, number>();
        let makeShapeTime = 0;
        for (const n of d.geoNodes) {
            const start = performance.now(), c = n.construction;
            const refs = c.type === "strip" ? [...current].filter(([id]) => id === c.along || id === c.within).map(([id, g]) => [id, g.revision]) : [];
            const key = JSON.stringify([d.grid.step, c, refs]);
            const old = this.geometry.get(n.id);
            const shapeStart = performance.now();
            const entry = old?.key === key ? old : { key, shape: makeShape(n, shapes, d.grid.step / 8, pool), revision: ++this.serial };
            makeShapeTime += performance.now() - shapeStart;
            current.set(n.id, entry);
            shapes.set(n.id, entry.shape);
            times.set(n.id, performance.now() - start);
        }
        const gridStart = performance.now(), grid = canvasGrid(d, shapes);
        makeShapeTime += performance.now() - gridStart;
        const gridKey = JSON.stringify([grid.xMin, grid.yMax, grid.width, grid.height, grid.step]);
        for (const [id, g] of current) {
            const start = performance.now();
            const region = g.region && gridKey === this.gridKey ? g.region : rasterRegion(grid, g.shape, pool);
            if (region !== g.region) current.set(id, { ...g, region });
            regions.set(id, region);
            times.set(id, times.get(id)! + performance.now() - start);
        }
        const state = initialFields(d, grid, !!pool?.size), writers: Writer[] = [], layers = new Map<string, Layer>();
        const batterResiduals: Terrain["batterResiduals"] = new Map(), roadProfiles: Terrain["roadProfiles"] = new Map();
        const buildingGrades: Terrain["buildingGrades"] = new Map();
        const recomputed: string[] = [];
        for (const n of d.geoNodes) {
            if (n.disabled) continue;
            const start = performance.now(), g = current.get(n.id)!, box = readBox(n, g.shape, grid);
            const fields = inputs(n), field = n.field;
            const reads = writers.filter(w => fields.has(w.field) && intersects(box, w.box));
            // Disjoint writes commute. Record only the ordering pairs that can change a read.
            const order = reads.flatMap((w, i) => reads.slice(0, i).filter(v => v.field === w.field && intersects(v.box, w.box)).map(v => [v.id, w.id]));
            const key = JSON.stringify([gridKey, g.revision, field, n.function,
                reads.map(w => w.revision).sort((a, b) => a - b), order.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))]);
            let layer = this.layers.get(n.id);
            if (!layer || layer.key !== key) {
                layer = { key, revision: ++this.serial, output: evaluateLayer(n, g.region!, state, undefined, pool) };
                recomputed.push(n.id);
            }
            applyLayer(layer.output, n, state);
            if (layer.output.residual) batterResiduals.set(n.id, layer.output.residual);
            if (layer.output.road) roadProfiles.set(n.id, layer.output.road);
            if (layer.output.building) buildingGrades.set(n.id, layer.output.building);
            writers.push({ id: n.id, field, box: g.shape.box, revision: layer.revision });
            layers.set(n.id, layer);
            const elapsed = performance.now() - start;
            layerTimes.set(n.id, elapsed);
            times.set(n.id, times.get(n.id)! + elapsed);
        }
        const terrain = finishTerrain({ ...state, regions, batterResiduals, roadProfiles, buildingGrades }, pool);
        this.layers = layers;
        this.geometry = current;
        this.gridKey = gridKey;
        this.designKey = this.terrainKey(d);
        this.recomputed = recomputed;
        this.timings = times;
        this.layerTimings = layerTimes;
        this.makeShapeTime = makeShapeTime;
        return terrain;
    }
}