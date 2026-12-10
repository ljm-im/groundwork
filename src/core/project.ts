import { fieldPrecision, fieldSettings, heightId } from "./design/defaults.ts";
import { displayReading } from "./design/display.ts";
import { copyAt, type Address } from "./design/address.ts";
import { geometryReferenceCount, geometryUsers } from "./design/curveReferences.ts";
import { resolveDesign } from "./design/parameters.ts";
import { validateGeo } from "./design/validateGeo.ts";
import { isElementBase, type Design, type ResolvedDesign, type Point } from "./design/v5.ts";
import { type Location } from "./design/problems.ts";
import { type Terrain, type Issue, type ElementResult, type GradedCells } from "./design/results.ts";
import { footprintArea, outlineData, shapeData } from "./design/regions.ts";
import { roadProfile } from "./terrain/roadProfile.ts";
import { triangulatedGround } from "./terrain/ground.ts";
import { TerrainCache } from "./terrain/cache.ts";
import { terrainIssues } from "./checks/terrain.ts";
import { type WorkPool } from "./math/work.ts";
import { literal, message } from "./message.ts";

export type ProjectView = { design: ResolvedDesign } & Pick<Project, "terrain" | "issues" | "objects">;

function changedGrade(terrain: Terrain, { indices, values }: GradedCells): { difference: number; point: Point } | undefined {
    const { values: final, defined } = terrain.fields[heightId];
    let difference = .05, cell: number | undefined;
    for (let i = 0; i < indices.length; i++) {
        const k = indices[i];
        if (!defined[k]) continue;
        const delta = Math.abs(final[k] - values[i]);
        if (delta > difference) {
            difference = delta;
            cell = k;
        }
    }
    if (cell !== undefined) return { difference, point: terrain.grid.point(cell) };
}

export class Project {
    declare design: Design;
    declare resolved: ResolvedDesign;
    declare terrain: Terrain;
    declare issues: Issue[];
    declare objects: ElementResult[];

    private readonly cache: TerrainCache;
    private readonly pool?: WorkPool;
    private structural: Issue[] = [];
    private evaluated(design: ResolvedDesign): ResolvedDesign {
        const problems = validateGeo(design, true);
        const broken = new Set(problems.flatMap(p => p.location?.kind === "geo" ? [p.location.id] : []));
        this.structural = problems.map(({ location, message }) => {
            const n = location?.kind === "geo" ? design.geoNodes[location.index!] : undefined;
            const c = n?.construction;
            const ref = c?.type === "strip" ? design.geoNodes.find(v => v.id === c.along)?.construction : c;
            const outline = c?.type === "strip" ? c.outline : undefined;
            const point: Point = ref?.type === "outline" ? (ref.outlines[outline ?? 0] ?? ref.outlines[0]).nodes[0].p : [0, 0];
            return { kind: "geo-reference", severity: "error", point, geoNode: n?.id, label: n && literal(n.label), message, location };
        });
        return broken.size ? { ...design, geoNodes: design.geoNodes.map(n => broken.has(n.id) ? { ...n, disabled: true as const } : n) } : design;
    }

    constructor(design: Design, cache = new TerrainCache(), resolved?: ResolvedDesign, pool?: WorkPool) {
        this.cache = cache;
        this.pool = pool;
        this.design = design;
        this.update(resolved);
    }

