import type { FileIdentity } from "./cleanup-types.js";
export declare function hashFileAsync(path: string): Promise<string>;
export type FileStamp = Omit<FileIdentity, "sha256">;
/** Metadata of a regular, singly linked file; undefined for anything else. */
export declare function stampOf(path: string): FileStamp | undefined;
/** True while nothing has written to, replaced or relinked the file since `stamp` was taken. */
export declare function unchanged(path: string, stamp: FileStamp): boolean;
export declare function readIdentity(path: string): Promise<FileIdentity | undefined>;
export declare const sameContent: (a: Pick<FileIdentity, "dev" | "ino" | "size" | "sha256">, b: Pick<FileIdentity, "dev" | "ino" | "size" | "sha256">) => boolean;
//# sourceMappingURL=cleanup-hash.d.ts.map