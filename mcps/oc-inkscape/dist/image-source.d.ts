export interface EmbeddedImage {
    dataUri: string;
    mimeType: string;
    width: number;
    height: number;
    sizeBytes: number;
}
export declare const MAX_EMBED_IMAGE_BYTES: number;
/** Read a PNG/JPEG/WebP inside the workspace (symlinks checked, 4 MiB cap) as a data URI. */
export declare function loadWorkspaceImage(workspaceRoot: string, filePath: string): EmbeddedImage;
//# sourceMappingURL=image-source.d.ts.map