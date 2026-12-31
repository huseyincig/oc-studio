export interface ImageSource {
    info: Record<string, unknown>;
    size?: {
        width: number;
        height: number;
    };
}
/** Links are only followed inside the workspace, once per file and within a total budget. */
export declare function createImageReader(svgPath: string, workspaceRoot: string): {
    read: (href: string) => ImageSource;
    limited: () => boolean;
};
//# sourceMappingURL=proof-svg-images.d.ts.map