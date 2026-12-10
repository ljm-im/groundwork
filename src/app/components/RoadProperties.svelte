<PropertyPane {editor}>
    {#snippet title()}
        <PropertyTitle
            name={element.label}
            category={i18n.t("objects.road")}
            icon="road"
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
        {:else}
            <Part>
                <GeometryInput
                    label={i18n.t("objects.centerline")}
                    active={editor.holderSelected("centerline")}
                    reference={{ editor, slot }}
                    onclick={() => editor.openCurve(slot)}
                    redrawLabel={pickLabel}
                    redraw={() => editor.pickOrRedrawCurve(slot.key, i18n.t("objects.centerline"))}
                    redrawing={editor.curveToolActive(slot.key)}
                    onmouseenter={() => editor.hoverHolder("centerline", 0)}
                    onmouseleave={() => editor.hoverSelection()}
                />
                {@render numberInput(width)}
                <CheckboxRow label={i18n.t("objects.grade")} checked={graded} disabled={editor.busy}
                    change={value => editor.setElementGrading(element.id, value)} attributes={{ "data-road-grading": "" }} />
                {#if graded}
                    {@render numberInput(shoulder)}
                    {@render numberInput(smoothing)}
                {/if}
            </Part>
            <Part title={i18n.t("objects.profile")}>
                <FieldRow label={i18n.t("parameters.length")} labelIcon="outputValue"
                    readOnlyValue={displayReading(profile?.length, displaySteps.length, "m")} attributes={{ "data-road-profile": "length" }} />
                <FieldRow label={i18n.t("objects.startHeight")} labelIcon="outputValue"
                    readOnlyValue={displayReading(profile?.startHeight, heightStep, "m")} attributes={{ "data-road-profile": "startHeight" }} />
                <FieldRow label={i18n.t("objects.endHeight")} labelIcon="outputValue"
                    readOnlyValue={displayReading(profile?.endHeight, heightStep, "m")} attributes={{ "data-road-profile": "endHeight" }} />
                <FieldRow label={i18n.t("objects.maxGrade")} labelIcon="outputValue"
                    readOnlyValue={grade === undefined ? "–" : displayReading(grade * 100, .1) + " %"}
                    attributes={{ "data-road-profile": "maxGrade" }} />
            </Part>
        {/if}
    {/snippet}
</PropertyPane>

{#snippet numberInput(spec: typeof width | typeof shoulder | typeof smoothing)}
    <NumberInput {editor} label={i18n.t(spec.label)} unit={spec.unit} step={spec.step}
        address={["elements", index, "object", ...spec.key]} self={"element:" + element.id + "." + spec.key[0]} />
{/snippet}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import { displayReading } from "../../core/design/display.ts";
    import { fieldPrecision, fieldSettings, heightId } from "../../core/design/defaults.ts";
    import { displaySteps, objectParameters } from "../../core/design/functionTable.ts";
    import { findElementBase } from "../../core/design/v5.ts";
    import CheckboxRow from "./CheckboxRow.svelte";
    import FieldRow from "./FieldRow.svelte";
    import GeometryInput from "./GeometryInput.svelte";
    import LabelProperties from "./LabelProperties.svelte";
    import NumberInput from "./NumberInput.svelte";
    import ObjectProblems from "./ObjectProblems.svelte";
    import Part from "./Part.svelte";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";

    let { editor }: { editor: session.Editor } = $props();
    const { width, shoulder, smoothing } = objectParameters.road;
    const pickLabel = i18n.t("objects.pickCenterline");
    let index = $derived(editor.project.design.elements.findIndex(element => element.id === editor.selection?.id));
    let element = $derived(editor.project.design.elements[index]);
    let slot = $derived(editor.curves.slots.get("element:" + element.id + ".centerline.curve")!);
    let base = $derived(findElementBase(editor.project.design, element.id));
    let graded = $derived(!!base && !base.disabled);
    let profile = $derived.by(() => {
        const object = editor.objectResult(element.id);
        return object?.type === "road" ? object : undefined;
    });
    let grade = $derived(profile?.maxGrade);
    let heightStep = $derived(fieldPrecision(fieldSettings(editor.project.design.fields, heightId)));
</script>