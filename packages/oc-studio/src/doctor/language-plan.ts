/** Pure planner: which tools the chosen production languages and hardware call for. */
import { tesseractLangsFor } from "../language-config.js";
import { isSeslenPrewarmPending, SESLEN_VOICE_CACHED } from "./doctor-seslen-cache.js";
import type {
  DoctorItem, DoctorReport, DoctorTargetId, LanguageDownloadEstimate, LanguageInstallPlan,
} from "./doctor-types.js";
import type { HardwareReport } from "./hardware-profile.js";
import { upstream } from "./upstream-manifest.js";

const LOW_MEMORY_MIB = 4608;
const OCR_LANGUAGES: readonly string[] = ["tr", "en", "de"];
const CACHED = "unless already cached";

function manifestMB(component: "whisper-model" | "cmudict"): number {
  const assets = Object.values(upstream[component].assets);
  return Math.round(assets.reduce((total, asset) => total + asset.bytes, 0) / 1_000_000);
}

const estimate = (target: DoctorTargetId, label: string, approxMB: number | null = null): LanguageDownloadEstimate =>
  ({ target, label, approxMB });

/** Report line shown while no production language is saved. */
export function languageChoiceLines(report: DoctorReport): string[] {
  return report.languagePlan?.configured === false
    ? ["production language choice needed (Turkish, English, German, another language, or not sure yet): save the user's answer as productionLanguages with oc_doctor_apply."]
    : [];
}

function seslenUpfront(item: DoctorItem | undefined): LanguageDownloadEstimate {
  if (item?.detail === SESLEN_VOICE_CACHED) return estimate("seslen-tts", "Seslen TTS Python packages");
  const label = isSeslenPrewarmPending(item)
    ? "Seslen TTS voice weights pre-warm"
    : "Seslen TTS packages and voice weights";
  return estimate("seslen-tts", label, 330);
}

function upfrontFor(
  target: DoctorTargetId, ocrLanguages: readonly string[], seslen: DoctorItem | undefined,
): LanguageDownloadEstimate {
  switch (target) {
    case "uv":
      return estimate(target, "uv Python environment manager", 30);
    case "tesseract":
      return estimate(target, `Tesseract OCR language packs (${ocrLanguages.join(", ")})`);
    case "whisper-model":
      return estimate(target, "Shared multilingual Whisper model (ggml-small.bin)", manifestMB(target));
    case "cmudict":
      return estimate(target, "CMUdict pronunciation dictionary", manifestMB(target));
    case "seslen-tts":
      return seslenUpfront(seslen);
    case "edge-tts":
      return estimate(target, "Edge TTS Python package");
    default:
      return estimate(target, "Whisper.cpp binary");
  }
}

export function buildLanguageInstallPlan(
  languages: string[] | undefined,
  hardware: HardwareReport | undefined,
  items: DoctorItem[],
): LanguageInstallPlan {
  const chosen = languages ?? [];
  const turkish = chosen.includes("tr");
  // Turkish alone is covered offline by Seslen; every other choice, or none yet, uses Edge TTS.
  const needsEdge = !turkish || chosen.some((code) => code !== "tr");
  const installed = (target: DoctorTargetId): boolean =>
    items.some((item) => item.target === target && item.status === "ok" && item.fixable !== true);
  const candidates: ReadonlyArray<readonly [DoctorTargetId, boolean]> = [
    ["edge-tts", needsEdge],
    ["seslen-tts", turkish],
    ["cmudict", turkish],
    ["whisper-cpp", true],
    ["whisper-model", true],
  ];
  const recommendedTargets: DoctorTargetId[] = [];
  const deferredTargets: DoctorTargetId[] = [];
  const alreadyInstalled: DoctorTargetId[] = [];
  for (const [target, needed] of candidates) {
    if (installed(target)) alreadyInstalled.push(target);
    else if (needed) recommendedTargets.push(target);
    else deferredTargets.push(target);
  }

  // Only an installed Tesseract that lacks packs; a missing one stays opt-in.
  if (items.some((item) => item.target === "tesseract" && item.path !== undefined && item.fixable)) {
    recommendedTargets.push("tesseract");
  }

  const seslen = items.find((item) => item.target === "seslen-tts");
  // uv only helps a fresh Python install; a weight pre-warm reuses the existing venv.
  const usesUv = recommendedTargets.includes("edge-tts") ||
    (recommendedTargets.includes("seslen-tts") && !isSeslenPrewarmPending(seslen));
  if (usesUv && items.some((item) => item.target === "uv" && item.status === "ok" && item.fixable)) {
    recommendedTargets.unshift("uv");
  }

  const ocrLanguages = tesseractLangsFor(languages);
  const upfrontDownloads = recommendedTargets.map((target) => upfrontFor(target, ocrLanguages, seslen));
  const firstUseDownloads: LanguageDownloadEstimate[] = [];
  const notes: string[] = [];
  if (turkish) {
    // A recommended install pre-warms the weights, so they are only first-use when nothing will fetch them.
    if (!recommendedTargets.includes("seslen-tts") && seslen?.detail !== SESLEN_VOICE_CACHED) {
      firstUseDownloads.push(estimate("seslen-tts", `Seslen voice weights (${CACHED})`, 330));
    }
    firstUseDownloads.push(estimate("seslen-tts", `Optional --denetim speech recognizer (${CACHED})`, 360));
  }
  if (turkish) notes.push("Turkish offline voiceover: Seslen TTS uses about 1.45 GiB of RAM (RSS).");
  const memory = hardware?.totalMemMiB;
  if (turkish && memory != null && memory <= LOW_MEMORY_MIB) {
    firstUseDownloads.push(estimate("ema-lightning", `EMA Lightning weights (${CACHED})`, 34));
    if (!installed("ema-lightning")) {
      deferredTargets.push("ema-lightning");
      upfrontDownloads.push(estimate("ema-lightning", "CPU PyTorch and EMA Lightning packages (only if added)"));
      notes.push(
        "Low memory: ema-lightning is a lighter optional Turkish voice. It installs CPU PyTorch plus about 34 MB of weights; the PyTorch size is not measured.",
      );
    }
  }
  if (chosen.includes("en")) {
    notes.push("Offline voiceover for supported locales: Kokoro (`hyperframes tts`).");
  }
  if (chosen.includes("de")) {
    notes.push("German has no offline Kokoro voice; German voiceover uses edge-tts.");
  }
  const withoutOcr = chosen.filter((code) => code !== "undecided" && !OCR_LANGUAGES.includes(code));
  if (withoutOcr.length > 0) notes.push(`No pinned OCR language pack for: ${withoutOcr.join(", ")}.`);

  return {
    configured: languages !== undefined,
    languages: [...chosen],
    recommendedTargets,
    deferredTargets,
    alreadyInstalled,
    ocrLanguages,
    upfrontDownloads,
    firstUseDownloads,
    notes,
  };
}
