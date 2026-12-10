<Part {title}>
    {#snippet actions()}<AddButton
        label={i18n.t("inspector.addOutline")}
        active={editor.toolActive("addOutline", id)}
        action={() => editor.setTool("addOutline", id)}
    />{/snippet}
    {#each outlines.keys() as i (editor.subitemKey(id, "outlines", i))}
        {@const slot = geometrySlot(editor.project.design, id, i)!}
        <Subitem
            label={i18n.t("common.indexedName", { name: i18n.t("common.outline"), index: i + 1 })}
            open={editor.subitemOpen(id, "outlines", i)}
            onclick={() => editor.toggleSubitem(id, "outlines", i)}
            outline={editor.curves.source(slot).curve.nodes[0].id}
            selected={editor.holderSelected("outlines", i)}
            onmouseenter={() => editor.hoverHolder("outlines", i)}
            onmouseleave={() => editor.hoverSelection()}
            reference={{ editor, slot }}
        >
            {#snippet actions()}
                {#if outlines.length > 1}
                    <button
                        class="icon-button danger"
                        aria-label={i18n.t("inspector.deleteOutline")}
                        data-tip={i18n.t("inspector.deleteOutline")}
                        onclick={() => editor.removeOutline(id, i)}
                    ><Icon name="delete" /></button>
                {/if}
            {/snippet}
            <GeometryInput
                label={i18n.t("common.curve")}
                active={false}
                onclick={() => editor.openCurve(slot)}
                onmouseenter={() => editor.hoverHolder("outlines", i, true)}
                onmouseleave={() => editor.hoverSelection()}
                redraw={() => editor.pickOrRedrawCurve(slot.key, i18n.t("common.outline"))}
                redrawLabel={i18n.t("common.selectOrRedraw", { name: i18n.t("common.outline") })}
                redrawing={editor.curveToolActive(slot.key)}
                reference={{ editor, slot, name: i18n.render(slot.holder!.label!) }}
            />
        </Subitem>
    {/each}
</Part>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import { geometrySlot } from "../../core/design/curveReferences.ts";
    import { type Held } from "../../core/design/v5.ts";
    import AddButton from "./AddButton.svelte";
    import GeometryInput from "./GeometryInput.svelte";
    import Icon from "./Icon.svelte";
    import Part from "./Part.svelte";
    import Subitem from "./Subitem.svelte";

    let { editor, id, title, outlines }: { editor: session.Editor; id: string; title: string; outlines: Held[] } = $props();
</script>