<dialog id="grayscale-export" class="dialog" aria-labelledby="grayscale-heading" bind:this={dialog} onclose={close}>
    <h2 id="grayscale-heading">导出灰度图</h2>
    <div class="parameters">
        <PropertySelect label="场" icon="field" group="场" value={field} {options} choose={id => field = id} />
        <FieldRow label="最低值" forInput="image-min" {unit} disabled={!ready}>
            <input id="image-min" type="number" step="any" bind:value={min} disabled={!ready}>
        </FieldRow>
        <FieldRow label="最高值" forInput="image-max" {unit} disabled={!ready} {problem}>
            <input id="image-max" type="number" step="any" bind:value={max} disabled={!ready} aria-invalid={ready && !!problem}>
        </FieldRow>
        <FieldRow label="位深">
            <SegmentedButtons label="位深" options={depths} value={depth} choose={id => {
                depth = id;
            }} showText />
        </FieldRow>
        <FieldRow label="未定义处">
            <SegmentedButtons label="未定义处" options={missingChoices} value={missing} choose={id => {
                missing = id;
            }} showText />
        </FieldRow>
    </div>
    <form method="dialog" onsubmit={save}>
        <button type="button" onclick={() => dialog.close()}>取消</button>
        <button type="submit" disabled={!ready || !!problem}>导出</button>
    </form>
</dialog>

<style>
    .parameters { display: grid; gap: var(--space-1); margin-block: var(--space-3); }
    input { width: 100%; }
</style>

<script lang="ts">
    import { declarationName } from "../state/declarations.ts";
    import { onMount, untrack } from "svelte";
    import { fieldIds, fieldPrecision, fieldSettings, heightId, isBuiltin } from "../../core/design/defaults.ts";
    import { displayReading } from "../../core/design/display.ts";
    import * as session from "../state/session.svelte.ts";
    import { errorText } from "../types.ts";
    import FieldRow from "./FieldRow.svelte";
    import PropertySelect from "./PropertySelect.svelte";
    import SegmentedButtons from "./SegmentedButtons.svelte";

    let { editor, close }: { editor: session.Editor; close: () => void } = $props();
    const depths = [["16", "16 位"], ["8", "8 位"]] as const;
    const missingChoices = [["min", "写最低值"], ["transparent", "透明"]] as const;
    let dialog: HTMLDialogElement;
    let field = $state(untrack(() => editor.displayField)), depth = $state<"16" | "8">("16");
    let missing = $state<"min" | "transparent">("min"), ready = $state(false), loadError = $state<string>();
    let min = $state<number>(), max = $state<number>();
    let declaration = $derived(editor.project && fieldSettings(editor.project.design.fields, field));
    let unit = $derived(declaration?.unit ?? "");
    let options = $derived(editor.project ? fieldIds(editor.project.design.fields)
        .map(id => ({ id, name: declarationName(editor.project!.design, "field", id)!, builtin: isBuiltin("field", id) })) : []);
    let problem = $derived(ready && (min === undefined || max === undefined || max <= min) ? "最高值要大于最低值" : loadError);

    onMount(() => dialog.showModal());
    $effect(() => {
        const project = editor.project, id = field, entry = declaration;
        ready = false;
        loadError = undefined;
        min = max = undefined;
        if (!project || editor.busy) return;
        if (!entry) {
            field = heightId;
            return;
        }
        const precision = fieldPrecision(entry);
        let active = true;
        void project.fieldRange(id).then(([low, high]) => {
            if (!active) return;
            min = limit(low, precision, Math.floor);
            max = limit(high, precision, Math.ceil);
            ready = true;
        }, error => {
            if (active) loadError = "导出失败：" + errorText(error);
        });
        return () => {
            active = false;
        };
    });

    function limit(value: number, precision: number, round: (n: number) => number) {
        const step = value / precision;
        return Number.isFinite(step) ? Number(displayReading(round(step) * precision, precision)) : value;
    }
    function save(event: SubmitEvent) {
        event.preventDefault();
        if (!ready || problem || min === undefined || max === undefined) return;
        dialog.close();
        void editor.files.export({ kind: "grayscale", options: {
            field, min, max, bitDepth: depth === "16" ? 16 : 8, undefined: missing
        } });
    }
</script>