/** Writes atomically via a same-directory hidden temp file, fsync, and rename (zero `.bak` files). */
export declare function writeFileAtomicSync(targetPath: string, content: string | Buffer): void;
//# sourceMappingURL=atomic-write.d.ts.map