export interface Walked {
    /** Relative to the walked base, forward slashes. */
    rel: string;
    link: boolean;
}
export interface Walk {
    files: Walked[];
    problem?: string;
}
export declare function walk(base: string, inProject: boolean): Walk;
//# sourceMappingURL=cleanup-walk.d.ts.map