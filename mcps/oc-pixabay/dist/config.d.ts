export declare const DEMO_API_KEY = "9656065-a4094594c34f9ac14c7fc4c39";
export declare const CACHE_TTL_SECONDS: number;
export declare const API_PAGE_SIZE = 50;
export declare const SLICE_SIZE = 12;
export declare const DEFAULT_TAG_LIMIT = 8;
export declare const MAX_IMAGE_BYTES: number;
export declare const MAX_VIDEO_BYTES: number;
export declare const MAX_API_BYTES: number;
export interface PixabayConfig {
    apiKey: string;
    usingDemoKey: boolean;
    dataDir: string;
    cacheDir: string;
    libraryDir: string;
    manifestPath: string;
}
/**
 * Build an on-demand key refresher that updates `config` in place and returns the active key.
 * The user config file is only re-read when its stat signature changes; an env key never touches it.
 */
export declare function createKeyRefresher(config: PixabayConfig, env?: NodeJS.ProcessEnv, homeDir?: string): () => string;
/** Resolve API key and storage paths from environment, optional user config, and defaults. */
export declare function loadConfig(env?: NodeJS.ProcessEnv, homeDir?: string): PixabayConfig;
/** Short, non-reversible display form for an API key. */
export declare function maskedKey(key: string): string;
/** Replace every occurrence of the secret (raw or URL-encoded) with its masked form. */
export declare function scrubSecret(text: string, key: string): string;
//# sourceMappingURL=config.d.ts.map