/** Verified download, atomic write and failure reporting for the downloaded add-ons. */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { failedAction } from "./doctor-apply-results.js";
import { joinFor } from "./doctor-media-extensions.js";
import type { DoctorApplyAction, DoctorDeps, DoctorTargetId } from "./doctor-types.js";
import { downloadBufferWithPolicy, isAllowedGithubReleaseHost, VideoDownloadError } from "./doctor-video-download.js";
import type { UpstreamAsset } from "./upstream-manifest.js";

export function downloadFailure(target: DoctorTargetId, error: unknown, manual: string): DoctorApplyAction {
  const code = error instanceof VideoDownloadError && error.code === "timeout" ? "timeout" : "command-failed";
  // The shared ZIP extractor names its first consumer in its messages.
  const consumer = target === "typst" ? "Typst" : target === "gmic" ? "G'MIC" : "Rhubarb";
  const detail = (error instanceof Error ? error.message : String(error)).replaceAll("Real-ESRGAN", consumer);
  return failedAction(target, `Installation failed: ${detail} Manual action: ${manual}`, code);
}

/** Size and digest are checked before the bytes reach disk or the extractor. */
export async function downloadVerified(
  deps: DoctorDeps, asset: Required<UpstreamAsset>, maxBytes: number, signal?: AbortSignal,
  allowedHost: (host: string) => boolean = isAllowedGithubReleaseHost,
): Promise<Buffer> {
  const data = await downloadBufferWithPolicy(deps.fetchImpl, asset.url, {
    allowedHost, maxBytes, maxRedirects: 5, timeoutMs: 900_000,
    ...(signal ? { signal } : {}),
  });
  if (data.byteLength !== asset.bytes) {
    throw new Error(`Download size mismatch (expected ${asset.bytes} bytes, got ${data.byteLength}).`);
  }
  const digest = createHash("sha256").update(data).digest("hex");
  if (digest !== asset.sha256.toLowerCase()) {
    throw new Error(`Download SHA-256 mismatch (expected ${asset.sha256}, got ${digest}).`);
  }
  return data;
}

export function writeExecutable(deps: DoctorDeps, path: string, data: Buffer): void {
  mkdirSync(joinFor(deps, path, ".."), { recursive: true });
  const temp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(temp, data, { flag: "wx", mode: 0o755 });
    if (deps.platform !== "win32") chmodSync(temp, 0o755);
    renameSync(temp, path);
  } finally {
    try { unlinkSync(temp); } catch { /* renamed into place, or never created */ }
  }
}
