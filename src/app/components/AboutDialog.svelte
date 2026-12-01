<dialog
    id="about-dialog"
    class="dialog about"
    aria-labelledby="about-name"
    closedby="any"
    bind:this={dialog}
    onclose={close}
>
    <div class="about-body">
        <img src="./groundwork.svg" alt="Groundwork Logo">
        <div id="about-name">{i18n.t("app.name")}</div>
        <div>{i18n.t("about.description")}</div>
        <div class="meta">
            <div data-about-version>{formatVersion(version, __GROUNDWORK_COMMIT__)}</div>
            <div><a href={repository} target="_blank" rel="noopener noreferrer">{repository}</a></div>
            <div class="legal">
                <span>Copyright © {year} <a href="https://github.com/ljm12914" target="_blank" rel="noopener noreferrer">LJM12914</a></span>
                <span><LocalizedText text={i18n.t("about.license")} slots={{ license: licenseLink }} /></span>
            </div>
        </div>
    </div>
    {#snippet licenseLink()}
        <button
            type="button"
            class="license-link"
            aria-controls="about-license"
            aria-expanded={showLicense}
            onclick={() => showLicense = !showLicense}
        >{licenseId}</button>
    {/snippet}
    <pre id="about-license" hidden={!showLicense}>{license}</pre>
    <form method="dialog">
        <button>{i18n.t("common.close")}</button>
    </form>
</dialog>


<style>
    .about {
        width: min(440px, 90vw);
        user-select: text;
    }
    .about-body {
        display: grid;
        justify-items: center;
        gap: var(--space-2);
        text-align: center;
    }
    .about-body img {
        width: calc(4 * var(--icon-button));
        height: auto;
    }
    #about-name {
        margin-top: var(--space-2);
        font-size: var(--text-3xl);
        line-height: var(--leading-lg);
        font-weight: var(--weight-semibold);
    }
    .meta {
        display: grid;
        gap: var(--space-1);
        margin-top: var(--space-4);
        font-size: var(--text-sm);
        line-height: var(--leading-sm);
        color: var(--text-secondary);
        overflow-wrap: anywhere;
    }
    .legal {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        column-gap: var(--space-3);
    }
    .about form {
        margin-top: var(--space-6);
    }
    a, .license-link {
        color: var(--accent);
        text-decoration: underline;
    }
    a:focus-visible {
        outline: none;
        box-shadow: 0 0 0 2px var(--focus-ring);
    }
    .license-link {
        display: inline;
        min-height: 0;
        padding: 0;
        border: 0;
        background: transparent;
    }
    .license-link:hover {
        background: transparent;
    }
    pre {
        max-height: min(16rem, 40vh);
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        padding: var(--space-2);
        margin: var(--space-2) 0 0;
        border-radius: var(--radius);
        background: var(--bg-sunken);
        font-size: var(--text-sm);
        line-height: var(--leading-sm);
    }
</style>


<script lang="ts">
    import { onMount } from "svelte";
    import { license as licenseId, version } from "../../../package.json" with { type: "json" };
    import license from "../../../LICENSE?raw";
    import * as i18n from "../i18n.svelte.ts";
    import { formatVersion } from "../state/version.ts";
    import LocalizedText from "./LocalizedText.svelte";

    let { close }: { close: () => void } = $props();
    const repository = "https://github.com/ljm-im/groundwork";
    const year = new Date().getFullYear();
    let dialog: HTMLDialogElement, showLicense = $state(false);

    onMount(() => dialog.showModal());
</script>