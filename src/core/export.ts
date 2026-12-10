import { type Design, type Point } from "./design/v5.ts";
import { declarationLabel, fieldSettings, heightId } from "./design/defaults.ts";
import { serializeDesign } from "./design/model.ts";
import { flattenPath } from "./design/path.ts";
import { type Issue, type Terrain } from "./design/results.ts";
import { writeReliefPixels } from "./terrain/relief.ts";
import { surfaceRules, terrainSurface } from "./terrain/surface.ts";
import { triangulatedGround, type Ground } from "./terrain/ground.ts";
import { type Project } from "./project.ts";
import { npy, png, zip } from "./export/formats.ts";
import { exportFieldImage, type ImageExport } from "./export/images.ts";
import { MessageError, message, type Message } from "./message.ts";

type XYZ = [number, number, number];
type Element = {
    id: string;
    label: string;
    type: string;
};
type ExportMark = Element & {
    position: XYZ;
};
type ExportRoad = Element & {
    type: "object.road";
    prompt?: string;
    width: number;
    length: number;
    centerline: [number, number, number | null][];
} & ({ graded: true; shoulder: number } | { graded: false; shoulder?: never });
type ExportBuilding = Element & {
    type: "object.building";
    prompt?: string;
    outlines: Point[][];
    floor: number;
    height: number;
} & ({ graded: true; apron: number } | { graded: false; apron?: never });
type ExportIssue = Element & Omit<Issue, "point" | "label" | "location" | "message"> & {
    message: string;
    position: [number, number, number | null];
};

type ExportTerrain = {
    origin: Point;
    step: number;
    width: number;
    height: number;
    rowOrder: "north-to-south";
    triangulation: "northwest-southeast";
    heights: { file: string; dtype: "float32"; undefined: "NaN" };
    surface: { file: string; dtype: "uint8"; types: Record<number, string>; rules: typeof surfaceRules & { seabed: string; grass: string } };
};

export type GroundworkExport = {
    format: "groundwork-export";
    version: 10;
    instructions: string;
    source: { design: string; sha256: string; commit: string };
    prompt: string;
    terrain: ExportTerrain;
    preview: { file: string; width: number; height: number; cellsPerPixel: number };
    marks: ExportMark[];
    objects: (ExportRoad | ExportBuilding)[];
    issues: ExportIssue[];
};

const text = new TextEncoder();

function precision(n: number): number {
    if (!Number.isFinite(n)) throw new Error("Geometry contains a non-finite value");
    return Number(n.toFixed(3)) || 0;
}

const xy = ([x, y]: Point): Point => [precision(x), precision(y)];

function position(point: Point, ground: Ground): XYZ | undefined {
    const [x, y] = xy(point), z = ground([x, y]);
    return z === undefined ? undefined : [x, y, precision(z)];
}

