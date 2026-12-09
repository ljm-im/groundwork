<div class="panel-inset">
    <Part title={i18n.t("common.field")}>
        <PropertySelect
            label={i18n.t("layers.displayField")}
            group={i18n.t("common.field")}
            icon="field"
            value={editor.displayField}
            options={fields}
            choose={field => editor.showField(field)}
        />
        {@render toggle("contours", i18n.t("layers.contours"))}
        {@render toggle("contourLabels", i18n.t("layers.contourValues"), !editor.layers.contours)}
    </Part>
    <Part title={i18n.t("layers.plan")}>
        {#each mapLayers as key (key)}{@render toggle(key, layerNames[key])}{/each}
    </Part>
    <Part title={i18n.t("layers.grid")}>
        {@render toggle("grid", i18n.t("layers.showGrid"))}
        {@render toggle("fineGrid", i18n.t("layers.showSubgrid"))}
        <PropertySelect
            label={i18n.t("layers.spacingMode")}
            value={editor.displayGrid.mode}
            options={gridModes}
            choose={mode => editor.setGrid("mode", mode)}
            attributes={{ "data-grid-setting": "mode" }}
        />
        {#each [editor.displayGrid.mode] as mode (mode)}
            <NumberInput
                {editor}
                kind="literal"
                label={mode === "meters" ? i18n.t("layers.spacing") : i18n.t("layers.targetSpacing")}
                unit={mode === "meters" ? "m" : "px"}
                step={mode === "meters" ? displaySteps.gridUnits : displaySteps.gridPixels}
                attributes={{ "data-grid-setting": mode }}
                setting={{ value: editor.displayGrid[mode], change: value => editor.setGrid(mode, value), validate: spacing }}
            />
        {/each}
    </Part>
</div>

{#snippet toggle(key: Layer, label: string, disabled = false)}
    <CheckboxRow
        {label}
        checked={editor.layers[key]}
        {disabled}
        attributes={{ "data-layer": key }}
        change={value => editor.layer(key, value)}
    />
{/snippet}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { declarationName } from "../state/declarations.ts";
    import { fieldIds, isBuiltin } from "../../core/design/defaults.ts";
    import { displaySteps } from "../../core/design/functionTable.ts";
    import { layerNames } from "../state/layers.ts";
    import { type Layer } from "../types.ts";
    import * as session from "../state/session.svelte.ts";
    import CheckboxRow from "./CheckboxRow.svelte";
    import NumberInput from "./NumberInput.svelte";
    import Part from "./Part.svelte";
    import PropertySelect from "./PropertySelect.svelte";

    let { editor }: { editor: session.Editor } = $props();
    let fields = $derived(fieldIds(editor.project.design.fields).map(id => ({ id, name: declarationName(editor.project.design, "field", id)!, builtin: isBuiltin("field", id) })));
    const gridModes = [{ id: "meters", name: i18n.t("layers.fixedMeters") }, { id: "pixels", name: i18n.t("layers.fixedPixels") }];
    const mapLayers = ["geoNodes", "labels", "objects", "sections", "marks", "issues", "geometry"] as const;
    function spacing(value: number): void {
        if (!Number.isFinite(value) || value <= 0) throw Error(i18n.t("errors.gridSpacing"));
    }
</script>