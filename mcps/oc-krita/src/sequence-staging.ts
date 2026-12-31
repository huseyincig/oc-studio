/** Stage multi-file exports in a private sibling directory and publish them without clobbering. */
import { constants, copyFileSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

export interface StagedSequence {
  /** Directory the producer must write into. */
  stage: string;
  /** File names currently staged. */
  names(): string[];
  /** Rewrite staged absolute/workspace-relative paths inside a producer result to their final location. */
  relocate<T>(value: T): T;
  /** Vet every target first, then move; nothing is published if any target is refused. */
  publish(resolveTarget: (finalPath: string) => string, overwrite: boolean): void;
}

export function assertDistinctTargets(paths: string[]): void {
  const foldCase = process.platform === "win32" || process.platform === "darwin", seen = new Set<string>();
  for (const item of paths) {
    const key = foldCase ? path.resolve(item).toLowerCase() : path.resolve(item);
    if (seen.has(key)) throw new Error(`Several outputs resolve to the same file name "${path.basename(item)}"; rename the layers or add {layer}/{frame} to the pattern.`);
    seen.add(key);
  }
}

export async function withStagedSequence<T>(workspaceRoot: string, directory: string, produce: (staged: StagedSequence) => Promise<T>): Promise<T> {
  const stage = mkdtempSync(path.join(directory, ".oc-stage-"));
  const posix = (value: string): string => value.split(path.sep).join("/");
  const prefixes: Array<[string, string]> = [
    [stage, directory],
    [posix(path.relative(workspaceRoot, stage)), posix(path.relative(workspaceRoot, directory))],
  ];
  const relocate = (value: unknown): unknown => {
    if (typeof value === "string") {
      for (const [from, to] of prefixes) {
        if (value === from) return to || ".";
        if (value.startsWith(`${from}/`) || value.startsWith(`${from}${path.sep}`)) return to ? to + value.slice(from.length) : value.slice(from.length + 1);
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(relocate);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, relocate(item)]));
    return value;
  };
  const names = (): string[] => readdirSync(stage).sort();
  try {
    return await produce({
      stage,
      names,
      relocate: <V>(value: V): V => relocate(value) as V,
      publish(resolveTarget, overwrite) {
        const moves = names().map((name) => ({ from: path.join(stage, name), to: resolveTarget(path.join(directory, name)) }));
        assertDistinctTargets(moves.map((move) => move.to));
        for (const move of moves) {
          if (overwrite) renameSync(move.from, move.to);
          else copyFileSync(move.from, move.to, constants.COPYFILE_EXCL);
        }
      },
    });
  } catch (error) {
    if (error instanceof Error) error.message = error.message.split(stage).join(directory);
    throw error;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
