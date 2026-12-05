const { userAgentData, platform } = navigator as Navigator & { userAgentData?: { platform?: string } };
const mac = /mac/i.test(userAgentData?.platform || platform);

export const shortcut = (key: string, shift = false): string => mac ? (shift ? "⇧⌘" : "⌘") + key : "Ctrl+" + (shift ? "Shift+" : "") + key;
export const redoShortcut = mac ? shortcut("Z", true) : shortcut("Y");

export function primaryModifier({ ctrlKey, metaKey }: Pick<MouseEvent, "ctrlKey" | "metaKey">): boolean {
    return mac ? metaKey && !ctrlKey : ctrlKey && !metaKey;
}

export function historyShortcut(event: KeyboardEvent): "undo" | "redo" | undefined {
    if (!primaryModifier(event)) return;
    const key = event.key.toLowerCase();
    if (key === "z") return event.shiftKey ? "redo" : "undo";
    if (!mac && key === "y" && !event.shiftKey) return "redo";
}