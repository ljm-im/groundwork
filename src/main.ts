import { mount } from "svelte";
import App from "./app/components/App.svelte";
import * as i18n from "./app/i18n.svelte.ts";
import { reloadForIsolation } from "./app/state/serviceWorker.ts";

async function start() {
    if (!import.meta.env.DEV && "serviceWorker" in navigator && await reloadForIsolation()) return;
    document.title = i18n.t("app.name");
    document.documentElement.lang = i18n.getLocale();
    mount(App, { target: document.getElementById("app")! });
}

void start();