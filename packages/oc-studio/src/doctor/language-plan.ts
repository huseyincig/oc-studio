/** Pure planner: which tools the chosen production languages and hardware call for. */
import { tesseractLangsFor } from "../language-config.js";
import { isPiperVoicesOnlyPending, PIPER_VOICES_CACHED } from "./doctor-piper-tts.js";
import { isSeslenPrewarmPending, SESLEN_VOICE_CACHED } from "./doctor-seslen-cache.js";
import { isPlatformUnsupported } from "./doctor-types.js";
import type {
  DoctorItem, DoctorReport, DoctorTargetId, LanguageDownloadEstimate, LanguageInstallPlan,
} from "./doctor-types.js";
import type { HardwareReport } from "./hardware-profile.js";
import { upstream } from "./upstream-manifest.js";

const OCR_LANGUAGES: readonly string[] = ["tr", "en", "de", "fr"];
const CACHED = "unless already cached";

/** Production languages with a pinned Piper voice; Turkish is covered by Seslen. */
const PIPER_LANGUAGES: readonly string[] = ["en", "de", "fr"];
const UNKNOWN_CHOICE = "undecided";

function manifestMB(component: "whisper-model" | "cmudict" | "piper-voices"): number {
  const assets = Object.values(upstream[component].assets);
  return Math.round(assets.reduce((total, asset) => total + asset.bytes, 0) / 1_000_000);
}

const estimate = (target: DoctorTargetId, label: string, approxMB: number | null = null): LanguageDownloadEstimate =>
  ({ target, label, approxMB });

/** Report line shown while no production language is saved. */
export function languageChoiceLines(report: DoctorReport): string[] {
  return report.languagePlan?.configured === false
    ? ["production language choice needed (Turkish, English, German, French, another language, or not sure yet): save the user's answer as productionLanguages with oc_doctor_apply."]
    : [];
}

function seslenUpfront(item: DoctorItem | undefined): LanguageDownloadEstimate {
  if (item?.detail === SESLEN_VOICE_CACHED) return estimate("seslen-tts", "Seslen TTS Python packages");
  const label = isSeslenPrewarmPending(item)
    ? "Seslen TTS voice weights pre-warm"
    : "Seslen TTS packages and voice weights";
  return estimate("seslen-tts", label, 330);
}

function piperUpfront(item: DoctorItem | undefined): LanguageDownloadEstimate {
  if (item?.detail === PIPER_VOICES_CACHED) return estimate("piper-tts", "Piper TTS Python packages");
  const label = isPiperVoicesOnlyPending(item) ? "Piper TTS voices" : "Piper TTS packages and voices";
  return estimate("piper-tts", label, manifestMB("piper-voices"));
}

function upfrontFor(
  target: DoctorTargetId, ocrLanguages: readonly string[],
  seslen: DoctorItem | undefined, piper: DoctorItem | undefined,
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
    case "piper-tts":
      return piperUpfront(piper);
    default:
      return estimate(target, "Whisper.cpp binary");
  }
}

export function buildLanguageInstallPlan(
  languages: string[] | undefined,
  _hardware: HardwareReport | undefined,
  items: DoctorItem[],
): LanguageInstallPlan {
  const chosen = languages ?? [];
  const turkish = chosen.includes("tr");
  const needsPiper = chosen.length === 0 ||
    chosen.some((code) => code === UNKNOWN_CHOICE || PIPER_LANGUAGES.includes(code));
  const installed = (target: DoctorTargetId): boolean =>
    items.some((item) => item.target === target && item.status === "ok");
  const candidates: ReadonlyArray<readonly [DoctorTargetId, boolean]> = [
    ["piper-tts", needsPiper],
    ["seslen-tts", turkish],
    ["cmudict", turkish],
    ["whisper-cpp", true],
    ["whisper-model", true],
  ];
  const recommendedTargets: DoctorTargetId[] = [];
  const deferredTargets: DoctorTargetId[] = [];
  const alreadyInstalled: DoctorTargetId[] = [];
  const notes: string[] = [];
  // No wheel on this host: the probe marks it unfixable, so it is neither installed nor installable.
  const piper = items.find((item) => item.target === "piper-tts");
  const unavailable = piper !== undefined && isPlatformUnsupported(piper);
  for (const [target, needed] of candidates) {
    if (target === "piper-tts" && unavailable) {
      if (needed) notes.push("Piper TTS is not available on this platform (no prebuilt wheel).");
    } else if (installed(target)) alreadyInstalled.push(target);
    else if (needed) recommendedTargets.push(target);
    else deferredTargets.push(target);
  }

  // Language plans cover only missing OCR packs; a full setup installs a missing Tesseract.
  if (items.some((item) => item.target === "tesseract" && item.path !== undefined && item.fixable)) {
    recommendedTargets.push("tesseract");
  }

  const seslen = items.find((item) => item.target === "seslen-tts");
  // uv only helps a fresh Python install; a weight or voice download reuses the existing venv.
  const usesUv = (recommendedTargets.includes("piper-tts") && !isPiperVoicesOnlyPending(piper)) ||
    (recommendedTargets.includes("seslen-tts") && !isSeslenPrewarmPending(seslen));
  if (usesUv && items.some((item) => item.target === "uv" && item.fixable)) {
    recommendedTargets.unshift("uv");
  }

  const ocrLanguages = tesseractLangsFor(languages);
  const upfrontDownloads = recommendedTargets.map((target) => upfrontFor(target, ocrLanguages, seslen, piper));
  const firstUseDownloads: LanguageDownloadEstimate[] = [];
  if (turkish) {
    // A recommended install pre-warms the weights, so they are only first-use when nothing will fetch them.
    if (!recommendedTargets.includes("seslen-tts") && seslen?.detail !== SESLEN_VOICE_CACHED) {
      firstUseDownloads.push(estimate("seslen-tts", `Seslen voice weights (${CACHED})`, 330));
    }
    firstUseDownloads.push(estimate("seslen-tts", `Optional --denetim speech recognizer (${CACHED})`, 360));
  }
  if (turkish) notes.push("Turkish offline voiceover: Seslen TTS uses about 1.45 GiB of RAM (RSS).");
  const unvoiced = chosen.filter((code) => code !== UNKNOWN_CHOICE && code !== "tr" && !PIPER_LANGUAGES.includes(code));
  if (unvoiced.length > 0) notes.push(`No managed offline voice for: ${unvoiced.join(", ")}.`);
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
