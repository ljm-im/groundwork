import { sampleDefined, type Grid, type Point } from "../math/geometry.ts";
import { type Message } from "../message.ts";
import { type Location } from "./problems.ts";
import { type Region } from "./regions.ts";

export type FieldSamples = {
    values: Float32Array;
    defined: Uint8Array;
};

export function fieldRange(samples?: FieldSamples): [number, number] | undefined {
    if (!samples) return;
    const { values, defined } = samples;
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < values.length; i++) if (defined[i] && Number.isFinite(values[i])) {
        min = Math.min(min, values[i]);
        max = Math.max(max, values[i]);
    }
    if (min <= max) return [min, max];
}

export type RoadProfile<Z = number | undefined> = {
    length: number;
    points: [number, number, Z][];
    startHeight: Z;
    endHeight: Z;
    maxGrade: number | undefined;
};

export type GradedCells = {
    indices: Int32Array;
    values: Float32Array;
};

export type RoadGrade = {
    profile: RoadProfile<number>;
    groundProfile: RoadProfile<number>;
    missing?: never;
} | {
    missing: Point;
    profile?: never;
    groundProfile?: never;
};

export type RoadGrading = (Extract<RoadGrade, { profile: RoadProfile<number> }> & { surface: GradedCells }) |
    (Extract<RoadGrade, { missing: Point }> & { surface?: never });

export type BuildingGrading = {
    footprint: GradedCells;
    maxCut: number;
    maxFill: number;
    missing?: Point;
};

export type ObjectResult = ({
    type: "road";
    groundProfile?: RoadProfile<number>;
} & RoadProfile) | {
    type: "building";
    area: number;
    maxCut?: number;
    maxFill?: number;
};

export type ElementResult = ObjectResult & { id: string; graded: boolean };

export type Terrain = {
    grid: Grid;
    fields: Record<string, FieldSamples>;
    shore: Float32Array;
    regions: Map<string, Region>;
    batterResiduals: Map<string, { height: number; point: Point }>;
    roadProfiles: Map<string, RoadGrading>;
    buildingGrades: Map<string, BuildingGrading>;
};
export type SurfaceCell = {
    type: 0 | 1 | 2 | 3;
    slope: number;
};
export type Issue = {
    kind: string;
    severity: "error" | "warning";
    message: Message;
    point: Point;
    geoNode?: string;
    element?: string;
    label?: Message;
    location?: Location;
};
export function sampleField(t: Terrain, id: string, p: Point): number | undefined {
    if (!Object.hasOwn(t.fields, id)) return;
    const { values, defined } = t.fields[id];
    return sampleDefined(t.grid, values, defined, ...p);
}