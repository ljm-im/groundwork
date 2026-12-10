import { type Curve, type CurveNode, type Point, type PointHolder, type Strip } from "../design/v5.ts";
import { type Segment } from "../design/regions.ts";
import { type ShapeTool } from "./paths.ts";
import { type FunctionMember } from "../design/curveReferences.ts";

export type Selection = {
    kind: "geoNode" | "element" | "input" | "field" | "geometry" | "mark" | "section";
    id: string;
    role?: string;
    index?: number;
};
export type Handle = Omit<Selection, "role"> & {
    point: Point;
    role: string;
};
export type HolderGroup = FunctionMember | "outlines" | "shore" | "harbor" | "center" | "endpoints" | "centerline";
export type HolderLayer = { kind: "holder"; group: HolderGroup; index: number };
export type PointTarget = { root: Selection; holder?: HolderLayer };

export type DrawTool = ShapeTool | "strip" | "addOutline" | "shore" | "ridge" | "valley" | "peak" | "slopeLine" | "center" | "pointPlacement" | "section" | "road" | "buildingRect" | "buildingPen" | "geometryPoint" | "geometryCurve" | "geometryClosed" | "redrawCurve" | "continueCurve";
export type PointDraft = { title: string; hovered?: Point } & ({ target: PointTarget; id?: never } | { id: string; target?: never });
export type PointChoice = { reference: PointHolder; point: Point };
export type StripHit = { kind: "geo"; id: string } |
    { kind: "outline"; id: string; outline: number } |
    { kind: "node"; id: string; outline: number; nodeId: string };
export type StripDraft = Partial<Pick<Strip, "along" | "outline" | "within">> & {
    anchors: string[];
    steps: ("along" | "outline" | "within" | "from" | "to")[];
    lastPicked?: string;
    hovered?: StripHit;
    spine?: Segment[];
    previewKey?: string;
};
export type GeoDraft = {
    tool: DrawTool;
    owner?: string;
    member?: number;
    above?: string;
    strip?: StripDraft;
    nodes: CurveNode[];
    curve?: { key: string; name: string; redrawTitle?: string; original: Curve; pen: "boundary" | "terrain"; requiredClosed: boolean; openOnly?: true; endpoint?: number;
        pick?: { label: string; hovered?: string; pressed?: string } };
    point?: PointDraft;
    down?: Point;
    downRaw?: Point;
    handle?: Point;
    start?: Point;
    sizing?: boolean;
    radius?: Point;
    cursor?: Point;
    path?: Curve;
    closed?: boolean;
};