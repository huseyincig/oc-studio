export declare const MAX_IMPORT_BYTES: number;
export type ImportFormat = "png" | "jpeg" | "webp" | "tiff" | "bmp";
/** Throws unless the file is an allowed raster image within the byte, dimension and pixel limits. */
export declare function assertImportableImage(filePath: string, allowed?: readonly ImportFormat[]): void;
//# sourceMappingURL=image-input.d.ts.map