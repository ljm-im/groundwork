<svelte:document onfocuscapture={clearDialogFocus} />

<dialog bind:this={remove} id="remove-dialog" class="dialog" aria-labelledby="remove-heading" onclose={() => {
    const pending = editor.removal;
    editor.removal = null;
    if (remove.returnValue === "remove") pending?.perform?.();
}}>
    <h2 id="remove-heading">{editor.removal?.title ?? ""}</h2>
    <div class="sub">{editor.removal?.detail ?? ""}</div>
    {#if editor.removal?.items?.length}
        <ul id="affected-items">
            {#each editor.removal.items as item, i (i)}
                <li><button onclick={() => {
                    remove.close("reference");
                    item.locate();
                }}>{item.text}</button></li>
            {/each}
        </ul>
    {/if}
    <form method="dialog"><button value="cancel">{editor.removal?.perform ? i18n.t("common.cancel") : i18n.t("common.close")}</button>{#if editor.removal?.perform}<button
        class="danger"
        value="remove"
    >{editor.removal.action ?? i18n.t("dialogs.confirmDelete")}</button>{/if}</form>
</dialog>
<dialog
    bind:this={discard}
    id="discard-changes"
    class="dialog"
    aria-labelledby="discard-title"
    onclose={() => editor.fileRequest = null}
>
    <h2 id="discard-title">{i18n.t("files.discardTitle")}</h2>
    <form method="dialog">
        <button value="cancel">{i18n.t("common.cancel")}</button>
        <button class="danger" value="discard" onclick={() => {
            if (editor.fileRequest) void editor.files.choose(editor.fileRequest, true);
        }}>{i18n.t("files.discard")}</button>
    </form>
</dialog>


<style>
    :global {
        .dialog {
            width: min(350px, 90vw);
            background: var(--bg-panel);
            color: var(--text);
            border: 1px solid var(--border);
            padding: var(--space-6);
            border-radius: var(--radius-lg);
            box-shadow: var(--shadow-pop);
        }
        dialog.dialog form {
            display: flex;
            align-items: center;
            gap: var(--space-2);
            margin: var(--space-2) 0 0;
        }
        dialog.dialog {
            outline: none;
            margin: auto;
            max-height: 80vh;
            overflow: auto;
        }
        dialog.dialog::backdrop {
            background: var(--backdrop);
        }
        dialog.dialog form {
            justify-content: flex-end;
        }
        #affected-items {
            padding: 0;
            list-style: none;
        }
        #affected-items button {
            border: 0;
            width: 100%;
            justify-content: start;
            text-align: start;
        }
    }
</style>


<script lang="ts">
    import * as i18n from "../i18n.svelte.ts";
    import * as session from "../state/session.svelte.ts";
    let { editor }: { editor: session.Editor } = $props();
    let remove: HTMLDialogElement, discard: HTMLDialogElement;

    function clearDialogFocus(event: FocusEvent): void {
        const target = event.target;
        if (target instanceof HTMLDialogElement && target.classList.contains("dialog")) target.blur();
    }

    $effect(() => {
        if (editor.fileRequest && !discard.open) discard.showModal();
    });
    $effect(() => {
        if (editor.removal && !remove.open) {
            remove.returnValue = "cancel";
            remove.showModal();
        }
    });
</script>