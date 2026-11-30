import { type ExportLocale } from "../core/export.ts";
import { createI18n } from "./i18n.ts";
import { defaultLocale, type Locale } from "./locale.ts";
import { renderMessages } from "./messages.ts";

export function createExportLocale(language: Locale = defaultLocale): ExportLocale {
    const instance = createI18n(language);
    return { render: renderMessages(instance), readme: instance.t("export.readme", { returnObjects: true }).join("\n") };
}