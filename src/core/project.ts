import { heightId } from "./design/defaults.ts";
import { copyAt, type Address } from "./design/address.ts";
import { geometryReferenceCount, geometryUsers } from "./design/curveReferences.ts";
import { resolveDesign } from "./design/parameters.ts";
import { validateGeo } from "./design/validateGeo.ts";
import { type Design, type ResolvedDesign, type Point } from "./design/v5.ts";
import { type Terrain, type Issue } from "./design/results.ts";
import { roadProfile, type RoadProfile } from "./terrain/roadProfile.ts";
import { triangulatedGround } from "./terrain/ground.ts";
import { TerrainCache } from "./terrain/cache.ts";
import { terrainIssues } from "./checks/terrain.ts";
import { type WorkPool } from "./math/work.ts";
import { literal, message } from "./message.ts";

export type ProjectView = { design: ResolvedDesign } & Pick<Project, "terrain" | "issues" | "objects">;

export class Project {
    declare design: Design;
    declare resolved: ResolvedDesign;
    declare terrain: Terrain;
    declare issues: Issue[];
    declare objects: (RoadProfile & { id: string })[];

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
        const ground = triangulatedGround(this.terrain), roads: Issue[] = [];
        this.objects = this.resolved.elements.map(({ id, label, object }, index) => {
            const profile = roadProfile(object.centerline, this.terrain.grid.step, ground);
            const missing = profile.points.find(([, , z]) => z === undefined);
            if (missing) {
                const [x, y] = missing;
                roads.push({ kind: "road-undefined-height", severity: "warning", label: literal(label), element: id, point: [x, y],
                    message: message("problems.roadUndefinedHeight"), location: { kind: "element", id, index, path: ["object", "centerline"] } });
            }
            return { id, ...profile };
        });
        this.issues = [...this.structural, ...terrainIssues(this.resolved, this.terrain).filter(i => !broken.has(i.geoNode)), ...roads, ...unused];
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