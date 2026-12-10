import { fieldIds } from "../design/defaults.ts";
import { type Design, type ResolvedDesign } from "../design/v5.ts";
import { rasterRegion, shapeLayout } from "../design/regions.ts";
import { type Terrain, type FieldSamples } from "../design/results.ts";
import { heightId } from "../design/defaults.ts";
import { canvasFrame, type Grid } from "../math/geometry.ts";
import { resolveDesign } from "../design/parameters.ts";
import { applyLayer, evaluateLayer, type FieldState } from "./functions.ts";
import { shoreDistance } from "./shore.ts";
import { workBuffer, type WorkPool } from "../math/work.ts";

type TerrainStack = Omit<Terrain, "shore">;

export function layout(d: ResolvedDesign): Pick<Terrain, "grid" | "regions"> {
    const { grid, shapes } = shapeLayout(d);
    const regions = new Map([...shapes].map(([id, shape]) => [id, rasterRegion(grid, shape)]));
    return { grid, regions };
}

export function emptyField(grid: Grid, shared = false): FieldSamples {
    return { values: new Float32Array(workBuffer(grid.size * 4, shared)), defined: new Uint8Array(workBuffer(grid.size, shared)) };
}

export function initialFields(d: ResolvedDesign, grid: Grid, shared = false): FieldState {
    return { grid, fields: Object.fromEntries(fieldIds(d.fields).map(id => [id, emptyField(grid, shared)])) };
}

export function evaluateStack(source: Design): TerrainStack {
    return resolvedStack(resolveDesign(source));
}

function resolvedStack(d: ResolvedDesign): TerrainStack {
    const { grid, regions } = layout(d), state = initialFields(d, grid);
    const batterResiduals: Terrain["batterResiduals"] = new Map(), roadProfiles: Terrain["roadProfiles"] = new Map();
    const buildingGrades: Terrain["buildingGrades"] = new Map();
    for (const n of d.geoNodes) {
        if (n.disabled) continue;
        const result = evaluateLayer(n, regions.get(n.id)!, state);
        applyLayer(result, n, state);
        if (result.residual) batterResiduals.set(n.id, result.residual);
        if (result.road) roadProfiles.set(n.id, result.road);
        if (result.building) buildingGrades.set(n.id, result.building);
    }
    return { ...state, regions, batterResiduals, roadProfiles, buildingGrades };
}

export function finishTerrain(stack: TerrainStack, pool?: WorkPool): Terrain {
    const { grid, fields } = stack, { values, defined } = fields[heightId];
    const land = new Uint8Array(workBuffer(grid.size, !!pool?.size));
    for (let k = 0; k < land.length; k++) land[k] = +(values[k] > 0);
    const shore = shoreDistance(canvasFrame(grid), grid.step, land, defined, pool);
    return { ...stack, shore };
}

export function generateTerrain(d: Design): Terrain {
    return finishTerrain(evaluateStack(d));
}