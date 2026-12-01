<Part><CheckboxRow label={i18n.t("common.showName")} checked={showLabel} change={setLabelVisibility} /></Part>
<Description {editor} {target} />


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    import CheckboxRow from "./CheckboxRow.svelte";
    import Description from "./Description.svelte";
    import Part from "./Part.svelte";

    type Props = {
        editor: session.Editor;
        target: session.DescriptionTarget;
        showLabel: boolean;
        setLabelVisibility: (visible: boolean) => void;
    };

    let { editor, target, showLabel, setLabelVisibility }: Props = $props();
</script>