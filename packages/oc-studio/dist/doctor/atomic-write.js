import { randomBytes } from "node:crypto";
import { closeSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeSync, } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
function resolveAtomicWriteTarget(targetPath) {
    try {
        if (!lstatSync(targetPath).isSymbolicLink())
            return targetPath;
    }
    catch {
        return targetPath;
    }
    try {
        return realpathSync(targetPath);
    }
    catch {
        try {
            return resolve(dirname(targetPath), readlinkSync(targetPath));
        }
        catch {
            return targetPath;
        }
    }
}
/** Writes atomically via a same-directory hidden temp file, fsync, and rename (zero `.bak` files). */
export function writeFileAtomicSync(targetPath, content) {
    const writeTarget = resolveAtomicWriteTarget(targetPath);
    const directory = dirname(writeTarget);
    mkdirSync(directory, { recursive: true });
    const tempPath = join(directory, `.${basename(writeTarget)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    let mode = 0o600;
    try {
        const existing = statSync(writeTarget);
        if (existing.isFile())
            mode = existing.mode & 0o777;
    }
    catch {
        // Missing or unreadable target: create with private default permissions.
    }
    let fd;
    try {
        fd = openSync(tempPath, "wx", mode);
        if (process.platform !== "win32") {
            try {
                fchmodSync(fd, mode);
            }
            catch {
                // Mode preservation is best-effort on filesystems without POSIX modes.
            }
        }
        const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
        let offset = 0;
        while (offset < data.length) {
            const written = writeSync(fd, data, offset, data.length - offset);
            if (written <= 0)
                throw new Error(`Short write: ${offset} of ${data.length} bytes reached ${writeTarget}.`);
            offset += written;
        }
        fsyncSync(fd);
        closeSync(fd);
        fd = undefined;
        renameSync(tempPath, writeTarget);
    }
    catch (error) {
        if (fd !== undefined) {
            try {
                closeSync(fd);
            }
            catch {
                // Ignore close errors while unwinding.
            }
        }
        try {
            unlinkSync(tempPath);
        }
        catch {
            // Temp file may not exist or may already be renamed.
        }
        throw error;
    }
}
//# sourceMappingURL=atomic-write.js.map