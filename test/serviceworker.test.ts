import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const publicRoot = new URL("../public/", import.meta.url);
const source = await readFile(new URL("serviceworker.js", publicRoot), "utf8");
const scope = "https://example.test/groundwork/";
const cacheName = "groundwork-network-first-v1";

type RequestInfo = { url: string; method: string; mode: string; headers: Headers };
type Event = {
    waitUntil: (task: Promise<unknown>) => void;
    request?: RequestInfo;
    respondWith?: (response: Promise<Response>) => void;
};

type WorkerState = {
    entries: Map<string, Map<string, Response>>;
    calls: { url: string; cache: string; }[];
    dispatch: (name: string, event?: Omit<Event, "waitUntil">) => Promise<unknown[]>;
    state: () => { installed: boolean; claimed: boolean; };
    network: (handler: (request: RequestInfo) => Response | Promise<Response>) => (request: RequestInfo) => Response | Promise<Response>;
    request(path?: string, { method, mode, headers } ?: {
        method?: string | undefined;
        mode?: string | undefined;
        headers?: Headers | undefined;
    }): Promise<Response | undefined>;
};

function startWorker(): WorkerState {
    const handlers = new Map<string, (event: Event) => void>(), entries = new Map<string, Map<string, Response>>();
    const calls: { url: string; cache: string }[] = [];
    const key = (request: string | RequestInfo): string => typeof request === "string" ? request : request.url;
    let network: (request: RequestInfo) => Response | Promise<Response> = () => new Response("fresh"), installed = false, claimed = false;
    runInNewContext(source, {
        URL, Headers, Response,
        self: {
            registration: { scope },
            addEventListener: (name: string, handler: (event: Event) => void) => handlers.set(name, handler),
            skipWaiting: async () => {
                installed = true;
            },
            clients: { claim: async () => {
                claimed = true;
            } }
        },
        caches: {
            keys: async () => [...entries.keys()],
            delete: async (name: string) => entries.delete(name),
            open: async (name: string) => {
                if (!entries.has(name)) entries.set(name, new Map());
                return { put: async (request: RequestInfo, response: Response) => entries.get(name)!.set(key(request), response) };
            },
            match: async (request: string | RequestInfo, options: { cacheName: string }) => entries.get(options.cacheName)?.get(key(request))?.clone()
        },
        "fetch": async (request: RequestInfo, options: { cache: string }) => {
            calls.push({ url: request.url, cache: options.cache });
            return network(request);
        }
    });
    function dispatch(name: string, event: Omit<Event, "waitUntil"> = {}): Promise<unknown[]> {
        const tasks: Promise<unknown>[] = [];
        handlers.get(name)!({ ...event, waitUntil: task => tasks.push(task) });
        return Promise.all(tasks);
    }
    return {
        entries, calls, dispatch,
        state: () => ({ installed, claimed }),
        network: (handler: typeof network) => network = handler,
        async request(path = "", { method = "GET", mode = "navigate", headers = new Headers() } = {}) {
            let reply: Promise<Response> | undefined;
            const done = dispatch("fetch", {
                request: { url: new URL(path, scope).href, method, mode, headers },
                respondWith: result => reply = result
            });
            const response = await reply;
            await done;
            return response;
        }
    };
}

function isolation(response: Response): void {
    assert.equal(response.headers.get("Cross-Origin-Opener-Policy"), "same-origin");
    assert.equal(response.headers.get("Cross-Origin-Embedder-Policy"), "require-corp");
}

function offline(): never {
    throw new TypeError("Network unavailable");
}

test("The app prefers the network, caches raw responses and isolates network and cached copies", async () => {
    const worker = startWorker();
    await worker.request();
    worker.network(() => new Response("updated", { headers: { "Content-Type": "text/html" } }));
    const online = (await worker.request())!;
    isolation(online);
    assert.equal(await online.text(), "updated");
    assert.equal(online.headers.get("Content-Type"), "text/html");
    const saved = worker.entries.get(cacheName)!.get(scope)!;
    assert.equal(saved.headers.get("Cross-Origin-Opener-Policy"), null);
    assert.equal(saved.headers.get("Cross-Origin-Embedder-Policy"), null);
    worker.network(() => new Response("server error", { status: 503 }));
    const transient = (await worker.request())!;
    isolation(transient);
    assert.equal(await transient.text(), "updated");
    const noBackup = (await worker.request("uncached.js", { mode: "cors" }))!;
    isolation(noBackup);
    assert.equal(noBackup.status, 503);
    worker.network(offline);
    const fallback = (await worker.request())!;
    isolation(fallback);
    assert.equal(await fallback.text(), "updated");
    assert(worker.calls.every(({ cache }) => cache === "no-cache"));
});

