export interface PrintMeta {
    format: "png" | "jpeg" | "pdf";
    width?: number;
    height?: number;
    dpiX?: number;
    dpiY?: number;
    /** Name stored beside an embedded profile, or "sRGB" for a PNG sRGB chunk. */
    colorProfile?: string;
    /** The embedded ICC profile's own description. */
    profileDescription?: string;
    iccProfile?: boolean;
    pageCount?: number;
    boxes?: Record<string, Array<Record<string, number>>>;
    fonts?: string[];
}
/** undefined: not a PNG, JPEG or PDF. */
export declare function readPrintMeta(bytes: Buffer): PrintMeta | undefined;
//# sourceMappingURL=proof-meta.d.ts.map