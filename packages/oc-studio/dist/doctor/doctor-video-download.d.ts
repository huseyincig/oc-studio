export type VideoDownloadErrorCode = "aborted" | "timeout" | "http-error" | "too-large" | "invalid-url" | "host-not-allowed" | "invalid-response" | "redirects" | "network";
export declare class VideoDownloadError extends Error {
    readonly code: VideoDownloadErrorCode;
    constructor(code: VideoDownloadErrorCode, message: string);
}
export interface VideoDownloadPolicy {
    allowedHost: (host: string) => boolean;
    maxBytes: number;
    maxRedirects?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
}
export declare function isAllowedGithubReleaseHost(host: string): boolean;
/** Hosts that serve Hugging Face model files, including the targets of their redirects. */
export declare function isAllowedHuggingFaceHost(host: string): boolean;
/** True when `path` is a regular file with exactly the pinned size and digest. */
export declare function isPinnedFile(path: string, pin: {
    bytes: number;
    sha256: string;
}): boolean;
/** Downloads to a sibling temp file and renames it into place only after size and digest match. */
export declare function downloadPinnedFile(fetchImpl: typeof fetch, pin: {
    url: string;
    bytes: number;
    sha256: string;
}, path: string, policy: VideoDownloadPolicy): Promise<void>;
/** Downloads an allowlisted HTTPS URL into memory with redirects and size cap enforced. */
export declare function downloadBufferWithPolicy(fetchImpl: typeof fetch, url: string, policy: VideoDownloadPolicy): Promise<Buffer>;
/** Streams an allowlisted HTTPS URL to a temp file while computing its SHA-256 digest. */
export declare function downloadFileWithSha256(fetchImpl: typeof fetch, url: string, outputPath: string, policy: VideoDownloadPolicy): Promise<{
    bytes: number;
    sha256: string;
}>;
//# sourceMappingURL=doctor-video-download.d.ts.map