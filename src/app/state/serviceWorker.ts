const reloadKey = "groundwork/isolation-reload-v1";

export async function reloadForIsolation(): Promise<boolean> {
    try {
        const { serviceWorker } = navigator;
        const needsIsolation = !globalThis.crossOriginIsolated && !serviceWorker.controller;
        const registration = serviceWorker.register("./serviceworker.js", { scope: "./", updateViaCache: "none" }).catch(error => {
            report(error);
            return undefined;
        });
        if (!needsIsolation || sessionStorage.getItem(reloadKey)) return false;
        if (!await registration) return false;
        await serviceWorker.ready;
        sessionStorage.setItem(reloadKey, "1");
        location.reload();
        return true;
    }
    catch (error) {
        report(error);
        return false;
    }
}

function report(error: unknown): void {
    console.warn("Service worker registration failed", error);
}