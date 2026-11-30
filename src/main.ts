import { mount } from "svelte";
import App from "./app/components/App.svelte";
import * as i18n from "./app/i18n.svelte.ts";

document.title = i18n.t("app.name");
document.documentElement.lang = i18n.getLocale();
mount(App, { target: document.getElementById("app")! });