function terrainArrays(terrain: Terrain): {
    heights: Uint8Array<ArrayBuffer>;
    surface: Uint8Array<ArrayBuffer>;
} {
    const { width, height, size } = terrain.grid, { values, defined } = terrain.fields[heightId];
    const heights = npy(width, height, "<f4"), surface = npy(width, height, "|u1");
    const heightData = new DataView(heights.bytes.buffer, heights.dataAt);
    const cellAt = terrainSurface(terrain);
    for (let i = 0; i < size; i++) {
        if (defined[i]) heightData.setFloat32(i * 4, values[i], true);
        else heightData.setUint32(i * 4, 0x7fc00000, true);
        surface.bytes[surface.dataAt + i] = cellAt(i)?.type ?? 0;
    }
    return { heights: heights.bytes, surface: surface.bytes };
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

type ExportProject = Pick<Project, "design" | "resolved" | "terrain" | "issues" | "objects">;
export type ExportLocale = {
    render: (message: Message) => string;
    readme: string;
};

export function exportProjectImage(terrain: Terrain, design: Design, image: ImageExport, { render }: ExportLocale): Promise<Uint8Array<ArrayBuffer>> {
    const { grid } = terrain, { width, height, step, size } = grid;
    if (image.kind === "relief") {
        const pixels = new Uint8ClampedArray(size * 4);
        writeReliefPixels(terrain, "light", pixels);
        return png(width, height, pixels);
    }
    const { options } = image, { field } = options;
    const label = declarationLabel(design, "field", field), settings = fieldSettings(design.fields, field);
    if (!label || !settings || !Object.hasOwn(terrain.fields, field)) throw new MessageError(message("errors.missingField", { id: field }));
    return exportFieldImage({
        width, height, step, origin: [grid.x(0), grid.y(0)], ...terrain.fields[field], label: render(label), unit: settings.unit
    }, options);
}

export async function exportProject({ design, resolved, terrain, issues, objects: profiles }: ExportProject, commit: string, { render, readme }: ExportLocale): Promise<Uint8Array<ArrayBuffer>> {
    const { grid } = terrain, { width, height, step } = grid;
    const terrainInfo: ExportTerrain = {
        origin: [grid.x(0), grid.y(0)], step, width, height, rowOrder: "north-to-south", triangulation: "northwest-southeast",
        heights: { file: "terrain/heights.npy", dtype: "float32", undefined: "NaN" },
        surface: {
            file: "terrain/surface.npy", dtype: "uint8", types: {
                0: render(message("export.surface.seabed")), 1: render(message("export.surface.sand")),
                2: render(message("export.surface.rock")), 3: render(message("export.surface.grass"))
            }, rules: {
                priority: surfaceRules.priority, seabed: render(message("export.surface.seabedRule")), rock: surfaceRules.rock,
                sand: surfaceRules.sand, grass: render(message("export.surface.grassRule"))
            }
        }
    };
    const ground = triangulatedGround(terrain);
    const marks = resolved.marks.flatMap((mark): ExportMark[] => {
        if (mark.kind !== "text" || mark.follow !== "map") return [];
        const at = position(mark.point, ground);
        return at ? [{ id: mark.id, label: mark.label, type: "mark.text", position: at }] : [];
    });
    const objects = resolved.elements.map(({ id, label, object }, index): ExportRoad | ExportBuilding => {
        const profile = profiles[index], { graded } = profile, prompt = design.elements[index].prompt || undefined;
        if (object.type === "building") {
            const outlines = object.outlines.map(outline => {
                const points = flattenPath(outline, step / 8).map(({ a }) => xy(a));
                const [x, y] = points[0];
                while (points.length > 1 && points.at(-1)![0] === x && points.at(-1)![1] === y) points.pop();
                return points;
            });
            return { id, label, type: "object.building", prompt, outlines, floor: precision(object.floor), height: precision(object.height),
                ...(graded ? { graded, apron: precision(object.apron) } : { graded }) };
        }
        if (profile.type !== "road") throw Error("Road result does not match its element");
        return { id, label, type: "object.road", prompt, width: precision(object.width),
            ...(graded ? { graded, shoulder: precision(object.shoulder) } : { graded }), length: precision(profile.length),
            centerline: profile.points.map(([x, y, z]) => [precision(x), precision(y), z === undefined ? null : precision(z)]) };
    });
    const cellsPerPixel = Math.max(1, Math.ceil(Math.max(width, height) / 2048));
    const preview = {
        file: "preview.png", width: Math.ceil(width / cellsPerPixel), height: Math.ceil(height / cellsPerPixel), cellsPerPixel
    };
    const arrays = terrainArrays(terrain), source = text.encode(serializeDesign(design));
    const pixels = new Uint8ClampedArray(preview.width * preview.height * 4);
    writeReliefPixels(terrain, "light", pixels, cellsPerPixel);
    const [hash, previewImage] = await Promise.all([sha256(source), png(preview.width, preview.height, pixels)]);
    const metadata: GroundworkExport = {
        format: "groundwork-export", version: 10, instructions: render(message("export.instructions")),
        source: { design: "source/design.json", sha256: hash, commit }, prompt: design.prompt ?? "",
        terrain: terrainInfo, preview, marks, objects,
        issues: issues.map(({ point, kind, severity, message, geoNode, element, label }, i) => ({
            kind, severity, message: render(message), geoNode, element, id: "issue-" + (i + 1),
            label: render(label ?? message), type: "issue." + kind, position: position(point, ground) ?? [...xy(point), null]
        }))
    };
    return zip([
        ["README.md", text.encode(readme)],
        ["project.json", text.encode(JSON.stringify(metadata, null, 2))],
        [terrainInfo.heights.file, arrays.heights],
        [terrainInfo.surface.file, arrays.surface],
        [preview.file, previewImage],
        [metadata.source.design, source]
    ]);
}