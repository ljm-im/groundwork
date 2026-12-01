<PropertyPane {editor}>
    {#snippet title()}<PropertyTitle
        name={i18n.t("common.project")}
        category={i18n.t("common.project")}
        icon="project"
    />{/snippet}
    <Description {editor} target={{ group: "design" }} />
    <Part title={i18n.t("inspector.calculation")}><NumberInput
        {editor}
        label={i18n.t(gridStep.label)}
        unit={gridStep.unit}
        step={gridStep.step}
        kind="literal"
        address={gridStep.key}
    /></Part>
</PropertyPane>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import Part from "./Part.svelte";
    import Description from "./Description.svelte";
    import NumberInput from "./NumberInput.svelte";
    import PropertyPane from "./PropertyPane.svelte";
    import PropertyTitle from "./PropertyTitle.svelte";
    import { gridStep } from "../../core/design/functionTable.ts";

    let { editor }: { editor: session.Editor } = $props();
</script>