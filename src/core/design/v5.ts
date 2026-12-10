import { type Point } from "../math/geometry.ts";

export { type Point } from "../math/geometry.ts";
export type Expression = number | string;
type NumericProperties<T, N> = { [K in keyof T]: Exclude<T[K], undefined> extends number ? N : T[K] };
export type Labeled = {
    id: string;
    label: string;
    showLabel?: boolean;
};
type MapLabel = Labeled & {
    labelOffset?: Point;
};
type GeometryState = "authored" | "resolved";
export type PointHolder = { offset?: Point } & ({ point: string } | { curve: string; node: string });
type Position<State extends GeometryState> = State extends "resolved" ? Point : PointHolder;
export type Section<State extends GeometryState = "authored"> = MapLabel & {
    points: [Position<State>, Position<State>];
    prompt?: string;
};
export type MarkFollow = "screen" | "map";
type MarkBase<State extends GeometryState> = Labeled & { point: Position<State>; follow: MarkFollow } &
    (State extends "resolved" ? object : { screen: Point });
export type TextMark<State extends GeometryState = "authored"> = MarkBase<State> & {
    kind: "text";
    showValue?: boolean;
};
export type ScaleMark<N = Expression, State extends GeometryState = "authored"> = MarkBase<State> & { kind: "scale"; length?: N };
export type Mark<N = Expression, State extends GeometryState = "authored"> = TextMark<State> | ScaleMark<N, State>;

export const defaultFollow = (kind: Mark["kind"]): MarkFollow => kind === "scale" ? "screen" : "map";

type InputValue<N> = {
    value: N;
    range: [number, number, number];
};
export type CustomInput<N = Expression> = InputValue<N> & {
    label: string;
};
export type InputDeclaration<N = Expression> = CustomInput<N> | InputValue<N> & { label?: never };
export type NodeQuantity = "h" | "slope";
export type CurveNode = {
    id: string;
    p: Point;
    mode: "corner" | "auto" | "manual";
    in?: Point;
    out?: Point;
    bulge?: number;
};
export type Curve = {
    closed: boolean;
    nodes: CurveNode[];
};
export type ClosedCurve = Curve & { closed: true };
export type ProfileNode<N = Expression> = CurveNode & {
    h?: N;
    slope?: N;
    /** Quantities that use interpolation and retain their last authored values. */
    interpolate?: NodeQuantity[];
};
export type ProfileCurve<N = Expression> = Omit<Curve, "nodes"> & {
    nodes: ProfileNode<N>[];
};
export type NodeRecords<N = Expression> = {
    h?: Record<string, N>;
    slope?: Record<string, N>;
    interpolate?: Record<string, NodeQuantity[]>;
};
type GeometryLabel = {
    label: string;
    independent?: true;
};
export type PointGeometry = GeometryLabel & {
    point: Point;
};
export type CurveGeometry = GeometryLabel & {
    curve: Curve;
};
export type GeometryObject = PointGeometry | CurveGeometry;
export type HolderRef = {
    ref: string;
};
export type CurveHolder<Extra = object> = { offset?: Point; curve: string } & Extra;
export type Held<Extra = object> = CurveHolder<Extra> | HolderRef;
export type RoadObject<N, State extends GeometryState> = {
    type: "road";
    centerline: State extends "resolved" ? Curve : CurveHolder;
    width: N;
} & (State extends "resolved" ? { shoulder: N; smoothing: N } : { shoulder?: N; smoothing?: N });
export type BuildingObject<N, State extends GeometryState> = {
    type: "building";
    outlines: (State extends "resolved" ? ClosedCurve : CurveHolder)[];
    floor: N;
} & (State extends "resolved" ? { height: N; apron: N } : { height?: N; apron?: N });
export type DesignObject<N, State extends GeometryState> = RoadObject<N, State> | BuildingObject<N, State>;
export type Element<N = Expression, State extends GeometryState = "authored"> = MapLabel & {
    prompt?: string;
    object: DesignObject<N, State>;
};
type Geometry<C, State> = State extends "resolved" ? C : Held;
export type Strip<N = Expression> = {
    type: "strip";
    along: string;
    outline?: number;
    range?: { from: string; to: string };
    within?: string;
    widths: [N, N];
};
export type Construction<N = Expression, State extends GeometryState = "authored"> =
    { type: "outline"; outlines: Geometry<ClosedCurve, State>[] } | Strip<N> |
    (State extends "resolved" ? { type: "road"; centerline: Curve; width: N; shoulder: N } |
        { type: "building"; outlines: ClosedCurve[]; apron: N } : never);

