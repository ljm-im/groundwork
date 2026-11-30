declare global {
    interface HTMLElementEventMap {
        gesturestart: MouseEvent & { scale: number };
        gesturechange: MouseEvent & { scale: number };
        gestureend: MouseEvent & { scale: number };
    }
}

type WheelAction = { kind: "zoom"; factor: number } | { kind: "pan"; dx: number; dy: number; speed: number };

export function wheelInput() {
    let lastWheel = -Infinity, mode: WheelAction["kind"] = "pan";
    return (event: WheelEvent & { wheelDeltaY?: number }, pageHeight: number): WheelAction => {
        const horizontal = event.shiftKey && !event.deltaY && !!event.deltaX;
        const dy = horizontal ? event.deltaX : event.deltaY, speed = event.shiftKey ? .25 : 1;
        if (event.ctrlKey || event.metaKey) {
            lastWheel = -Infinity;
            return { kind: "zoom", factor: Math.exp(-Math.max(-100, Math.min(100, dy)) * .012 * speed) };
        }
        const y = Math.abs(dy);
        if (event.deltaX && !horizontal) mode = "pan";
        else if (horizontal || event.timeStamp - lastWheel > 150) {
            const ticks = y > 0 && (y % 100 === 0 || y % 120 === 0 ||
                event.wheelDeltaY && Math.abs(event.wheelDeltaY) % 120 === 0 && y >= 40);
            mode = event.deltaMode || ticks ? "zoom" : "pan";
        }
        lastWheel = event.timeStamp;
        if (mode === "zoom") {
            const delta = dy * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? pageHeight : 1);
            return { kind: "zoom", factor: Math.exp(-Math.max(-500, Math.min(500, delta)) * .0015 * speed) };
        }
        return { kind: "pan", dx: event.deltaX, dy: event.deltaY, speed };
    };
}