test("A failed navigation tries the cached app root then index and uncached assets fail", async () => {
    const worker = startWorker();
    worker.network(() => new Response("index"));
    await worker.request("index.html");
    worker.network(offline);
    const index = (await worker.request("?index-fallback"))!;
    isolation(index);
    assert.equal(await index.text(), "index");
    assert.equal((await worker.request("no.css", { mode: "cors" }))?.type, "error");
    worker.network(() => new Response("root"));
    await worker.request();
    worker.network(offline);
    const root = (await worker.request("?root-fallback"))!;
    isolation(root);
    assert.equal(await root.text(), "root");
    const empty = startWorker();
    empty.network(offline);
    assert.equal((await empty.request())?.type, "error");
});

test("Caching excludes private and no-store responses and leaves 404 responses current", async () => {
    const worker = startWorker();
    for (const control of ["private", "public, no-store"]) {
        worker.network(() => new Response("uncacheable", { headers: { "Cache-Control": control } }));
        assert.equal(await (await worker.request())?.text(), "uncacheable");
    }
    assert.equal(worker.entries.size, 0);
    await worker.request("a.js", { mode: "cors" });
    worker.network(() => new Response("public"));
    await worker.request("a.js", { mode: "cors" });
    worker.network(() => new Response("gone", { status: 404 }));
    const missing = (await worker.request("a.js", { mode: "cors" }))!;
    isolation(missing);
    assert.equal(missing.status, 404);
    assert.equal(await worker.entries.get(cacheName)!.get(scope + "a.js")!.clone().text(), "public");
});

test("The worker bypasses other paths and origins, range requests, writes and its own script", async () => {
    const worker = startWorker();
    assert.equal(await worker.request("/elsewhere/"), undefined);
    assert.equal(await worker.request("/groundwork-other/"), undefined);
    assert.equal(await worker.request("https://example.org/groundwork/"), undefined);
    assert.equal(await worker.request("a.png", { headers: new Headers({ Range: "bytes=0-8" }) }), undefined);
    assert.equal(await worker.request("", { method: "POST" }), undefined);
    assert.equal(await worker.request("serviceworker.js?new"), undefined);
    assert.deepEqual(worker.calls, []);
});

test("Install and activation take control and remove only old Groundwork caches", async () => {
    const worker = startWorker();
    for (const name of [cacheName, "groundwork-network-first-v0", "ljm-network-first-v1", "another-project"])
        worker.entries.set(name, new Map());
    await worker.dispatch("install");
    await worker.dispatch("activate");
    assert.deepEqual(worker.state(), { installed: true, claimed: true });
    assert.deepEqual([...worker.entries.keys()], [cacheName, "ljm-network-first-v1", "another-project"]);
});

test("The install manifest uses relative paths and ships each icon at its declared size", async () => {
    const manifestText = await readFile(new URL("manifest.json", publicRoot), "utf8");
    const manifest = JSON.parse(manifestText) as {
        id: string; name: string; short_name: string; lang: string; start_url: string; scope: string; display: string;
        display_override: string[];
        icons: { src: string; purpose: string; sizes: string; type: string }[];
    };
    assert.deepEqual([manifest.id, manifest.start_url, manifest.scope], ["./", "./", "./"]);
    assert.deepEqual([manifest.name, manifest.short_name, manifest.lang, manifest.display], ["Groundwork", "Groundwork (石出)", "en", "standalone"]);
    assert.deepEqual(manifest.display_override, ["window-controls-overlay"]);
    assert.match(manifestText, /"short_name"\s*:\s*"Groundwork \(石出\)"/u);
    assert.deepEqual(manifest.icons.map(({ purpose, sizes }) => [purpose, sizes]),
        [["any", "any"], ["any", "192x192"], ["any", "512x512"], ["maskable", "512x512"]]);
    for (const { src, sizes, type } of manifest.icons) {
        assert.match(src, /^\.\/[^.]/);
        const data = await readFile(new URL(src, publicRoot));
        if (type === "image/svg+xml") assert.match(data.toString("utf8"), /^<svg\b/);
        else {
            assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
            assert.equal(data.readUInt32BE(16) + "x" + data.readUInt32BE(20), sizes);
        }
    }
});