    update(resolved = resolveDesign(this.design)): void {
        this.resolved = resolved;
        this.terrain = this.cache.generateResolved(this.evaluated(this.resolved), this.pool);
        const broken = new Set(this.structural.map(i => i.geoNode));
        const users = geometryUsers(this.design);
        const unused = Object.entries(this.design.geometry).flatMap(([id, item]): Issue[] => geometryReferenceCount(this.design, id, users) ? [] : [{
            kind: "unused-geometry", severity: "warning", label: literal(item.label), message: message("problems.unusedGeometry"),
            location: { kind: "geometry", id, path: [] }, point: "point" in item ? item.point : item.curve.nodes[0].p
        }]);
        const ground = triangulatedGround(this.terrain), objectIssues: Issue[] = [];
        const bases = new Map(this.design.geoNodes.flatMap(n => isElementBase(n) ? [[n.element, n.id] as const] : []));
        const owners = new Map<string, Location & { kind: "element"; id: string }>();
        const precision = fieldPrecision(fieldSettings(this.design.fields, heightId));
        this.objects = this.resolved.elements.map(({ id, label, object }, index): ElementResult => {
            const type = object.type, geoNode = bases.get(id);
            const location = { kind: "element" as const, id, index, path: ["object", type === "road" ? "centerline" : "outlines"] };
            if (geoNode !== undefined) owners.set(geoNode, location);
            const warn = (kind: string, point: Point, detail: Issue["message"], fromBase = true): void => {
                objectIssues.push({ kind, severity: "warning", label: literal(label), element: id,
                    ...(fromBase && { geoNode }), point, message: detail, location });
            };
            if (type === "building") {
                const region = geoNode === undefined ? undefined : this.terrain.regions.get(geoNode);
                const shape = region && shapeData(region.shape);
                const area = footprintArea(shape?.type === "building" ? shape.footprint : outlineData(object.outlines, this.terrain.grid.step / 8));
                const grade = geoNode === undefined ? undefined : this.terrain.buildingGrades.get(geoNode);
                if (!grade) return { id, type, area, graded: false };
                if (grade.missing) warn("building-base-undefined", grade.missing, message("problems.buildingBaseUndefined"));
                const changed = changedGrade(this.terrain, grade.footprint);
                if (changed) warn("building-floor-changed", changed.point,
                    message("problems.buildingFloorChanged", { value: displayReading(changed.difference, precision, "m") }));
                return { id, type, area, graded: !grade.missing, maxCut: grade.maxCut, maxFill: grade.maxFill };
            }
            const base = geoNode === undefined ? undefined : this.terrain.roadProfiles.get(geoNode);
            if (base?.profile) {
                const changed = changedGrade(this.terrain, base.surface);
                if (changed) warn("road-surface-changed", changed.point,
                    message("problems.roadSurfaceChanged", { value: displayReading(changed.difference, precision, "m") }));
                return { id, type, graded: true, ...base.profile, groundProfile: base.groundProfile };
            }
            const sampled = roadProfile(object.centerline, this.terrain.grid.step, ground);
            if (base?.missing) warn("road-base-undefined", base.missing, message("problems.roadBaseUndefined"));
            else {
                const missing = sampled.points.find(([, , z]) => z === undefined);
                if (missing) warn("road-undefined-height", [missing[0], missing[1]], message("problems.roadUndefinedHeight"), false);
            }
            return { id, type, graded: false, ...sampled };
        });
        const checks = terrainIssues(this.resolved, this.terrain).filter(i => !broken.has(i.geoNode)).map(issue => {
            const location = issue.geoNode === undefined ? undefined : owners.get(issue.geoNode);
            return location ? { ...issue, element: location.id, location } : issue;
        });
        this.issues = [...this.structural, ...checks, ...objectIssues, ...unused];
    }

    terrainWithSamples(): Terrain {
        const { terrain } = this;
        if (terrain.fields[heightId].values.length === terrain.grid.size) return terrain;
        return this.cache.fork().generateResolved(this.evaluated(this.resolved), this.pool);
    }

    withPrompt(path: Address, value: string | undefined): Project {
        const next: Project = Object.assign(Object.create(Project.prototype), this);
        next.design = copyAt(this.design, path, value);
        next.resolved = copyAt(this.resolved, path, value);
        return next;
    }

    view(): ProjectView {
        return { design: this.resolved, terrain: this.terrain, issues: this.issues, objects: this.objects };
    }

    inputAt(owner: string, field: string, point: Point): number | undefined {
        return this.cache.inputAt(this.resolved, this.terrain, owner, field, point);
    }

    viewBelow(id: string): ProjectView {
        const design = { ...this.resolved, geoNodes: this.resolved.geoNodes.slice(0, this.resolved.geoNodes.findIndex(n => n.id === id)) };
        const broken = new Set(this.structural.map(i => i.geoNode));
        const terrain = this.cache.preview({ ...design, geoNodes: design.geoNodes.map(n => broken.has(n.id) ? { ...n, disabled: true } : n) }, this.pool);
        return { design, terrain, issues: [], objects: this.objects };
    }
}