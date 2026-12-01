<div class="parameter-row" class:with-action={!!action} {onmouseenter} {onmouseleave} {...attributes}>
    {#if forInput}<label class="param-name" class:disabled for={forInput}>{label}</label>
    {:else if label}<span class="param-name" class:with-icon={!!labelIcon}>{#if labelIcon}<Icon name={labelIcon} />{/if}{label}</span>{/if}
    <div class="parameter-control">
        {#if readOnlyValue !== undefined}
            <span class="read-only-value" role="textbox" aria-readonly="true" aria-label={label}>{readOnlyValue}</span>
        {:else}{@render children?.()}{/if}
    </div>
    <small class="unit control-unit" data-tip={unit || undefined}>{unit}</small>
    {#if action}<div class="parameter-action">{@render action()}</div>{/if}
    {#if problem}<div class="parameter-error danger" role="alert">{problem}</div>{/if}
</div>


<style>
    .parameter-row.with-action {
        grid-template-columns: var(--parameter-name-width) minmax(0, 1fr) max-content var(--icon-button);
    }
    .parameter-action {
        grid-column: 4;
        grid-row: 1;
        display: flex;
    }
    label:not(.disabled) {
        cursor: pointer;
    }
    .disabled {
        color: var(--text-disabled);
    }
    .with-icon {
        display: flex;
        align-items: center;
        gap: var(--space-1);
    }
    .read-only-value {
        display: flex;
        align-items: center;
        min-height: var(--control-h);
        padding: 0 var(--space-2);
        border: 1px solid transparent;
        border-radius: var(--radius);
        background: var(--bg-sunken);
        overflow-wrap: anywhere;
        cursor: default;
        user-select: text;
    }
</style>


<script lang="ts">
    import { type Snippet } from "svelte";
    import Icon, { type IconName } from "./Icon.svelte";

    type Props = {
        label?: string;
        labelIcon?: IconName;
        unit?: string;
        forInput?: string;
        disabled?: boolean;
        readOnlyValue?: string;
        problem?: string;
        attributes?: Record<string, string>;
        children?: Snippet;
        action?: Snippet;
        onmouseenter?: () => void;
        onmouseleave?: () => void;
    };

    let {
        label,
        labelIcon,
        unit = "",
        forInput,
        disabled = false,
        readOnlyValue,
        problem,
        attributes,
        children,
        action,
        onmouseenter,
        onmouseleave
    }: Props = $props();
</script>