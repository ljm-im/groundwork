import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDesign } from "../src/core/design/model.ts";
import { DesignError, quotedLocation } from "../src/core/design/problems.ts";
import { evaluate } from "../src/core/design/expression.ts";
import { Project } from "../src/core/project.ts";
import { literal, message, MessageError } from "../src/core/message.ts";
import { reorderGeo } from "../src/core/edit/geoNodes.ts";
import { failure, replyError } from "../src/compute/messages.ts";
import { hasMessage, renderMessage } from "./localization.ts";
import { addLayer, syntheticDesign } from "./scenarios.ts";

test("Validation, expression and edit diagnostics survive cloning and render their original text", () => {
    const design = syntheticDesign();
    const missing = message("errors.missingInput", { id: "A" });
    delete design.inputs.A;
    assert.throws(() => parseDesign(design), error => {
        assert(error instanceof DesignError);
        const reply = replyError(structuredClone(failure(error)));
        assert(reply instanceof DesignError);
        assert.deepEqual(reply.problems[0], { location: { kind: "geo", id: "T", index: 1, path: ["function", "amount"] }, message: missing });
        assert.equal(renderMessage(missing), "找不到数值变量“A”");
        return true;
    });

    const badCharacter = message("errors.unrecognizedCharacter", { position: "3" });
    assert.throws(() => evaluate("1 @ 2", () => 0), error => {
        const reply = replyError(structuredClone(failure(error)));
        assert(reply instanceof MessageError);
        assert.deepEqual(reply.detail, badCharacter);
        assert.equal(renderMessage(reply.detail), "第 3 个字符无法识别");
        return true;
    });

    const stack = syntheticDesign(), params = { within: quotedLocation("G"), along: quotedLocation("T") };
    stack.geoNodes.push(addLayer(stack, "S", { type: "strip", along: "T", within: "G", widths: [1, 1] }, { type: "blend" }));
    assert.throws(() => reorderGeo(stack, "G", 1), hasMessage("errors.withinAbove", params));
    assert.equal(renderMessage(message("errors.withinAbove", params)), "限定在的“G”必须在所沿的“T”下方");
});

test("Issue labels preserve designer text and terrain messages preserve their formatting", () => {
    const issue = new Project(syntheticDesign()).issues.find(issue => issue.kind === "untreated-height")!;
    const details = message("problems.untreatedHeight", { count: "52", height: "3.00", point: "-21, -2.5" });
    assert.deepEqual(issue.message, details);
    assert.deepEqual(issue.label, literal("T"));
    assert.equal(renderMessage(issue.label!), "T");
    assert.equal(renderMessage(details), "未处理高差共 52 处，最大 3.00 m（-21, -2.5）");
});