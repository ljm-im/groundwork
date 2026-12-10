import assert from "node:assert/strict";
import { syntheticDesign } from "../scenarios.ts";
import { withCurveMap } from "./curveMapFixture.ts";

export async function checkPlatformHistory(url: string): Promise<void> {
    for (const platform of ["Windows", "macOS"] as const) {
        const mac = platform === "macOS";
        await withCurveMap(url, "round47-" + platform, async ({ click, evaluate, key, saved, wait }) => {
            const index = (): Promise<number> => evaluate(() => window.curveMapProbe.editor!.history.index);
            const waitFor = (expected: number): Promise<void> => wait(n => window.curveMapProbe.editor!.history.index === n, expected);
            await click("#menu-edit");
            assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".topbar-menu .menu-reading")].map(item => item.textContent)),
                mac ? ["⌘Z", "⇧⌘Z"] : ["Ctrl+Z", "Ctrl+Y"]);
            await key("Escape");
            await evaluate(() => window.curveMapProbe.editor!.edit(d => {
                const node = d.geoNodes[0];
                if (!("label" in node)) throw Error("Expected the ground layer");
                node.label = "A";
            }));
            await saved();
            const edited = await index();
            if (mac) {
                await key("z", 2);
                assert.equal(await index(), edited);
            }
            await key("z", mac ? 4 : 2);
            await waitFor(edited - 1);
            if (mac) {
                await key("y", 4);
                await key("y", 2);
                await key("Z", 10);
                assert.equal(await index(), edited - 1);
                await key("Z", 12);
                await waitFor(edited);
            }
            else {
                await evaluate(() => {
                    const input = document.createElement("input");
                    input.id = "history-test-input";
                    document.body.append(input);
                    input.focus();
                });
                await key("y", 2);
                assert.equal(await index(), edited - 1);
                await evaluate(() => document.querySelector("#history-test-input")!.remove());
                await key("y", 2);
                await waitFor(edited);
                await key("z", 2);
                await waitFor(edited - 1);
                await key("Z", 10);
                await waitFor(edited);
            }
        }, syntheticDesign(), platform);
    }
}

export async function checkNumericDeclarations(url: string): Promise<void> {
    await withCurveMap(url, "round47-declarations", async ({ click, text, evaluate, key, wait, saved, disk }) => {
        await click("[data-tab=inputs]");
        assert.equal(await text("#panel h3"), "数值");
        assert.match(await text("[data-select-input=seed]"), /种子/);
        assert.equal(await text("[data-select-field=height]"), "高度");
        await click("[data-select-input=A]");
        assert(await evaluate(() => !!document.querySelector(".property-title [aria-label=数值变量名称]")));
        assert(await evaluate(() => !!document.querySelector(".property-title [aria-label=删除数值变量]")));
        await click("[data-input=A] .reference-toggle");
        const options = "[role=listbox][aria-label=可用变量]";
        await wait(s => !!document.querySelector(s), options);
        assert.match(await text(options), /数值变量/);
        assert(await evaluate(s => !!document.querySelector(s + " [role=option][data-option=\"input:seed\"]"), options));
        await key("Escape");
        await saved();
        const design = JSON.parse(await disk());
        assert(!Object.hasOwn(design.inputs.seed, "label"));
        assert(!Object.hasOwn(design.fields, "height"));
    }, syntheticDesign());

    const onlySeed = syntheticDesign("empty");
    delete onlySeed.inputs.A;
    await withCurveMap(url, "round47-empty-reference-list", async ({ click, text, wait }) => {
        await click("[data-tab=inputs]");
        await click("[data-input=seed] .reference-toggle");
        const empty = "[role=listbox][aria-label=可用变量] .list-empty";
        await wait(s => !!document.querySelector(s), empty);
        assert.equal(await text(empty), "没有可用的变量");
    }, onlySeed);
}