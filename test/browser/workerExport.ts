import { exportLocale } from "../localization.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseDesign } from "../../src/core/design/model.ts";
import { exportProject } from "../../src/core/export.ts";
import { Project } from "../../src/core/project.ts";
import { decodePng, decodePreview, readNpy, readProject, readZip } from "../exportFiles.ts";
import { addLayer, fixtureCurve, fixtureMark, openCurve, rect, syntheticDesign } from "../scenarios.ts";
import { createBrowserServer } from "./chromium.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export async function checkWorkerExport(url: string, commit: string, shared: boolean): Promise<void> {
    const design = syntheticDesign(), authored = "导出时尚未保存的项目描述。", filename = "交付 A.zip";
    const scene = "export-terrain", output = "已导出“" + filename + "”";
    design.prompt = "打开文件时的项目描述。";
    design.geoNodes[0].function = { type: "ground", value: 4.12532 };
    design.marks.push(fixtureMark(design, { id: "A", kind: "text", label: "A", point: [2.1234, 3.5678], follow: "map" }));
    const centerline = fixtureCurve(design, { curve: openCurve([{ p: [-10, 7] }, { p: [0, 8] }, { p: [10, 7] }], "auto") });
    assert("curve" in centerline);
    design.elements.push({ id: "road-1", label: "道路 1", object: { type: "road", centerline, width: "{input:A}" } });
    await withCurveMap(url, scene, async ({ cdp, click, evaluate, idle, saved, wait, text, disk, fileAction }) => {
        const read = async (name = filename): Promise<Uint8Array<ArrayBuffer>> => Uint8Array.from(await evaluate(async name => {
            const root = await navigator.storage.getDirectory(), handle = await root.getFileHandle(name);
            return Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
        }, name));
        const snapshot = (): Promise<{
            index: number;
            saved: string;
            states: string[];
            filename: string;
            saveState: import("../../src/app/state/files.ts").SaveState;
        }> => evaluate(() => {
            const e = window.curveMapProbe.editor!;
            return { index: e.history.index, saved: e.history.saved, states: e.history.states, filename: e.filename, saveState: e.saveState };
        });
        await evaluate(value => {
            window.probe.fail = true;
            window.curveMapProbe.editor!.describe({ group: "design" }, value);
        }, authored);
        await wait(() => document.querySelector("#dirty-dot")?.getAttribute("aria-label") === "保存失败");
        const pending = await snapshot();
        assert.equal(JSON.parse(pending.states[pending.index]).prompt, authored);
        assert.equal(JSON.parse(await disk()).prompt, design.prompt);

        const state = await evaluate(async () => {
            const { project } = window.curveMapProbe.editor!, array = project.terrain.fields.height.values;
            return { isolated: crossOriginIsolated, shared: typeof SharedArrayBuffer !== "undefined" && array.buffer instanceof SharedArrayBuffer,
                issues: project.issues, ...await window.terrainFieldHashes!() };
        });
        assert.deepEqual([state.isolated, state.shared, state.helpers > 0], [shared, shared, shared]);
        await evaluate(filename => {
            window.probe.fail = false;
            window.probe.cancel = true;
            window.probe.saveName = filename;
            const pick = window.showSaveFilePicker!.bind(window);
            window.showSaveFilePicker = options => {
                const accept = options.types[0].accept;
                if (!("application/zip" in accept) || !accept["application/zip"].includes(".zip")) throw Error("Missing ZIP file filter");
                return pick(options);
            };
        }, filename);

        const writes = await evaluate(() => window.probe.writes);
        await fileAction("export");
        await idle();
        assert.deepEqual(await evaluate(() => window.probe.suggestions), [scene + "-建模资料.zip"]);
        assert.equal(await evaluate(() => window.probe.writes), writes);
        assert.deepEqual(await snapshot(), pending);

        await evaluate(() => {
            window.probe.cancel = false;
            window.probe.hold = true;
        });
        await fileAction("export");
        await wait(() => window.probe.release !== null && document.querySelector("#toast")?.textContent === "正在导出…");
        await click("#menu-file");
        assert(await evaluate(() => !!document.querySelector(".inspector[inert]") &&
            [...document.querySelectorAll<HTMLButtonElement>(".topbar-menu button, #undo, #redo")].every(button => button.disabled)));
        await click("#menu-file");
        assert.deepEqual(await snapshot(), pending);
        await evaluate(() => window.probe.release!());
        await wait(message => document.querySelector("#toast")?.textContent === message, output);
        assert.equal(await text("#toast"), output);
        assert.deepEqual(await snapshot(), pending);

        const project = new Project(parseDesign({ ...design, prompt: authored }));
        const { values, defined } = project.terrain.fields.height;
        const hash = (data: Float32Array | Uint8Array): string =>
            createHash("sha256").update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)).digest("hex");
        assert.deepEqual(state.fields.height, { values: hash(values), defined: hash(defined) });
        assert.deepEqual(state.issues, JSON.parse(JSON.stringify(project.issues)));

        const bytes = await read(), actual = readZip(bytes), expected = readZip(await exportProject(project, commit, exportLocale));
        assert.deepEqual([...actual.keys()], [...expected.keys()]);
        const manifest = readProject(actual);
        assert.equal(manifest.prompt, authored);
        const road = manifest.objects[0];
        assert.equal(road.id, "road-1");
        assert(road.type === "object.road" && road.centerline.every(([, , z]) => z !== null));
        for (const [path, data] of expected) {
            const file = actual.get(path)!;
            if (path === "preview.png") assert.deepEqual(decodePreview(file), decodePreview(data));
            else assert.deepEqual(file, data, path);
        }

        if (shared) {
            const editedName = "交付 B.zip", newValue = 11, numeric = "[data-input=A] .numeric-edit";
            await click("[data-tab=inputs]");
            await click("[data-input=A] .numeric-face");
            await wait(selector => document.activeElement?.matches(selector), numeric);
            await evaluate(() => document.getSelection()!.selectAllChildren(document.activeElement!));
            await cdp("Input.insertText", { text: String(newValue) });
            assert.equal(await text(numeric), String(newValue));
            assert.deepEqual(await snapshot(), pending);

            await evaluate(name => {
                window.probe.saveName = name;
                const pick = window.showSaveFilePicker!.bind(window);
                window.showSaveFilePicker = options => {
                    if (window.curveMapProbe.editor!.finishWork()) window.probe.events.push("export-picker-during-edit");
                    return pick(options);
                };
            }, editedName);
            await fileAction("export");
            await wait(name => document.querySelector("#toast")?.textContent === "已导出“" + name + "”", editedName);
            await saved();
            assert(await evaluate(() => window.probe.events.includes("export-picker-during-edit")));
            const committed = await snapshot();
            assert.equal(committed.index, pending.index + 1);

            const editedBytes = await read(editedName), edited = readZip(editedBytes), info = readProject(edited);
            const editedDesign = parseDesign(new TextDecoder().decode(edited.get(info.source.design)!));
            assert.equal(editedDesign.inputs.A.value, newValue);
            const index = project.terrain.grid.index(-14, -8);
            const before = readNpy(actual.get(info.terrain.heights.file)!).view.getFloat32(index * 4, true);
            const changed = readNpy(edited.get(info.terrain.heights.file)!).view.getFloat32(index * 4, true);
            assert.notEqual(changed, before);
            assert.equal(changed, new Project(editedDesign).terrain.fields.height.values[index]);

            await evaluate(() => {
                const pick = window.showSaveFilePicker!.bind(window);
                window.showSaveFilePicker = async options => {
                    const handle = await pick(options), create = handle.createWritable.bind(handle);
                    handle.createWritable = async () => {
                        const stream = await create(), write = stream.write.bind(stream);
                        stream.write = async contents => {
                            if (typeof contents !== "string") await write(contents.subarray(0, 32));
                            throw Error("文件写入中断");
                        };
                        return stream;
                    };
                    return handle;
                };
            });
            await fileAction("export");
            await wait(() => document.querySelector("#toast")?.textContent === "导出失败：文件写入中断");
            await idle();
            assert.deepEqual(await read(editedName), editedBytes);
            assert.deepEqual(await snapshot(), committed);

            await evaluate(async () => {
                await window.curveMapProbe.editor!.files.choose("new", true);
                window.probe.cancel = true;
            });
            await fileAction("export");
            await idle();
            assert.equal(await evaluate(() => window.probe.suggestions.at(-1)), "project-建模资料.zip");
        }
    }, design);
}

