export interface EmbeddedImage {
    dataUri: string;
    mimeType: string;
    width: number;
    height: number;
    sizeBytes: number;
}
export declare const MAX_EMBED_IMAGE_BYTES: number;
interface Sniffed {
    mimeType: string;
    width: number;
    height: number;
}
/** Read a PNG/JPEG/WebP inside the workspace (symlinks checked, 4 MiB cap) as a data URI. */
export declare function loadWorkspaceImage(workspaceRoot: string, filePath: string): EmbeddedImage;
/** Same checks as `loadWorkspaceImage`, returning the raw bytes for pixel processing. */
export declare function readWorkspaceImage(workspaceRoot: string, filePath: string): {
    bytes: Buffer;
    info: Sniffed;
};
export {};
//# sourceMappingURL=image-source.d.ts.map