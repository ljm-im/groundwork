import { createInstance, type ParseKeys } from "i18next";
import zhCN from "../../locales/zh-CN.json" with { type: "json" };
import { defaultLocale, locales, type Locale } from "./locale.ts";

export type TranslationKey = ParseKeys;

const resources = { "zh-CN": { translation: zhCN } } satisfies Record<Locale, { translation: typeof zhCN }>;

export function createI18n(language: Locale = defaultLocale) {
    const instance = createInstance();
    void instance.init({
        resources,
        lng: language,
        fallbackLng: defaultLocale,
        supportedLngs: [...locales],
        initAsync: false,
        returnEmptyString: false,
        interpolation: { escapeValue: false }
    });
    return instance;
}