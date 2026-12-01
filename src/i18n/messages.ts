import { type i18n, type TOptions } from "i18next";
import { type Issue } from "../core/design/results.ts";
import { type MessagePart } from "../core/message.ts";
import { type TranslationKey } from "./i18n.ts";

export type RenderMessage = (part: MessagePart) => string;

export function messageRenderer(translate: (key: TranslationKey, params?: Record<string, string>) => string): RenderMessage {
    function render(part: MessagePart): string {
        if (typeof part === "string") return part;
        if ("parts" in part) {
            const texts = part.parts.map(render);
            return (part.unique ? [...new Set(texts)] : texts).join(part.separator);
        }
        const params = part.params && Object.fromEntries(Object.entries(part.params).map(([key, value]) => [key, render(value)]));
        return translate(part.key, params);
    }
    return render;
}

export const renderMessages = (instance: i18n): RenderMessage => messageRenderer((key, params) => instance.t(key, { ...params } as TOptions));

export function renderIssue(issue: Issue, render: RenderMessage): Omit<Issue, "message" | "label"> & { message: string; label: string | undefined } {
    return { ...issue, message: render(issue.message), label: issue.label && render(issue.label) };
}