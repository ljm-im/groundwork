export function formatVersion(version: string, commit: string) {
    return "v" + version + (commit ? "（" + commit.slice(0, 7) + "）" : "");
}