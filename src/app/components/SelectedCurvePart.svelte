{#if curve.nodes[control.index]}
    {@const index = control.index}
    {@const segment = control.role === "segment"}
    {@const name = segment ? i18n.t("common.segment") : i18n.t("common.node")}
    {@const id = curve.nodes[index].id}
    {@const step = segment ? segmentNeighbor : neighbor}
    {@const removable = segment ? segmentRemovalIndex(curve, index) !== undefined : canRemoveNode(curve)}
    <Subitem
        label={name + " " + (index + 1)}
        flush
        selected={editor.vertex?.role === control.role && editor.vertex.index === index}
        curveNode={segment ? undefined : id}
        curveSegment={segment ? id : undefined}
        onmouseenter={() => editor.hoverCurvePart(control)}
        onmouseleave={() => editor.hoverSelection()}
    >
        {#snippet actions()}
            <button
                class="icon-button"
                aria-label={i18n.t("geometry.previous", { name })}
                data-tip={i18n.t("geometry.previous", { name })}
                disabled={step(curve, index, -1) === undefined}
                onclick={() => editor.stepCurvePart(-1, control)}
            ><Icon name="chevronLeft" /></button>
            <button
                class="icon-button"
                aria-label={i18n.t("geometry.next", { name })}
                data-tip={i18n.t("geometry.next", { name })}
                disabled={step(curve, index, 1) === undefined}
                onclick={() => editor.stepCurvePart(1, control)}
            ><Icon name="chevronRight" /></button>
            {#if removable}
                <button
                    class="icon-button danger"
                    aria-label={i18n.t("common.delete", { name })}
                    data-tip={i18n.t("common.delete", { name })}
                    onclick={() => editor.removeCurvePart(editor.selection!, control)}
                ><Icon name="delete" /></button>
            {/if}
        {/snippet}
        {#if values && !segment}{@render values(index, id)}{/if}
        <CurvePartProperties {editor} {curve} {control} />
    </Subitem>
{/if}


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { type Snippet } from "svelte";
    import * as session from "../state/session.svelte.ts";
    import { type Curve } from "../../core/design/v5.ts";
    import { type GeoControl } from "../../core/edit/geoControls.ts";
    import { neighbor, segmentNeighbor } from "../../core/design/path.ts";
    import { canRemoveNode, segmentRemovalIndex } from "../../core/edit/paths.ts";
    import CurvePartProperties from "./CurvePartProperties.svelte";
    import Icon from "./Icon.svelte";
    import Subitem from "./Subitem.svelte";

    type Props = {
        editor: session.Editor;
        curve: Curve;
        values?: Snippet<[number, string]>;
        control: GeoControl;
    };

    let { editor, curve, values, control }: Props = $props();
</script>