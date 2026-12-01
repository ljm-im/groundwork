<PropertyPane {editor}>
    {#snippet title()}
        <PropertyTitle
            name={section.label}
            category={i18n.t("common.section")}
            icon="sectionMark"
            rename={label => editor.edit(d => {
                d.sections.find(s => s.id === section.id)!.label = label;
            })}
            copy={() => editor.copySection(section.id)}
            remove={() => editor.removeElement({ kind: "section", id: section.id })}
        />
    {/snippet}
    {#snippet children(tab)}
        {#if tab === "label"}
            <LabelProperties
                {editor}
                target={{ group: "sections", id: section.id }}
                showLabel={section.showLabel ?? true}
                setLabelVisibility={visible => editor.edit(d => {
                    d.sections.find(s => s.id === section.id)!.showLabel = visible;
                })}
            />
        {:else}
            <GeometryInput
                label={i18n.t("common.section")}
                icon="section"
                active={false}
                onclick={() => editor.select({ kind: "section", id: section.id })}
                onmouseenter={() => editor.hoverSelection({ kind: "section", id: section.id })}
                onmouseleave={() => editor.hoverSelection()}
            />
            <PointInput {editor} label={i18n.t("common.start")} holder={holderLayer("endpoints", 0)} />
            <PointInput {editor} label={i18n.t("common.end")} holder={holderLayer("endpoints", 1)} />
        {/if}
    {/snippet}
</PropertyPane>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { holderLayer } from "../../core/edit/selection.ts";
    import * as session from "../state/session.svelte.ts";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";
    import LabelProperties from "./LabelProperties.svelte";
    import GeometryInput from "./GeometryInput.svelte";
    import PointInput from "./PointInput.svelte";

    let { editor }: { editor: session.Editor } = $props();
    let section = $derived(editor.project.design.sections.find(s => s.id === editor.selection?.id)!);
</script>