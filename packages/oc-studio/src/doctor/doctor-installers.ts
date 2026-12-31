import { mkdirSync } from "node:fs";
import { classifyExecFailure, failedAction, failureDetail } from "./doctor-apply-results.js";
import { applyCmudictInstall } from "./doctor-cmudict.js";
import { repoRootOf } from "./doctor-config-patch.js";
import { applyOpencodeConfig } from "./doctor-opencode-apply.js";
import { assertRecommendable, isBundleId, validateTargets } from "./doctor-apply-targets.js";
import { applyStudioIsolation } from "../studio-isolation.js";
import { isGitMonorepoCheckout } from "./doctor-repo-probe.js";
import { installKritaBridge } from "./doctor-krita-bridge.js";
import { FLATHUB_REPO_URL, planInstallTarget, planNativeLinuxFallback } from "./doctor-install-catalog.js";
import type { DoctorInstallPlan, DoctorInstallStep } from "./doctor-install-catalog.js";
import { applyRealesrganInstall, planYtDlpInstall, probeYtDlp, uvYtDlpBinPath } from "./doctor-local-tools.js";
import { installPiperTts } from "./doctor-piper-tts.js";
import { applyEarshotInstall } from "./doctor-media-extensions.js";
import {
  applyClipOnnxInstall, applyDeepFilterNetInstall, applyRhubarbInstall,
} from "./doctor-audio-vision-tools.js";
import { applyGmicInstall, applyTypstInstall } from "./doctor-gmic-typst.js";
import { applyOpenPencilSkillsInstall } from "./doctor-openpencil-skills.js";
import { pathApiFor } from "./doctor-path.js";
import { scrubInstallerEnv } from "./doctor-proc.js";
import { applyModelsWithReload } from "./doctor-models-apply.js";
import { completeWindowsTesseract, inspectTesseract } from "./doctor-optional-tools.js";
import { applyRetiredToolsCleanup } from "./doctor-retired-tools.js";
import { runDoctor } from "./doctor-probes-env.js";
import { isSeslenPrewarmPending } from "./doctor-seslen-cache.js";
import { linkSeslenTts, noteSeslenPrewarmFailure, planSeslenTtsPrewarm, seslenFailureManual, seslenTtsCliPath } from "./doctor-seslen-tts.js";
import { applyUvInstall, shouldAutoInjectUv, softenAutoUvFailure } from "./doctor-uv.js";
import {
  applyMakeMyClipSkillsInstall, applyWhisperCppInstall, applyWhisperModelInstall, linkManagedMakeMyClip,
} from "./doctor-video-install.js";
import { probeHyperframes } from "./doctor-probes-apps.js";
import { findBundledMakeMyClipSkillsDir, isMakeMyClipInstalled, probeMakeMyClip } from "./doctor-video-tools.js";
import { compareVersions, installSpec, shortVersion, upstream } from "./upstream-manifest.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_SCOPES, DOCTOR_TARGET_IDS, doctorTargetTitle, isPlatformUnsupported,
} from "./doctor-types.js";
import type {
  DoctorApplyAction, DoctorApplyOptions, DoctorApplyResult, DoctorDeps, DoctorExecResult,
  DoctorItem, DoctorReport, DoctorScope, DoctorTargetId,
} from "./doctor-types.js";

export { planInstallTarget } from "./doctor-install-catalog.js";
export type { DoctorInstallPlan, DoctorInstallStep } from "./doctor-install-catalog.js";
export type { DoctorApplyOptions } from "./doctor-types.js";

const MANAGED_NPM_TARGETS: readonly DoctorTargetId[] = [
  "openpencil", "three", "gltf-transform", "echarts", "katex", "viz", "zxing",
];

function mergeCommandEnv(base: NodeJS.ProcessEnv, override: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keys = new Set(Object.keys(override).map((key) => key.toLowerCase()));
  const merged = Object.fromEntries(Object.entries(base).filter(([key]) => !keys.has(key.toLowerCase())));
  return { ...merged, ...override };
}

