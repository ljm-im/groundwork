import * as i18n from "../i18n.svelte.ts";
import { type Command, type KnownRegions, type Missing, type ProjectData, type Reply, type Request, type ViewData, replyError } from "../../compute/messages.ts";
import { type Design, type Point, type ResolvedDesign } from "../../core/design/v5.ts";
import { copyAt, type Address } from "../../core/design/address.ts";
import { rebuildShape, shapeData, type Region, type RegionShape } from "../../core/design/regions.ts";
import { createGrid } from "../../core/math/geometry.ts";
import { type ProjectView } from "../../core/project.ts";
import { type ImageExport } from "../../core/export/images.ts";

export type ComputeChannel = {
    send(command: Command): void;
    close(): void;
};

type ReplyHandler = (reply: Reply) => void;
type ChannelFactory = (receive: ReplyHandler, fail: (error: Error) => void) => ComputeChannel;

function workerChannel(receive: ReplyHandler, fail: (error: Error) => void): ComputeChannel {
    const worker = new Worker(new URL("../../compute/terrainWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = event => receive(event.data);
    worker.onerror = event => fail(Error(event.message));
    worker.onmessageerror = () => fail(Error("Could not read the terrain worker response"));
    return { send: command => worker.postMessage(command), close: () => worker.terminate() };
}

class TerrainReceiver {
    private readonly regions = new Map<number, WeakRef<Region>>();
    private readonly collected = new FinalizationRegistry<{ revision: number; ref: WeakRef<Region> }>(({ revision, ref }) => {
        if (this.regions.get(revision) === ref) this.regions.delete(revision);
    });

    retain(): { known: KnownRegions; retained: Map<number, Region>; } {
        const known: KnownRegions = [], retained = new Map<number, Region>();
        for (const [revision, ref] of this.regions) {
            const region = ref.deref();
            if (!region) continue;
            const data = shapeData(region.shape);
            known.push([revision, data?.type === "outline" || data?.contour !== undefined]);
            retained.set(revision, region);
        }
        return { known, retained };
    }

    view({ terrain, ...view }: ViewData, retained: ReadonlyMap<number, Region>): ProjectView {
        const below = new Map<string, RegionShape>(), regions = new Map<string, Region>();
        for (const [id, { revision, data, contour }] of terrain.regions) {
            let region = retained.get(revision) ?? this.regions.get(revision)?.deref();
            if (region) {
                const geometry = shapeData(region.shape);
                if (geometry && geometry.type !== "outline" && contour !== undefined) geometry.contour = contour;
            }
            else {
                if (!data) throw Error("Missing terrain element region");
                const { shape, ...layout } = data;
                region = { ...layout, shape: rebuildShape(shape, below, terrain.grid.step / 8) };
                const ref = new WeakRef(region);
                this.regions.set(revision, ref);
                this.collected.register(region, { revision, ref });
            }
            below.set(id, region.shape);
            regions.set(id, region);
        }
        return { ...view, terrain: { ...terrain, grid: createGrid(terrain.grid), regions } };
    }
}

type Outcome = Exclude<Reply, { kind: "started" | "error" | "dropped" }>;
type RequestBody = Request extends infer T ? T extends Request ? Omit<T, "id"> : never : never;

export class TerrainClient {
    private readonly factory: ChannelFactory;
    private channel?: ComputeChannel;
    private failure?: Error;
    private lastId = 0;
    private readonly terrain = new TerrainReceiver();
    private readonly pending = new Map<number, {
        done: (reply?: Outcome) => void;
        error: (error: Error) => void;
        started?: (missing: Missing) => void;
    }>();

    constructor(factory = workerChannel) {
        this.factory = factory;
    }

    private receive(reply: Reply): void {
        const request = this.pending.get(reply.id);
        if (!request) return;
        if (reply.kind === "started") {
            request.started?.(reply.missing);
            return;
        }
        this.pending.delete(reply.id);
        if (reply.kind === "error") request.error(replyError(reply.error));
        else request.done(reply.kind === "dropped" ? undefined : reply);
    }

    private fail(error: Error): void {
        this.failure = error;
        for (const request of this.pending.values()) request.error(error);
        this.pending.clear();
        this.channel?.close();
        this.channel = undefined;
    }

    private request(body: RequestBody, started?: (missing: Missing) => void): Promise<Outcome | undefined> {
        const id = ++this.lastId;
        return new Promise<Outcome | undefined>((done, error) => {
            if (this.failure) return error(this.failure);
            this.channel ??= this.factory(reply => this.receive(reply), reason => this.fail(reason));
            this.pending.set(id, { done, error, started });
            try {
                this.channel.send({ ...body, id });
            }
            catch (cause) {
                this.pending.delete(id);
                error(cause);
            }
        });
    }

    private model(id: number, project: ProjectData, retained: ReadonlyMap<number, Region>): ProjectModel {
        return new ProjectModel(project.design, this.terrain.view(project.view, retained), this, id, project.helpers);
    }

    async generate(design: Design | string, reset: boolean, started: (missing: Missing) => void): Promise<ProjectModel> {
        const { known, retained } = this.terrain.retain();
        const reply = await this.request({ kind: "generate", design, reset, known }, started);
        if (reply?.kind !== "project") throw Error("Missing terrain worker result");
        return this.model(reply.id, reply.project, retained);
    }

    async preview(source: number, design: Design, resolved: ResolvedDesign, coarse: boolean): Promise<ProjectModel | undefined> {
        const { known, retained } = this.terrain.retain();
        const reply = await this.request({ kind: coarse ? "coarse" : "number", source, design, resolved, known });
        if (reply?.kind === "project") return this.model(reply.id, reply.project, retained);
    }

    async below(source: number, through: string): Promise<ProjectView | undefined> {
        const { known, retained } = this.terrain.retain();
        const reply = await this.request({ kind: "below", source, through, known });
        if (reply?.kind === "view") return this.terrain.view(reply.view, retained);
    }

    async reading(source: number, owner: string, field: string, point?: Point): Promise<number | undefined> {
        const reply = await this.request({ kind: "reading", source, owner, field, point });
        if (reply?.kind === "reading") return reply.value;
    }

    async fieldRange(source: number, field: string): Promise<[number, number]> {
        const reply = await this.request({ kind: "fieldRange", source, field });
        if (reply?.kind !== "fieldRange") throw Error("Missing field range response");
        return reply.range;
    }

    async export(source: number, design: Design, image?: ImageExport): Promise<Uint8Array<ArrayBuffer>> {
        const locale = i18n.getLocale();
        const reply = await this.request(image ? { kind: "image", source, design, image, locale } : { kind: "export", source, design, locale });
        if (reply?.kind !== "export") throw Error("Missing export response");
        return reply.bytes;
    }

    hasPendingRequests(): boolean {
        return this.pending.size > 0;
    }

    clearPreviews(): void {
        this.channel?.send({ kind: "clearPreviews" });
    }

    release(source: number): void {
        this.channel?.send({ kind: "release", source });
    }

    close(): void {
        this.fail(Error("Terrain worker closed"));
    }
}

export class ProjectModel {
    readonly design: Design;
    readonly resolved: ResolvedDesign;
    readonly terrain: ProjectView["terrain"];
    readonly issues: ProjectView["issues"];
    readonly objects: ProjectView["objects"];
    readonly client: TerrainClient;
    readonly id: number;
    readonly helpers: number;

    constructor(design: Design, { design: resolved, terrain, issues, objects }: ProjectView, client: TerrainClient, id: number, helpers = 0) {
        this.design = design;
        this.resolved = resolved;
        this.terrain = terrain;
        this.issues = issues;
        this.objects = objects;
        this.client = client;
        this.id = id;
        this.helpers = helpers;
    }

    withPrompt(path: Address, value: string | undefined): ProjectModel {
        return new ProjectModel(copyAt(this.design, path, value), {
            ...this.view(), design: copyAt(this.resolved, path, value)
        }, this.client, this.id, this.helpers);
    }

    view(): ProjectView {
        return { design: this.resolved, terrain: this.terrain, issues: this.issues, objects: this.objects };
    }

    fieldRange(field: string): Promise<[number, number]> {
        return this.client.fieldRange(this.id, field);
    }

    export(image?: ImageExport): Promise<Uint8Array<ArrayBuffer>> {
        return this.client.export(this.id, this.design, image);
    }

    viewBelow(id: string): Promise<ProjectView | undefined> {
        return this.client.below(this.id, id);
    }

    inputAt(owner: string, field: string, point?: Point): Promise<number | undefined> {
        return this.client.reading(this.id, owner, field, point);
    }
}