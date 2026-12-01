export type WriteHandle = {
    createWritable(): Promise<{
        write(contents: string | Uint8Array<ArrayBuffer>): Promise<void>;
        close(): Promise<void>;
        abort?(): Promise<void>;
    }>;
};

type Result = { ok: true } | { ok: false; error: unknown };
type Write = { handle: WriteHandle; text: string; finish: (result: Result) => void };

export async function writeFile(handle: WriteHandle, contents: string | Uint8Array<ArrayBuffer>): Promise<void> {
    const stream = await handle.createWritable();
    try {
        await stream.write(contents);
        await stream.close();
    }
    catch (error) {
        await stream.abort?.().catch(() => {});
        throw error;
    }
}

// One stream at a time. While it is open, retain only the newest requested snapshot.
export class FileWrites {
    private latest: Write | null = null;
    private running: Promise<void> | null = null;

    request(handle: WriteHandle, text: string, finish: Write["finish"]): Promise<void> {
        this.latest = { handle, text, finish };
        this.running ??= this.drain();
        return this.running;
    }
    reset(): void {
        this.latest = null;
    }
    private async drain(): Promise<void> {
        try {
            while (this.latest) {
                const job = this.latest;
                let result: Result;
                try {
                    await writeFile(job.handle, job.text);
                    result = { ok: true };
                }
                catch (error) {
                    result = { ok: false, error };
                }
                if (this.latest === job) {
                    this.latest = null;
                    job.finish(result);
                }
            }
        }
        finally {
            this.running = null;
        }
    }
}