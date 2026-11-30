import assert from "node:assert/strict";
import { DesignError } from "../src/core/design/problems.ts";
import { MessageError, type Message } from "../src/core/message.ts";
import { createExportLocale } from "../src/i18n/export.ts";
import { createI18n } from "../src/i18n/i18n.ts";
import { renderMessages } from "../src/i18n/messages.ts";

export const exportLocale = createExportLocale();
export const renderMessage = renderMessages(createI18n());

export function hasMessage(key: Message["key"], params?: Message["params"]) {
    return (error: unknown) => {
        const messages = error instanceof DesignError ? error.problems.map(problem => problem.message) :
            error instanceof MessageError ? [error.detail] : [];
        const match = messages.find(message => message.key === key);
        if (!match) return false;
        if (params !== undefined) assert.deepEqual(match.params, params);
        return true;
    };
}