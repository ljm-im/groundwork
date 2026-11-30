import { type TOptions } from "i18next";
import { createI18n, type TranslationKey } from "../i18n/i18n.ts";
import { defaultLocale, type Locale } from "../i18n/locale.ts";
import { messageRenderer } from "../i18n/messages.ts";

const instance = createI18n();

export function getLocale(): Locale {
    return defaultLocale;
}

export function t(key: TranslationKey, options?: TOptions): string {
    return instance.t(key, { ...options, lng: getLocale() });
}

export const render = messageRenderer(t);

export function html(key: TranslationKey, options?: TOptions): string {
    return instance.t(key, { ...options, lng: getLocale(), interpolation: { escapeValue: true } });
}