async function runCommandStep(deps: DoctorDeps, step: DoctorInstallStep, signal?: AbortSignal): Promise<DoctorExecResult> {
  return deps.exec(step.file, step.args, {
    timeoutMs: step.timeoutMs,
    env: scrubInstallerEnv(step.env ? mergeCommandEnv(deps.env, step.env) : deps.env),
    ...(step.cwd ? { cwd: step.cwd } : {}),
    ...(signal ? { signal } : {}),
  });
}

const step = (file: string, args: string[], timeoutMs: number, cwd?: string): DoctorInstallStep =>
  ({ file, args, timeoutMs, ...(cwd ? { cwd } : {}) });

async function applyRepoUpdate(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction> {
  const target: DoctorTargetId = "repo-update";
  const repoRoot = repoRootOf(deps.packageRoot, deps.platform);
  if (!isGitMonorepoCheckout(deps)) {
    return { target, status: "skipped", message: "Not a git checkout; repository update is unavailable.", errorCode: "not-a-checkout" };
  }
  const plan = await planInstallTarget(target, deps);
  const status = await runCommandStep(deps, step("git", ["status", "--porcelain"], 10_000, repoRoot), signal);
  if (!status.ok) {
    return failedAction(target, `Unable to inspect git status: ${failureDetail(status)}`, classifyExecFailure(status), ["git", "status", "--porcelain"], status.status);
  }
  if (status.stdout.trim().length > 0) {
    return failedAction(target, "Repository has uncommitted changes; repo-update requires a clean working tree.", "git-dirty");
  }
  for (const command of plan.steps) {
    if (signal?.aborted) return failedAction(target, "Repository update aborted.", "aborted");
    const result = await runCommandStep(deps, command, signal);
    if (!result.ok) {
      return failedAction(
        target,
        `Command failed: ${command.file} ${command.args.join(" ")}: ${failureDetail(result)}`,
        classifyExecFailure(result),
        [command.file, ...command.args],
        result.status,
      );
    }
  }
  return { target, status: "fixed", message: "Repository updated, dependencies installed, and dist rebuilt." };
}

async function applyKritaBridge(deps: DoctorDeps, before?: DoctorReport): Promise<DoctorApplyAction> {
  const target: DoctorTargetId = "krita-bridge";
  try {
    const wasRunning = before?.items.some((item) => item.id === "krita-bridge" && item.summary.includes("responding on loopback")) ?? false;
    const result = installKritaBridge(deps);
    return {
      target,
      status: "fixed",
      restartRequired: wasRunning,
      message: wasRunning
        ? `Updated Krita bridge files (${result.files.length}) and enabled them in ${result.kritaRcPath}. Restart running Krita to reload the plugin.`
        : `Installed Krita bridge files (${result.files.length}) and enabled them in ${result.kritaRcPath}. Ready on demand when Krita tools run.`,
    };
  } catch (error) {
    return failedAction(
      target,
      `Unable to install Krita bridge: ${error instanceof Error ? error.message : String(error)}`,
      "source-missing",
    );
  }
}

function nodeGateFailure(before: DoctorReport, target: DoctorTargetId): DoctorApplyAction | undefined {
  const node = before.items.find((item) => item.id === "node");
  if (node?.status === "ok") return undefined;
  const version = node?.version ? `Node.js ${node.version}` : "Node.js";
  const product = target.startsWith("hyperframes") ? "HyperFrames" : doctorTargetTitle(target);
  return failedAction(target, `${version} does not meet the ${product} requirement (Node.js >= ${shortVersion(upstream.node.min)}).`, "node-too-old");
}

function makeMyClipNodeGate(before: DoctorReport): DoctorApplyAction | undefined {
  const node = before.items.find((item) => item.id === "node");
  const min = upstream["node-makemyclip"].min;
  const order = node?.version ? compareVersions(node.version, min) : undefined;
  if (order === 0 || order === 1) return undefined;
  const detected = node?.version ? `Node.js ${node.version}` : "Node.js";
  return failedAction("makemyclip", `${detected} does not meet the MakeMyClip Editor requirement (Node.js >= ${shortVersion(min)}). Upgrade Node.js from https://nodejs.org and retry.`, "node-too-old");
}

/** An install can succeed while an older copy earlier on PATH keeps winning. */
async function shadowedUpgradeFailure(
  deps: DoctorDeps, target: DoctorTargetId, executed: DoctorInstallPlan,
): Promise<DoctorApplyAction | undefined> {
  if (target !== "hyperframes" && target !== "makemyclip" && target !== "yt-dlp") return undefined;
  const probe = { hyperframes: probeHyperframes, makemyclip: probeMakeMyClip, "yt-dlp": probeYtDlp }[target];
  const item = await probe(deps);
  const unverified = target === "yt-dlp" && item.status === "warning";
  if (item.status !== "outdated" && !unverified) return undefined;
  const floor = `the minimum security version ${upstream["yt-dlp"].min}`;
  const manager = executableName(executed.steps[0]?.file ?? "").replace(/\.exe$/, "");
  if (target === "yt-dlp" && manager !== "uv" && manager !== "pipx") {
    const state = unverified ? `could not be verified against ${floor}` : `(version ${item.version}) is still below ${floor}`;
    return failedAction(
      target,
      `The system package manager finished, but the copy at ${item.path} ${state}. ` +
        `Install "${installSpec(target)}" with uv or pipx instead.`,
      "command-failed",
    );
  }
  const found = unverified
    ? `${item.path} is still the one that resolves and its version could not be verified against ${floor}`
    : `${item.path} (version ${item.version}) is still the one that resolves`;
  return failedAction(
    target,
    `Installed ${installSpec(target)}, but ${found}. Remove or update that copy, or put the new install earlier on PATH.`,
    "command-failed",
  );
}

function executableName(file: string): string {
  return file.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? file.toLowerCase();
}

function isFlatpakPlan(plan: DoctorInstallPlan): boolean {
  return plan.steps.length > 0 && plan.steps.every((command) => executableName(command.file) === "flatpak");
}

type PlanRunOutcome =
  | { status: "ok" }
  | { status: "aborted" }
  | {
      status: "failed";
      result: DoctorExecResult;
      command: DoctorInstallStep;
      fallbackPrefix?: string;
    };

async function runInstallPlan(
  deps: DoctorDeps,
  target: DoctorTargetId,
  plan: DoctorInstallPlan,
  signal: AbortSignal | undefined,
  executedOnce: Set<string>,
): Promise<PlanRunOutcome> {
  const flatpakPlan = isFlatpakPlan(plan);
  let flatpakUser = false;
  for (const command of plan.steps) {
    if (signal?.aborted) return { status: "aborted" };
    if (command.onceKey && executedOnce.has(command.onceKey)) continue;
    if (command.onceKey) executedOnce.add(command.onceKey);
    let activeCommand = command;
    if (
      flatpakPlan &&
      executableName(command.file) === "flatpak" &&
      command.args[0] === "install" &&
      flatpakUser &&
      !command.args.includes("--user")
    ) {
      const args = [...command.args];
      const flathubIndex = args.indexOf("flathub");
      if (flathubIndex >= 0) args.splice(flathubIndex, 0, "--user");
      else args.push("--user");
      activeCommand = { ...command, args };
    }
    let result = await runCommandStep(deps, activeCommand, signal);
    let fallbackPrefix: string | undefined;
    if (
      !result.ok &&
      target === "hyperframes" &&
      deps.platform !== "win32" &&
      command.file === "npm" &&
      command.args[0] === "install" &&
      command.args.includes("-g") &&
      (classifyExecFailure(result) === "permission-denied" || result.errorCode === "EACCES")
    ) {
      const api = pathApiFor(deps.platform, deps.homeDir);
      const prefix = api.join(deps.homeDir, ".local");
      try {
        mkdirSync(prefix, { recursive: true });
      } catch {
        // Let npm report any remaining filesystem error.
      }
      fallbackPrefix = prefix;
      activeCommand = {
        ...command,
        args: ["install", "-g", "--prefix", prefix, command.args.at(-1) ?? installSpec("hyperframes")],
      };
      result = await runCommandStep(deps, activeCommand, signal);
    }
    if (
      !result.ok &&
      !result.aborted &&
      flatpakPlan &&
      executableName(command.file) === "flatpak" &&
      command.args[0] === "remote-add" &&
      !command.args.includes("--user")
    ) {
      const repoUrl = command.args[command.args.length - 1] ?? FLATHUB_REPO_URL;
      activeCommand = {
        ...command,
        args: ["remote-add", "--if-not-exists", "--user", "flathub", repoUrl],
      };
      result = await runCommandStep(deps, activeCommand, signal);
      if (result.ok) flatpakUser = true;
    }
    if (!result.ok) {
      return {
        status: "failed",
        result,
        command: activeCommand,
        ...(fallbackPrefix !== undefined ? { fallbackPrefix } : {}),
      };
    }
  }
  return { status: "ok" };
}

function planFailureAction(
  target: DoctorTargetId,
  outcome: Extract<PlanRunOutcome, { status: "failed" }>,
  planManualCommand: string,
): DoctorApplyAction {
  const { result, command, fallbackPrefix } = outcome;
  let errorCode = classifyExecFailure(result);
  if (
    errorCode !== "permission-denied" &&
    errorCode !== "aborted" &&
    errorCode !== "timeout" &&
    executableName(command.file) === "sudo" &&
    command.args[0] === "-n"
  ) {
    errorCode = "permission-denied";
  }
  const manualCommand =
    fallbackPrefix !== undefined
      ? `npm ${command.args.join(" ")}`
      : planManualCommand;
  const manual =
    errorCode === "permission-denied"
      ? ` Permission was denied; run manually with elevation: ${manualCommand}`
      : ` Manual command: ${manualCommand}`;
  return failedAction(
    target,
    `Installer failed: ${failureDetail(result)}.${manual}`,
    errorCode,
    [command.file, ...command.args],
    result.status,
  );
}

/** uv will not replace a launcher it does not own, so that failure names the file to clear. */
function ytDlpFailureAction(
  deps: DoctorDeps,
  outcome: Extract<PlanRunOutcome, { status: "failed" }>,
  manualCommand: string,
): DoctorApplyAction {
  const action = planFailureAction("yt-dlp", outcome, manualCommand);
  const output = `${outcome.result.stderr}\n${outcome.result.stdout}`;
  if (!/executables? already exists?/i.test(output)) return action;
  return {
    ...action,
    message: `uv will not overwrite a yt-dlp it does not manage at ${uvYtDlpBinPath(deps)}. ` +
      `Remove or update that copy, then retry. Manual command: ${manualCommand}`,
  };
}

async function applyWindowsTesseract(
  deps: DoctorDeps,
  signal: AbortSignal | undefined,
  executedOnce: Set<string>,
): Promise<DoctorApplyAction> {
  const target = "tesseract" as const;
  // winget fails on an already installed package, so only run it when the binary is absent.
  if (!(await inspectTesseract(deps)).path) {
    const plan = await planInstallTarget(target, deps);
    const outcome = await runInstallPlan(deps, target, plan, signal, executedOnce);
    if (outcome.status === "failed") return planFailureAction(target, outcome, plan.manualCommand);
    if (outcome.status === "aborted") {
      return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
    }
  }
  return completeWindowsTesseract(deps, signal);
}

async function applyInstallTarget(
  deps: DoctorDeps,
  target: DoctorTargetId,
  before: DoctorReport,
  scope: DoctorScope,
  signal: AbortSignal | undefined,
  executedOnce: Set<string>,
  overwriteModels: boolean,
  modelProfile: DoctorApplyOptions["modelProfile"],
): Promise<DoctorApplyAction> {
  if (target === "uv") return applyUvInstall(deps, signal);
  if (target === "retired-tools") return applyRetiredToolsCleanup(deps);
  if (target === "repo-update") return applyRepoUpdate(deps, signal);
  if (target === "opencode-config") return applyOpencodeConfig(deps, scope);
  if (target === "studio-isolation") return applyStudioIsolation(deps);
  if (target === "oc-studio-models") return applyModelsWithReload(deps, scope, overwriteModels, modelProfile);
  if (target === "krita-bridge") return applyKritaBridge(deps, before);
  if (target === "realesrgan") return applyRealesrganInstall(deps, signal);
  if (target === "piper-tts") return installPiperTts(deps, signal);
  if (target === "earshot") return applyEarshotInstall(deps, signal);
  if (target === "clip-onnx") return nodeGateFailure(before, target) ?? applyClipOnnxInstall(deps, signal);
  if (target === "deepfilternet") return applyDeepFilterNetInstall(deps, signal);
  if (target === "rhubarb") return applyRhubarbInstall(deps, signal);
  if (target === "openpencil-skills") return applyOpenPencilSkillsInstall(deps, signal);
  if (target === "typst") return applyTypstInstall(deps, signal);
  if (target === "gmic" && deps.platform === "win32") return applyGmicInstall(deps, signal);
  if (target === "tesseract" && deps.platform === "win32") return applyWindowsTesseract(deps, signal, executedOnce);
  if (target === "whisper-cpp") return applyWhisperCppInstall(deps, signal);
  if (target === "whisper-model") return applyWhisperModelInstall(deps, signal);
  if (target === "cmudict") return applyCmudictInstall(deps, signal);
  if (target === "makemyclip-skills") {
    const bundled = await findBundledMakeMyClipSkillsDir(deps);
    if (bundled) return applyMakeMyClipSkillsInstall(deps, bundled, signal);
  }
  if (target === "makemyclip") {
    const gate = makeMyClipNodeGate(before);
    if (gate) return gate;
  }
  if (target === "hyperframes" || target === "hyperframes-skills" || MANAGED_NPM_TARGETS.includes(target)) {
    const gate = nodeGateFailure(before, target);
    if (gate) return gate;
  }
  const seslen = before.items.find((item) => item.target === "seslen-tts");
  const prewarm = target === "seslen-tts" && isSeslenPrewarmPending(seslen) && seslen?.path === seslenTtsCliPath(deps);
  const plan: DoctorInstallPlan = prewarm
    ? { target, kind: "command", ...planSeslenTtsPrewarm(deps) }
    : await planInstallTarget(target, deps);
  if (plan.steps.length === 0) {
    return failedAction(
      target,
      `No installer is available for ${doctorTargetTitle(target)}. Manual action: ${plan.manualCommand}`,
      "not-found",
    );
  }
  let outcome = await runInstallPlan(deps, target, plan, signal, executedOnce);
  if (
    outcome.status === "failed" &&
    deps.platform === "linux" &&
    isFlatpakPlan(plan) &&
    !signal?.aborted
  ) {
    const fallback = await planNativeLinuxFallback(target, deps);
    if (fallback && fallback.steps.length > 0) {
      const fallbackOutcome = await runInstallPlan(deps, target, fallback, signal, executedOnce);
      if (fallbackOutcome.status === "ok") {
        outcome = fallbackOutcome;
      } else if (fallbackOutcome.status === "failed") {
        return planFailureAction(target, fallbackOutcome, fallback.manualCommand);
      } else {
        outcome = fallbackOutcome;
      }
    }
  }
  let executed = plan;
  let manualCommand = plan.manualCommand;
  // Linux already plans uv/pipx first; a failed winget or Homebrew install falls back to it.
  if (outcome.status === "failed" && deps.platform !== "linux" && target === "yt-dlp" && !signal?.aborted) {
    const fallback = await planYtDlpInstall(deps);
    if (fallback && fallback.steps[0]?.file !== plan.steps[0]?.file) {
      const altPlan: DoctorInstallPlan = { target, kind: "command", steps: fallback.steps, manualCommand: fallback.manualCommand };
      outcome = await runInstallPlan(deps, target, altPlan, signal, executedOnce);
      executed = altPlan;
      manualCommand = fallback.manualCommand;
    }
  }
  if (outcome.status === "aborted") {
    return { target, status: "skipped", message: "Aborted before running installer.", errorCode: "aborted" };
  }
  // Before the failure return: a failed weight download still leaves a usable CLI.
  if (target === "seslen-tts") linkSeslenTts(deps);
  if (outcome.status === "failed") {
    if (target === "yt-dlp") return ytDlpFailureAction(deps, outcome, manualCommand);
    const manual = seslenFailureManual(deps, outcome.command.args, plan.manualCommand);
    return noteSeslenPrewarmFailure(planFailureAction(target, outcome, manual), outcome.command.args);
  }
  if (target === "makemyclip") linkManagedMakeMyClip(deps);
  const shadowed = await shadowedUpgradeFailure(deps, target, executed);
  if (shadowed) return shadowed;
  return {
    target,
    status: "installed",
    message: prewarm ? "Pre-warmed the Seslen TTS voice weights." : target === "antv-infographic"
      ? `Installed ${doctorTargetTitle(target)}; oc_infographic can render now.`
      : MANAGED_NPM_TARGETS.includes(target)
        ? `Installed ${doctorTargetTitle(target)} into the managed npm prefix; oc_doctor reports its path.`
        : `Installed ${doctorTargetTitle(target)}. Open a new session or restart OpenCode if the CLI is not yet on PATH.`,
  };
}

function validateScope(scope: string | undefined): DoctorScope {
  const resolved = scope ?? "all";
  if (!(DOCTOR_SCOPES as readonly string[]).includes(resolved)) {
    throw new TypeError(`invalid-scope: ${String(scope)}`);
  }
  return resolved as DoctorScope;
}

/** Applies install/fix targets sequentially, re-probing before and after. */
export async function applyDoctor(
  deps: DoctorDeps,
  options: DoctorApplyOptions,
): Promise<DoctorApplyResult> {
  if (options.confirm !== true) {
    throw new TypeError("confirmation-required: oc_doctor_apply requires confirm: true.");
  }
  const scope = validateScope(options.scope);
  const validated = validateTargets(options.targets, options.includeRecommended === true);
  const signal = options.signal ?? deps.signal;
  const activeDeps = signal && deps.signal !== signal ? { ...deps, signal } : deps;
  const before = await runDoctor(activeDeps, { scope });
  assertRecommendable(options.includeRecommended, before.languagePlan?.configured);
  const fromAll = validated.includes("all");
  const explicitTargets = new Set(validated.filter((target): target is DoctorTargetId => !isBundleId(target)));
  const unsupportedSkip = (target: DoctorTargetId): DoctorItem | undefined => {
    if (!fromAll || explicitTargets.has(target)) return undefined;
    const item = before.items.find((entry) => entry.target === target);
    return item?.status === "unsupported" && !item.fixable ? item : undefined;
  };
  const selected = new Set<DoctorTargetId>();
  if (fromAll) {
    const allTargets = new Set<DoctorTargetId>(DOCTOR_ALL_TARGETS);
    for (const item of before.items) {
      if (!item.target || !allTargets.has(item.target) || isPlatformUnsupported(item)) continue;
      if (item.status === "missing" || item.status === "outdated" || item.status === "unsupported" ||
          ((item.status === "warning" || item.status === "error") && item.fixable)) {
        selected.add(item.target);
      }
    }
  }
  for (const target of explicitTargets) selected.add(target);
  if (options.includeRecommended) {
    for (const target of before.languagePlan?.recommendedTargets ?? []) selected.add(target);
  }
  const beforeMakeMyClip = before.items.find((item) => item.target === "makemyclip");
  const makeMyClipInBatch = selected.has("makemyclip") &&
    !(beforeMakeMyClip && isMakeMyClipInstalled(beforeMakeMyClip)) && !unsupportedSkip("makemyclip");
  if (makeMyClipInBatch) selected.add("opencode-config");
  // A uv that only "all" pulled in is still a convenience: its failure must not fail the Python tools.
  const uvNamed = explicitTargets.has("uv") ||
    (options.includeRecommended === true && before.languagePlan?.recommendedTargets.includes("uv") === true);
  const autoUv = shouldAutoInjectUv(
    new Set([...selected].filter((target) => uvNamed || target !== "uv")), before, explicitTargets,
  );
  if (autoUv) selected.add("uv");
  const requested = DOCTOR_TARGET_IDS.filter((target) => selected.has(target));
  const actions: DoctorApplyAction[] = [];
  const executedOnce = new Set<string>();
  /** Skips that neither fail the run nor count as remaining. */
  const tolerated = new Set<DoctorTargetId>();
  for (const target of requested) {
    if (signal?.aborted) {
      actions.push({ target, status: "skipped", message: "Aborted before action.", errorCode: "aborted" });
      continue;
    }
    const unsupported = unsupportedSkip(target);
    if (unsupported) {
      tolerated.add(target);
      actions.push({
        target, status: "skipped",
        message: unsupported.hint ?? unsupported.summary,
        ...(unsupported.errorCode ? { errorCode: unsupported.errorCode } : {}),
      });
      continue;
    }
    const current = before.items.find((item) => item.target === target);
    const selfChecksOk = target === "repo-update" || target === "oc-studio-models" || target === "studio-isolation" || (target === "uv" && !current?.path);
    const forceOpencodeAfterMakeMyClip = makeMyClipInBatch && target === "opencode-config";
    // These probes check file sizes or `--version`, not digests; an explicit request lets the installer verify them.
    const verifyDigests = (target === "piper-tts" || target === "clip-onnx" || target === "deepfilternet") &&
      explicitTargets.has(target) && !(current && isPlatformUnsupported(current));
    const nothingToDo = current !== undefined && (current.status === "ok" || isPlatformUnsupported(current) ||
      (current.status === "warning" && !current.fixable));
    if (!selfChecksOk && !verifyDigests && !forceOpencodeAfterMakeMyClip && nothingToDo) {
      actions.push({ target, status: "already_ok", message: current?.status === "ok" ? `${doctorTargetTitle(target)} is already up to date.` : `${doctorTargetTitle(target)} needs no automatic change: ${current?.summary}` });
      continue;
    }
    try {
      const overwrite = options.overwriteModels === true && explicitTargets.has("oc-studio-models");
      actions.push(await applyInstallTarget(
        activeDeps, target, before, scope, signal, executedOnce, overwrite, options.modelProfile,
      ));
    } catch (error) {
      actions.push(failedAction(target, `Unexpected error: ${error instanceof Error ? error.message : String(error)}`, "unknown"));
    }
    if (autoUv && target === "uv") {
      const action = await softenAutoUvFailure(activeDeps, actions.pop()!);
      if (action.status === "skipped" && action.errorCode !== "aborted") tolerated.add(target);
      actions.push(action);
    }
  }
  const after = await runDoctor(activeDeps, { scope });
  const itemFor = (report: DoctorReport, target: DoctorTargetId): DoctorItem | undefined =>
    report.items.find((item) => item.target === target);
  const actionable = new Set<DoctorItem["status"]>(["missing", "outdated", "unsupported", "error"]);
  const isActionable = (item: DoctorItem | undefined): boolean =>
    item !== undefined && !isPlatformUnsupported(item) &&
    (actionable.has(item.status) || (item.status === "warning" && item.fixable));
  const fixed = requested.filter((target) => {
    const prior = itemFor(before, target);
    return prior !== undefined && prior.status !== "ok" && itemFor(after, target)?.status === "ok";
  });
  const restartPending = new Set(actions
    .filter((action) => action.restartRequired === true && action.status !== "failed")
    .map((action) => action.target));
  const remaining = requested.filter((target) => {
    if (tolerated.has(target)) return false;
    const now = itemFor(after, target);
    if (!now) return false;
    if (isActionable(now)) return true;
    return now.status === "warning" && restartPending.has(target);
  });
  const regressed = DOCTOR_TARGET_IDS.filter((target) => {
    const prior = itemFor(before, target)?.status;
    return prior === "ok" && isActionable(itemFor(after, target));
  });
  const ok = actions.every((action) => action.status !== "failed" &&
    (action.status !== "skipped" || tolerated.has(action.target))) && remaining.length === 0;
  return { ok, scope, requested, actions, before, after, diff: { fixed, remaining, regressed } };
}
