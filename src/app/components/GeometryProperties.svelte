<PropertyPane {editor}>
    {#snippet title()}
        <PropertyTitle
            name={item.label}
            icon={geometryIcon(item)}
            {category}
            label={i18n.t("geometry.name", { name: category })}
            rename={label => editor.edit(d => {
                d.geometry[id].label = label;
            })}
            redraw={() => pointTarget || "point" in item ? editor.movePointOnMap(pointTarget ?? id) : editor.redrawGeometry(id)}
            redrawLabel={pointSlot ? i18n.t("common.selectOrMove", { name: i18n.render(pointSlot.label).split(".").at(-1) }) : "point" in item ? i18n.t("geometry.movePoint") :
                slot ? i18n.t("common.selectOrRedraw", { name: i18n.t(placementRedrawLabel(slot)) }) : undefined}
            redrawing={pointTarget || "point" in item ? editor.pointToolActive(pointTarget ?? id) : editor.curveToolActive(slot?.key ?? curveKey(id))}
            copy={() => editor.duplicateGeometry(id)}
            remove={() => editor.removeElement({ kind: "geometry", id })}
        />
    {/snippet}
    <CheckboxRow
        label={i18n.t("geometry.independent")}
        checked={!!item.independent}
        change={value => editor.setGeometryIndependent(id, value)}
    />
    {#if "curve" in item}
        <SelectedCurvePart {editor} curve={item.curve} control={control(item.curve, "vertex", nodeId)}>
            {#snippet values(index, nodeId)}
                {#if profile && profile.curve.nodes[index]}
                    {@const { holder, node, curve, name } = profile}
                    <Part title={name}>
                        {#each nodeQuantities(profileGroups[holder.group].kind) as quantity (quantity)}
                            {@const address = [holder.group, holder.index, ...nodeQuantityPath(nodeId, quantity)]}
                            {@const label = quantity === "slope" ? i18n.t("common.slope") : holder.group === "lines" ? i18n.t("common.increment") : i18n.t("builtin.field.height")}
                            {#if !needsNodeValue(curve, index)}
                                <CheckboxRow
                                    label={i18n.t("geometry.overrideInterpolation", { name: label })}
                                    checked={!interpolates(curve.nodes[index], quantity)}
                                    change={value => editor.setNodeOverride(slot!.key, index, quantity, value)}
                                />
                            {/if}
                            <Parameter {editor} {node} {address} />
                        {/each}
                    </Part>
                {/if}
            {/snippet}
        </SelectedCurvePart>
        <SelectedCurvePart {editor} curve={item.curve} control={control(item.curve, "segment", segmentId)} />
    {/if}
</PropertyPane>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import { isElementBase, type Curve, type GeometryObject } from "../../core/design/v5.ts";
    import { geometryPath, type GeoControl } from "../../core/edit/geoControls.ts";
    import { curveKey, memberLabel, nodeQuantities, nodeQuantityPath, profileGroups } from "../../core/design/curveReferences.ts";
    import { interpolates, needsNodeValue } from "../../core/design/polyline.ts";
    import { placementRedrawLabel, pointSlotForSelection } from "../../core/edit/selection.ts";
    import CheckboxRow from "./CheckboxRow.svelte";
    import { geometryIcon } from "../state/inspector.ts";
    import * as session from "../state/session.svelte.ts";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";
    import SelectedCurvePart from "./SelectedCurvePart.svelte";
    import Part from "./Part.svelte";
    import Parameter from "./Parameter.svelte";

    type Props = {
        editor: session.Editor;
        id: string;
        item: GeometryObject;
        path?: number;
    };

    let { editor, id, item, path = -1 }: Props = $props();
    let category = $derived("curve" in item ? i18n.t("common.curve") : i18n.t("common.point"));
    let slot = $derived(editor.geometryPage?.slot);
    let pointTarget = $derived(editor.geometryPage?.point && editor.selection ? { root: editor.selection, holder: editor.geometryPage.holder } : undefined);
    let pointSlot = $derived(pointTarget && pointSlotForSelection(editor.project.design, pointTarget));
    let profile = $derived.by(() => {
        const holder = editor.geometryPage?.holder;
        if (!holder || !slot?.holder || holder.group !== "ridges" && holder.group !== "valleys" && holder.group !== "lines") return;
        const owner = slot.holder.location.id;
        const node = editor.project.design.geoNodes.find(n => n.id === owner);
        const placed = editor.project.resolved.geoNodes.find(n => n.id === node?.id);
        const curve = placed && geometryPath(placed, path);
        if (node && !isElementBase(node) && curve)
            return { node, curve, holder: { ...holder, group: holder.group }, name: i18n.t("common.indexedName", { name: i18n.render(memberLabel(holder.group)), index: holder.index + 1 }) };
    });
    let nodeId = $state<string>(), segmentId = $state<string>();
    function control(curve: Curve, role: "vertex" | "segment", remembered?: string): GeoControl {
        const active = editor.vertex;
        const limit = curve.nodes.length - (role === "segment" && !curve.closed ? 1 : 0);
        const index = active?.path === path && active.role === role ? active.index :
            Math.max(0, curve.nodes.findIndex((node, i) => i < limit && node.id === remembered));
        return { role, path, index, point: curve.nodes[index].p };
    }
    $effect(() => {
        const active = editor.vertex;
        if (!("curve" in item) || active?.path !== path) return;
        const id = item.curve.nodes[active.index]?.id;
        if (active.role === "vertex") nodeId = id;
        if (active.role === "segment") segmentId = id;
    });
</script>