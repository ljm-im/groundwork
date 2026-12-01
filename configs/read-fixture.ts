import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";

// Keep private designs and their recorded expectations together in this ignored directory.
const fixtures = new URL("../.local/fixtures/", import.meta.url);

export function fixtureOptions(...names: string[]): { skip: string | boolean; } {
    // An installed fixture set is mandatory in full. File errors then fail the consuming test.
    return { skip: existsSync(fixtures) ? false : "Missing " + names.map(name => ".local/fixtures/" + name).join(", ") };
}

export function readFixture(name: string): Promise<string> {
    if (!/^[\w-]+\.json$/.test(name)) throw new Error(`Invalid fixture name: ${name}`);
    return readFile(new URL(name, fixtures), "utf8");
}

export async function writeGolden(snapshot: unknown): Promise<void> {
    const temporary = new URL(`.golden-${randomUUID()}.tmp`, fixtures);
    try {
        await writeFile(temporary, JSON.stringify(snapshot, null, 4), { flag: "wx" });
        await rename(temporary, new URL("golden.json", fixtures));
    }
    finally {
        await rm(temporary, { force: true });
    }
}

export async function designFixtures(): Promise<{ name: string; text: string; }[]> {
    const names = (await readdir(fixtures)).filter(name => name.endsWith(".json") && name !== "golden.json" && name !== "regressions.json");
    return Promise.all(names.map(async name => ({ name, text: await readFixture(name) })));
}

type Edits = {
    expressionEdit?: { target: string; source: string; variable: string };
    variables: string[];
    move: string;
    swap: [string, string];
    remove: string;
};
type Regressions = {
    exportCommit: string;
    fixtures: Record<string, Edits>;
};

export async function readRegressions(): Promise<Regressions> {
    return JSON.parse(await readFixture("regressions.json"));
}