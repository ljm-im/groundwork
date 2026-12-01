export function formatVersion(version: string, commit: string): string {
    return "v" + version + (commit ? "（" + commit.slice(0, 7) + "）" : "");
}