export function isBaseConstruction<C extends { type: string }>(c: C): c is Extract<C, { type: "road" | "building" }> {
    return c.type === "road" || c.type === "building";
}
type ProfileLine<N, State, Extra = object> = State extends "resolved" ? { curve: ProfileCurve<N> } & Extra : Held<NodeRecords<N> & Extra>;
export type Peak<N, State extends GeometryState = "authored"> = {
    at: Position<State>;
    height: N;
    radius: N;
    noise: N;
    scale: N;
};
export type Erosion = {
    /** Number of simulated droplets. */
    droplets: number;
    /** Fraction of the previous direction retained. */
    inertia: number;
    /** Sediment capacity multiplier. */
    capacity: number;
    /** Minimum sediment carrying capacity. */
    minCapacity: number;
    /** Fraction of surplus sediment deposited per step. */
    deposition: number;
    /** Fraction of the sediment deficit eroded per step. */
    erosion: number;
    /** Fraction of water lost per step. */
    evaporation: number;
    /** Acceleration coefficient used to update droplet speed. */
    gravity: number;
    /** Maximum droplet travel distance in metres. */
    lifetime: number;
    /** Erosion brush radius in metres. */
    radius: number;
};

export type GeoFunction<N = Expression, State extends GeometryState = "authored"> = (
    { type: "ground"; value: N } |
    { type: "flat"; amount: Expression; feather?: N } |
    { type: "coast"; shore: Geometry<ClosedCurve, State>; roughness: Expression; harbor: { center: Position<State>; span: N; radius: N } } |
    { type: "mountain"; ridges: ProfileLine<N, State>[]; valleys: ProfileLine<N, State>[]; peaks: Peak<N, State>[]; floor?: N; crestRound?: N; footRound?: N; blend?: N } |
    { type: "cliff"; factor: Expression; seaLevel?: N } |
    ({ type: "erosion"; strength?: Expression; floor?: N; spacing: N } & NumericProperties<Erosion, N>) |
    { type: "islets"; density: Expression; reach: N; threshold?: N; seaLevel?: N } |
    { type: "slope"; kind: "path" | "radial"; lines: ProfileLine<N, State, { ease?: boolean }>[]; center: Position<State>; radius: N; value: N; rate: N } |
    { type: "noise"; amplitude: Expression; scale: N; octaves?: N; feather?: N; warp?: N; warpScale?: N; carve?: N } |
    { type: "blend" | "split" } |
    { type: "batter"; grade: N } |
    (State extends "resolved" ? { type: "road"; smoothing: N } | { type: "building"; floor: N } : never)
) & { seed?: N };
export type TerrainNode<N = Expression, State extends GeometryState = "authored"> = MapLabel & {
    disabled?: true;
    prompt?: string;
    field: string;
    construction: Construction<N, State>;
    function: GeoFunction<N, State>;
    fill?: string;
    outline?: boolean;
};
export type ElementBase = {
    id: string;
    element: string;
    disabled?: true;
};
export type GeoNode<N = Expression, State extends GeometryState = "authored"> = TerrainNode<N, State> |
    (State extends "authored" ? ElementBase : never);

export const isElementBase = (node: { id: string }): node is ElementBase => "element" in node;

export function findElementBase(d: Design, id: string): ElementBase | undefined {
    return d.geoNodes.find((node): node is ElementBase => isElementBase(node) && node.element === id);
}

export type PlacedGeoNode = TerrainNode<Expression, "resolved">;
export type FieldDeclaration = {
    label: string;
    unit?: string;
    precision?: number;
};
export type DesignData<N, State extends GeometryState = "authored"> = {
    version: 5;
    prompt?: string;
    grid: { step: number };
    inputs: Record<string, InputDeclaration<N>>;
    fields: Record<string, FieldDeclaration>;
    geometry: Record<string, GeometryObject>;
    geoNodes: GeoNode<N, State>[];
    elements: Element<N, State>[];
    sections: Section<State>[];
    marks: Mark<N, State>[];
};

export type Design = DesignData<Expression>;
type ResolveFunction<F> = F extends GeoFunction<number, "resolved"> ? F & Required<Omit<F, "seed">> : never;
export type ResolvedFunction = ResolveFunction<GeoFunction<number, "resolved">>;
export type ResolvedGeoNode = Omit<TerrainNode<number, "resolved">, "function"> & { function: ResolvedFunction };
export type ResolvedDesign = Omit<DesignData<number, "resolved">, "geoNodes" | "marks"> & { geoNodes: ResolvedGeoNode[]; marks: Required<Mark<number, "resolved">>[] };