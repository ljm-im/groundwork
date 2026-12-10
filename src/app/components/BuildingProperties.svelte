<PropertyPane {editor}>
    {#snippet title()}
        <PropertyTitle
            name={element.label}
            category={i18n.t("objects.building")}
            icon="building"
            rename={label => editor.edit(d => {
                d.elements[index].label = label;
            })}
            copy={() => editor.copyObject(element.id)}
            remove={() => editor.removeElement({ kind: "element", id: element.id })}
        />
    {/snippet}
    {#snippet children(tab)}
        {#if tab === "label"}
            <LabelProperties
                {editor}
                target={{ group: "elements", id: element.id }}
                showLabel={element.showLabel ?? true}
                setLabelVisibility={visible => editor.edit(d => {
                    d.elements[index].showLabel = visible;
                })}
            />
        {:else if tab === "issues"}
            <ObjectProblems {editor} />
        {:else if element.object.type === "building"}
            <OutlineProperties {editor} id={element.id} outlines={element.object.outlines} title={i18n.t("common.outline")} />
            <Part>
                {@render numberInput(floor)}
                {@render numberInput(height)}
                <CheckboxRow label={i18n.t("objects.grade")} checked={enabled} disabled={editor.busy}
                    change={value => editor.setElementGrading(element.id, value)} attributes={{ "data-building-grading": "" }} />
                {#if enabled}{@render numberInput(apron)}{/if}
            </Part>
            <Part title={i18n.t("objects.site")}>
                <FieldRow label={i18n.t("objects.area")} labelIcon="outputValue"
                    readOnlyValue={displayReading(result?.area, .1, "m²")} attributes={{ "data-building-site": "area" }} />
                {#if enabled}
                    <FieldRow label={i18n.t("objects.maxCut")} labelIcon="outputValue"
                        readOnlyValue={displayReading(result?.maxCut, heightStep, "m")} attributes={{ "data-building-site": "maxCut" }} />
                    <FieldRow label={i18n.t("objects.maxFill")} labelIcon="outputValue"
                        readOnlyValue={displayReading(result?.maxFill, heightStep, "m")} attributes={{ "data-building-site": "maxFill" }} />
                {/if}
            </Part>
        {/if}
    {/snippet}
</PropertyPane>

{#snippet numberInput(spec: NumericParameter)}
    <NumberInput {editor} label={i18n.t(spec.label)} unit={spec.unit} step={parameterStep(spec, heightField)}
        address={["elements", index, "object", ...spec.key]} self={"element:" + element.id + "." + spec.key[0]} />
{/snippet}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import { displayReading } from "../../core/design/display.ts";
    import { fieldPrecision, fieldSettings, heightId } from "../../core/design/defaults.ts";
    import { objectParameters, parameterStep, type NumericParameter } from "../../core/design/functionTable.ts";
    import { findElementBase } from "../../core/design/v5.ts";
    import CheckboxRow from "./CheckboxRow.svelte";
    import FieldRow from "./FieldRow.svelte";
    import LabelProperties from "./LabelProperties.svelte";
    import NumberInput from "./NumberInput.svelte";
    import ObjectProblems from "./ObjectProblems.svelte";
    import OutlineProperties from "./OutlineProperties.svelte";
    import Part from "./Part.svelte";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";

    let { editor }: { editor: session.Editor } = $props();
    const { floor, height, apron } = objectParameters.building;
    let index = $derived(editor.project.design.elements.findIndex(element => element.id === editor.selection?.id));
    let element = $derived(editor.project.design.elements[index]);
    let base = $derived(findElementBase(editor.project.design, element.id));
    let enabled = $derived(!!base && !base.disabled);
    let result = $derived.by(() => {
        const object = editor.objectResult(element.id);
        return object?.type === "building" ? object : undefined;
    });
    let heightField = $derived(fieldSettings(editor.project.design.fields, heightId));
    let heightStep = $derived(fieldPrecision(heightField));
</script>