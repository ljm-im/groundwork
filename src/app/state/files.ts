import * as i18n from "../i18n.svelte.ts";
import { declarationName } from "./declarations.ts";
import { flushSync } from "svelte";
import { History } from "../../core/edit/history.ts";
import { serializeDesign } from "../../core/design/model.ts";
import { createDesign } from "./defaultNames.ts";
import { type ImageExport } from "../../core/export/images.ts";
import { type Design, errorText } from "../types.ts";
import { FileWrites, type WriteHandle, writeFile } from "./fileWrites.ts";
import { commitFocusedInput } from "./pendingInput.ts";
import * as session from "./session.svelte.ts";

const draftKey = "terrain-editor/unsaved-v1";
const types = [{ description: i18n.t("files.designType"), accept: { "application/json": [".json"] } }];
const zipTypes = [{ description: i18n.t("export.materials"), accept: { "application/zip": [".zip"] } }];
const pngTypes = [{ description: i18n.t("files.pngType"), accept: { "image/png": [".png"] } }];
const permissionWarning = i18n.t("files.permissionWarning");

type DesignHandle = WriteHandle & {
    name: string;
    getFile(): Promise<File>;
    requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
};
declare global {
    interface Window {
        showOpenFilePicker?: (options: { types: typeof types; multiple: boolean }) => Promise<DesignHandle[]>;
        showSaveFilePicker?: (options: { types: typeof types | typeof zipTypes | typeof pngTypes; suggestedName: string }) => Promise<DesignHandle>;
    }
}

export type FileAction = "new" | "open";
export type SaveState = "saved" | "dirty" | "saving" | "failed";

