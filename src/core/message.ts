import { type TranslationKey } from "../i18n/i18n.ts";

type MessageSequence = {
    parts: readonly MessagePart[];
    separator: string;
    unique?: true;
};
export type MessagePart = string | Message | MessageSequence;
export type Message = {
    key: TranslationKey;
    params?: Record<string, MessagePart>;
};

export function message(key: TranslationKey, params?: Message["params"]): Message {
    return params ? { key, params } : { key };
}

export const literal = (text: string): Message => message("common.literal", { text });
export const sequence = (parts: readonly MessagePart[], separator: string, unique?: true): MessageSequence => ({ parts, separator, unique });
export const indexedName = (name: MessagePart, index: number): Message => message("common.indexedName", { name, index: String(index) });
export const qualifiedName = (name: MessagePart, property: MessagePart): Message => message("common.qualifiedName", { name, property });

export class MessageError extends Error {
    readonly detail: Message;

    constructor(detail: Message | TranslationKey) {
        super(typeof detail === "string" ? detail : detail.key);
        this.name = "MessageError";
        this.detail = typeof detail === "string" ? message(detail) : detail;
    }
}