interface Registration {
    dispose: () => Promise<void> | void;
}
/** Structural view of the host domains used here; editors use branded ids upstream. */
export interface BundledMediaHostLike {
    mcp?: {
        transform?: (callback: (editor: unknown) => void) => Promise<Registration>;
    };
    skill: {
        transform: (callback: (editor: unknown) => void) => Promise<Registration>;
    };
}
export declare function registerBundledMedia(ctx: BundledMediaHostLike, packageRoot: string, handles: Registration[]): Promise<void>;
export {};
//# sourceMappingURL=bundled-media.d.ts.map