import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { buildDoctorCommandText } from "../src/doctor/doctor-command.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import { formatDoctorReport } from "../src/doctor/doctor-tools.js";
import type { DoctorTargetId } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const ADD_ONS: DoctorTargetId[] = [
  "uv", "tesseract", "seslen-tts", "piper-tts", "cmudict", "antv-infographic", "openpencil", "three",
  "gltf-transform", "earshot", "echarts", "katex", "viz", "clip-onnx", "deepfilternet", "rhubarb", "zxing",
  "openpencil-skills", "typst", "gmic",
];

/** Only fixture files exist, so host installs cannot leak into the probes. */
function fresh(platform: NodeJS.Platform = "linux", arch = "x64") {
  const fx = makeRepoFixture({ platform });
  return { ...fx.deps, arch, existsSync: (path: string) => path.startsWith(fx.root) && existsSync(path) };
}

describe("a fresh machine", () => {
  it("reports every add-on tool as missing and never claims the environment is OK", async () => {
    const report = await runDoctor(fresh());
    expect(report.ok).toBe(false);
    expect(report.missing).toEqual(expect.arrayContaining(ADD_ONS));
    for (const target of ADD_ONS) {
      const item = report.items.find((entry) => entry.target === target);
      expect(item).toMatchObject({ status: "missing", fixable: true });
      expect(item?.summary).toContain('is not installed; run /oc-doctor or oc_doctor_apply targets: ["all"] to install.');
    }
    const text = `${formatDoctorReport(report)}\n${buildDoctorCommandText(report)}`;
    expect(text).not.toContain("environment OK");
    expect(text).not.toMatch(/install on demand|\[optional|optional (tool|target)/i);
  });

  it("keeps platform-unsupported tools visible but neither missing nor outdated", async () => {
    const report = await runDoctor(fresh("darwin", "x64"));
    expect(report.items.find((entry) => entry.target === "clip-onnx"))
      .toMatchObject({ status: "unsupported", fixable: false, errorCode: "unsupported" });
    expect(report.missing).not.toContain("clip-onnx");
    expect(report.outdated).not.toContain("clip-onnx");
    expect(formatDoctorReport(report)).toContain("unsupported on this platform: clip-onnx");
  });

  it("does not let a platform limitation alone fail an otherwise healthy report", async () => {
    const report = await runDoctor(fresh("darwin", "x64"));
    const healthy = report.items.filter((entry) => entry.status === "ok" || entry.target === "clip-onnx");
    const text = formatDoctorReport({ ...report, ok: true, items: healthy, missing: [], outdated: [], warnings: [] });
    expect(text).toContain("environment OK (unsupported on this platform: clip-onnx)");
  });
});
