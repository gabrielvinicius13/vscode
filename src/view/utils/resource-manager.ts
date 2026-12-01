export interface UploadResponsePayload {
    requestId?: string;
    origin: string;
    savedPath?: string;
    result?: string;
    error?: string;
}

interface PendingResourceEntry {
    resolver: (target: string) => void;
    timer: ReturnType<typeof setTimeout>;
}

interface PendingUploadEntry {
    resolve: (savedPath: string) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

const REQUEST_TIMEOUT_MS = 15_000;

export class ResourceManager {
    private static instance: ResourceManager;
    static get Instance() {
        if (!ResourceManager.instance) {
            ResourceManager.instance = new ResourceManager();
        }
        return ResourceManager.instance;
    }

    private imageRequests = new Map<string, PendingResourceEntry[]>();
    private resolvedCache = new Map<string, string>();
    private uploadRequests = new Map<string, PendingUploadEntry>();
    private sequence = 0;

    nextRequestId(prefix = 'req'): string {
        this.sequence += 1;
        return `${prefix}-${Date.now()}-${this.sequence}`;
    }

    getCached(url: string): string | undefined {
        return this.resolvedCache.get(url);
    }

    add(url: string): Promise<string> {
        const cached = this.resolvedCache.get(url);
        if (cached) {
            return Promise.resolve(cached);
        }

        return new Promise<string>((resolve) => {
            const list = this.imageRequests.get(url) ?? [];
            const entry: PendingResourceEntry = {
                resolver: resolve,
                timer: setTimeout(() => {
                    const current = this.imageRequests.get(url);
                    if (!current) return;
                    const remaining = current.filter((item) => item !== entry);
                    if (remaining.length > 0) {
                        this.imageRequests.set(url, remaining);
                    } else {
                        this.imageRequests.delete(url);
                    }
                    resolve(url);
                }, REQUEST_TIMEOUT_MS),
            };
            list.push(entry);
            this.imageRequests.set(url, list);
        });
    }

    resolve(origin: string, target: string) {
        if (target && target !== origin) {
            this.resolvedCache.set(origin, target);
        }
        const entries = this.imageRequests.get(origin);
        if (!entries || entries.length === 0) return;
        this.imageRequests.delete(origin);
        for (const entry of entries) {
            clearTimeout(entry.timer);
            entry.resolver(target || origin);
        }
    }

    trackUpload(requestId: string): Promise<string> {
        return new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.uploadRequests.delete(requestId);
                reject(new Error('Image upload timed out waiting for the VS Code host.'));
            }, REQUEST_TIMEOUT_MS);
            this.uploadRequests.set(requestId, { resolve, reject, timer });
        });
    }

    resolveUpload(payload: UploadResponsePayload) {
        const { requestId, origin, savedPath, result, error } = payload;
        if (savedPath && result) {
            this.resolvedCache.set(savedPath, result);
            this.resolve(savedPath, result);
        } else if (origin && result) {
            this.resolve(origin, result);
        }

        if (!requestId) return;
        const entry = this.uploadRequests.get(requestId);
        if (!entry) return;
        this.uploadRequests.delete(requestId);
        clearTimeout(entry.timer);
        if (error) {
            entry.reject(new Error(error));
            return;
        }
        entry.resolve(savedPath || origin);
    }
}
