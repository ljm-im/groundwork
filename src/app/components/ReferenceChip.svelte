<span class="ref-chip" data-ref={curve?.key ?? refKey} contenteditable="false"><Icon
    name={info.icon}
    builtin={info.builtin}
/><span>{info.name}{info.property ? "." + info.property : ""}</span></span>


<style>
    .ref-chip {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        min-height: var(--leading-md);
        vertical-align: top;
        border-radius: var(--radius-chip);
        padding: 0 var(--space-1);
        background: var(--bg-chip);
        color: var(--text);
        white-space: nowrap;
        user-select: none;
        font-size: var(--text-md);
        line-height: var(--leading-md);
    }
    .ref-chip :global(.icon) {
        width: var(--icon-chip);
        height: var(--icon-chip);
    }
    .ref-chip:global([data-selected]) {
        background: var(--bg-selected);
        box-shadow: inset 0 0 0 1px var(--accent);
    }
</style>


<script lang="ts">
    import Icon from "./Icon.svelte";
    import { referenceLabel } from "../state/numbers.ts";
    import { type Design } from "../../core/design/v5.ts";
    import { type Slot } from "../../core/design/parameters.ts";

    type Props = {
        refKey: string;
        design: Design;
        slots: Map<string, Slot>;
        canonical: (key: string) => string;
        curve?: never;
    } | {
        refKey?: never;
        design?: never;
        slots?: never;
        canonical?: never;
        curve: {
            key: string;
            name: string;
            closed: boolean;
        };
    };

    let { refKey, design, slots, canonical, curve }: Props = $props();
    let info = $derived(curve ? { icon: curve.closed ? "closedPath" as const : "curve" as const, name: curve.name, property: undefined, builtin: undefined } :
        referenceLabel(canonical!(refKey!), design!, slots!));
</script>