declare global {
    interface Window { releaseImageRange?: () => void }
}

export function checkImageExport(url: string): Promise<void> {
    const design = syntheticDesign("ground");
    design.fields.F = { label: "基质", unit: "%", precision: .25 };
    design.fields.U = { label: "空场" };
    design.geoNodes = [
        addLayer(design, "G", rect(0, 0, 8, 6), { type: "ground", value: .125 }),
        addLayer(design, "A", rect(0, 0, 3, 6), { type: "ground", value: -.125 }, "F"),
        addLayer(design, "B", rect(3, 0, 6, 6), { type: "ground", value: .625 }, "F")
    ];
    return withCurveMap(url, "round46-image-export", async ({ click, evaluate, fileAction, idle, screenshot, text, wait }) => {
        const dialog = "#grayscale-export", submit = dialog + " button[type=submit]";
        await click("[data-tab=layers]");
        await click("[aria-label=显示的场]");
        await click(".choices [data-option=F]");
        await evaluate(() => {
            const project = window.curveMapProbe.editor!.project, loadRange = project.fieldRange.bind(project);
            project.fieldRange = field => new Promise((resolve, reject) => {
                window.releaseImageRange = () => {
                    project.fieldRange = loadRange;
                    void loadRange(field).then(resolve, reject);
                };
            });
        });
        await fileAction("grayscale");
        await wait(() => window.releaseImageRange);
        assert(await evaluate(() => [...document.querySelectorAll<HTMLInputElement>("#image-min, #image-max")].every(input => input.disabled)));
        assert.equal(await text(dialog + " [aria-label=场]"), "基质");
        await evaluate(() => window.releaseImageRange!());
        const range = (): Promise<number[]> => evaluate(() => ["#image-min", "#image-max"].map(s => document.querySelector<HTMLInputElement>(s)!.valueAsNumber));
        const ready = (): Promise<void> => wait(() => !document.querySelector<HTMLInputElement>("#image-min")?.disabled);
        const selectField = async (id: string): Promise<void> => {
            await click(dialog + " [aria-label=场]");
            await click(dialog + " .choices [data-option=" + id + "]");
            await ready();
        };
        await ready();
        assert.deepEqual(await range(), [-.25, .75]);
        assert(await evaluate(() => document.querySelector("[aria-label='16 位']")?.getAttribute("aria-pressed") === "true" &&
            document.querySelector("[aria-label=写最低值]")?.getAttribute("aria-pressed") === "true"));
        assert.deepEqual(await evaluate(() => [...document.querySelectorAll("#grayscale-export input")].map(input =>
            input.closest(".parameter-row")?.querySelector(".unit")?.textContent)), ["%", "%"]);
        await selectField("U");
        assert.deepEqual(await range(), [0, 0]);
        assert.equal(await text(dialog + " .parameter-error"), "最高值要大于最低值");
        assert(await evaluate(s => document.querySelector<HTMLButtonElement>(s)!.disabled, submit));
        await selectField("height");
        assert.deepEqual(await range(), [.1, .2]);
        await selectField("F");
        assert.deepEqual(await range(), [-.25, .75]);
        await evaluate(() => {
            const picker = window.showSaveFilePicker!.bind(window);
            window.showSaveFilePicker = options => {
                if (document.querySelector("#grayscale-export[open]")) throw Error("The dialog should close before the picker opens");
                const accept = options.types[0].accept;
                if (!("image/png" in accept) || !accept["image/png"].includes(".png")) throw Error("Missing PNG file filter");
                return picker(options);
            };
            window.probe.saveName = "A.png";
        });
        await screenshot("grayscale-export");
        await click(dialog + " button[aria-label='8 位']");
        await click(dialog + " button[aria-label=透明]");
        await click(submit);
        await wait(() => document.querySelector("#toast")?.textContent === "已导出“A.png”");
        await idle();
        const read = async (name: string): Promise<Uint8Array<ArrayBuffer>> => Uint8Array.from(await evaluate(async name => {
            const entry = await (await navigator.storage.getDirectory()).getFileHandle(name);
            return Array.from(new Uint8Array(await (await entry.getFile()).arrayBuffer()));
        }, name));
        const gray = decodePng(await read("A.png"));
        assert.deepEqual([gray.width, gray.height, gray.bitDepth, gray.colorType], [8, 6, 8, 4]);
        assert.equal(gray.internationalText?.keyword, "groundwork");
        assert.deepEqual(JSON.parse(gray.internationalText!.value), {
            format: "groundwork-field-image", version: 1, field: "F", label: "基质", unit: "%", min: -.25, max: .75,
            bitDepth: 8, undefined: "transparent", origin: [.5, 5.5], step: 1, rowOrder: "north-to-south"
        });
        assert.deepEqual([...gray.pixels.subarray(0, 16)], [32, 255, 32, 255, 32, 255, 223, 255, 223, 255, 223, 255, 0, 0, 0, 0]);
        await evaluate(() => window.probe.saveName = "B.png");
        await fileAction("relief");
        await wait(() => document.querySelector("#toast")?.textContent === "已导出“B.png”");
        const preview = readZip(await exportProject(new Project(parseDesign(design)), "", exportLocale)).get("preview.png")!;
        assert.deepEqual(decodePreview(await read("B.png")), decodePreview(preview));
        assert.deepEqual(await evaluate(() => window.probe.suggestions), ["round46-image-export-基质.png", "round46-image-export-晕渲.png"]);
    }, design);
}

export async function checkUnsharedExport(): Promise<void> {
    const server = await createBrowserServer(false);
    try {
        await server.listen();
        const commit: string = JSON.parse(server.config.define!.__GROUNDWORK_COMMIT__);
        await checkWorkerExport(server.resolvedUrls!.local[0], commit, false);
    }
    finally {
        await server.close();
    }
}