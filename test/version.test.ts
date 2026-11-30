import assert from "node:assert/strict";
import { test } from "node:test";
import { formatVersion } from "../src/app/state/version.ts";

test("The version label appends the abbreviated commit when available", () => {
    assert.equal(formatVersion("0.1.0", "0123456789abcdef"), "v0.1.0（0123456）");
    assert.equal(formatVersion("0.1.0", ""), "v0.1.0");
});