function cancelled(error: unknown): boolean {
    return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

export class DesignFiles {
    private editor: session.Editor;
    readonly supported = typeof window !== "undefined" && typeof window.showOpenFilePicker === "function" && typeof window.showSaveFilePicker === "function";
    private handle: DesignHandle | null = null;
    private writable = false;
    private original: string | null = null;
    private unbound = false;
    private suggestedName = "project.json";
    private choosingSaveFor: History | null = null;
    private rebindingFor: History | null = null;
    private choosingExport = false;
    private writes = new FileWrites();

    constructor(editor: session.Editor) {
        this.editor = editor;
    }
    async start(): Promise<void> {
        if (!this.supported) return;
        let stored: string | null;
        try {
            stored = localStorage.getItem(draftKey);
        }
        catch {
            return;
        }
        if (stored === null) return;
        try {
            const draft: unknown = JSON.parse(stored);
            if (!draft || typeof draft !== "object" || !("text" in draft) || typeof draft.text !== "string")
                throw Error(i18n.t("files.missingDesign"));
            const filename = "filename" in draft && typeof draft.filename === "string" && draft.filename || "project.json";
            const unbound = "unbound" in draft && draft.unbound === true;
            const dirty = !unbound || !("dirty" in draft) || draft.dirty !== false;
            const pending = "pending" in draft && typeof draft.pending === "string" ? draft.pending : undefined;
            await this.restore(draft.text, filename, unbound, dirty, pending);
        }
        catch (error) {
            this.editor.message(i18n.t("files.draftFailed", { reason: errorText(error) }));
        }
    }
    remember(pending?: Design | string): void {
        const e = this.editor, keep = this.unbound || e.dirty || pending !== undefined;
        try {
            if (keep) localStorage.setItem(draftKey, JSON.stringify({
                text: e.history.states[e.history.index], date: new Date().toISOString(), filename: e.filename,
                pending: typeof pending === "string" ? pending : pending && serializeDesign(pending),
                ...(this.unbound && { unbound: true, dirty: e.history.dirty })
            }));
            else localStorage.removeItem(draftKey);
        }
        catch {
            if (keep) e.message(i18n.t("files.draftUnavailable"));
        }
    }
    private status(state: SaveState): void {
        const e = this.editor;
        e.saveState = state;
        e.dirty = e.history.dirty || state === "saving" || state === "failed";
        this.remember();
    }
    syncHistory(changed: boolean): void {
        const e = this.editor;
        if (changed) {
            this.original = null;
            if (this.handle && this.writable && this.rebindingFor !== e.history) {
                void this.writeTo(this.handle);
                return;
            }
        }
        if (e.saveState === "saving" || !changed && e.saveState === "failed") this.status(e.saveState);
        else this.status(e.history.dirty || this.handle && !this.writable ? "dirty" : "saved");
    }
    private restore(text: string, filename: string, unbound: boolean, dirty: boolean, pending?: string): Promise<void> | undefined {
        const e = this.editor;
        return e.working(i18n.t("files.restoringDraft"), async () => {
            let recovered = false;
            if (pending !== undefined) {
                try {
                    await this.install(pending, filename, { unbound, recovered: "dirty" });
                    recovered = true;
                }
                catch {
                    // A staged edit can fail worker validation. The previous draft is still available.
                }
            }
            if (!recovered) await this.install(text, filename, { unbound, recovered: dirty ? "dirty" : "clean" });
            e.message(i18n.t("files.restoredDraft"));
        }, error => e.message(i18n.t("files.draftFailed", { reason: errorText(error) })));
    }
    private install(design: Design | string, filename: string, source: {
        handle?: DesignHandle; writable?: boolean; original?: string; unbound?: boolean; recovered?: "clean" | "dirty";
    } = {}): Promise<void> {
        const e = this.editor;
        return session.timed("terrain-editor:first", async () => {
            const project = await e.replace(design, true);
            const history = new History(project.design);
            if (source.recovered === "dirty") history.saved = "";
            const original = source.original !== undefined && typeof design === "string" &&
                serializeDesign(project.design) === JSON.stringify(JSON.parse(design)) ? source.original : null;
            this.writes.reset();
            this.handle = source.handle ?? null;
            this.writable = source.writable ?? false;
            this.original = original;
            this.unbound = source.unbound ?? false;
            this.suggestedName = source.recovered && !this.unbound ? filename : "project.json";
            this.choosingSaveFor = null;
            this.rebindingFor = null;
            e.history = history;
            e.filename = filename;
            e.saveState = "saved";
            e.syncHistory();
            flushSync();
        });
    }
    async choose(action: FileAction, confirmed = false): Promise<void> {
        const e = this.editor;
        if (!this.supported || e.busy || e.gesture) return;
        commitFocusedInput();
        if (e.busy) await e.finishWork();
        if (e.busy || e.gesture) return;
        if (e.history?.dirty && !confirmed) {
            e.fileRequest = action;
            return;
        }
        const label = action === "new" ? i18n.t("files.creating") : i18n.t("files.opening");
        return e.working(label, async () => {
            if (action === "new") {
                const box = e.map?.canvas?.getBoundingClientRect();
                await this.install(createDesign(box && [box.width * .1, box.height * .9]), i18n.t("common.unnamed"), { unbound: true });
                e.message(i18n.t("files.created"));
            }
            else {
                const [handle] = await window.showOpenFilePicker!({ types, multiple: false });
                await this.open(handle);
            }
        }, error => {
            if (!cancelled(error)) e.message(i18n.t(action === "new" ? "files.createFailed" : "files.openFailed", { reason: errorText(error) }));
        });
    }
    private async permission(handle: DesignHandle): Promise<boolean> {
        try {
            return await handle.requestPermission({ mode: "readwrite" }) === "granted";
        }
        catch {
            return false;
        }
    }
    async open(handle: DesignHandle): Promise<void> {
        const writable = await this.permission(handle);
        const file = await handle.getFile();
        // Keep a UTF-8 BOM, original whitespace and line endings for an untouched design.
        const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await file.arrayBuffer());
        await this.install(text.replace(/^\uFEFF/, ""), file.name, { handle, writable, original: text });
        this.editor.message(writable ? i18n.t("files.opened", { name: file.name }) : permissionWarning);
    }
    private writeTo(target: DesignHandle, manual = false, bind = false): Promise<void> {
        const e = this.editor, handle = this.handle, history = e.history;
        const canonical = history.states[history.index];
        this.status("saving");
        return this.writes.request(target, bind ? canonical : this.original ?? canonical, result => {
            if (history !== e.history || handle !== this.handle) return;
            if (!result.ok) {
                this.status("failed");
                e.message(i18n.t("files.saveFailed", { reason: errorText(result.error) }));
                return;
            }
            if (bind) {
                this.handle = target;
                this.writable = true;
                this.unbound = false;
                this.original = null;
                this.rebindingFor = null;
                e.filename = target.name;
            }
            history.saved = canonical;
            // Edits made while the new file was being written follow it after close.
            if (!this.writable) this.status("dirty");
            else if (history.dirty) void this.writeTo(target, manual);
            else {
                this.status("saved");
                if (manual || e.toast?.text === permissionWarning || e.toast?.text.startsWith(i18n.t("files.saveFailed", { reason: "" }))) e.message(i18n.t("files.saved", { name: e.filename }));
            }
        });
    }
    async export(image?: ImageExport): Promise<void> {
        const e = this.editor;
        if (!this.supported || !e.project || e.busy || e.gesture || e.fileRequest || this.choosingExport) return;
        const history = e.history, baseName = this.unbound ? "project" : e.filename.replace(/\.json$/i, "") || "project";
        const report = (error: unknown): void => e.message(i18n.t("files.exportFailed", { reason: errorText(error) }));
        this.choosingExport = true;
        try {
            const suffix = !image ? i18n.t("export.materialsSuffix") : image.kind === "relief" ? i18n.t("export.reliefSuffix") :
                "-" + (declarationName(e.project.design, "field", image.options.field) ?? i18n.t("common.field")).replace(/[<>:"/\\|?*]/g, "-") + ".png";
            commitFocusedInput();
            const target = await window.showSaveFilePicker!({ types: image ? pngTypes : zipTypes, suggestedName: baseName + suffix });
            if (e.busy) await e.finishWork();
            if (history !== e.history || e.busy || e.gesture || e.fileRequest) return;
            const project = e.project;
            e.toast = null;
            await e.working(i18n.t("files.exporting"), async () => {
                await writeFile(target, await project.export(image));
                e.message(i18n.t("files.exported", { name: target.name }));
            }, report);
        }
        catch (error) {
            if (history === e.history && !cancelled(error)) report(error);
        }
        finally {
            this.choosingExport = false;
        }
    }

    async save(saveAs = false): Promise<void> {
        const e = this.editor;
        if (!e.project || e.busy || e.gesture || e.fileRequest) return;
        const history = e.history, handle = this.handle;
        if (this.choosingSaveFor === history) return;
        const pick = saveAs || !handle;
        if (pick && !this.supported) return;
        if (pick) this.choosingSaveFor = history;
        try {
            commitFocusedInput();
            if (pick) {
                const target = await window.showSaveFilePicker!({ types, suggestedName: handle ? e.filename : this.suggestedName });
                if (e.busy) await e.finishWork();
                if (history !== e.history || handle !== this.handle || e.busy || e.gesture || e.fileRequest) return;
                this.rebindingFor = history;
                await this.writeTo(target, true, true);
            }
            else {
                if (e.busy) await e.finishWork();
                if (e.busy || history !== e.history || handle !== this.handle) return;
                const writable = await this.permission(handle);
                if (history !== e.history || handle !== this.handle) return;
                this.writable = writable;
                if (!writable) {
                    if (e.saveState !== "saving") this.status("dirty");
                    e.message(permissionWarning);
                    return;
                }
                await this.writeTo(handle, true);
            }
        }
        catch (error) {
            if (history === e.history && !cancelled(error)) {
                this.status("failed");
                e.message(i18n.t("files.saveFailed", { reason: errorText(error) }));
            }
        }
        finally {
            if (pick && this.choosingSaveFor === history) this.choosingSaveFor = null;
            if (pick && this.rebindingFor === history) this.rebindingFor = null;
        }
    }
}