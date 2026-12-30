import { applyOcStudioModels } from "./doctor-models.js";
import type { ModelProfileId } from "./doctor-models.js";
import type { DoctorApplyAction, DoctorDeps, DoctorScope } from "./doctor-types.js";

/** Applies the role model preset, reloads agents, then moves the director session onto it. */
export async function applyModelsWithReload(
  deps: DoctorDeps,
  scope: DoctorScope,
  overwriteModels: boolean,
  modelProfile?: ModelProfileId,
): Promise<DoctorApplyAction> {
  const action = await applyOcStudioModels(deps, scope, {
    overwriteModels, ...(modelProfile ? { modelProfile } : {}),
  });
  if (action.status !== "fixed" && action.status !== "already_ok") return action;
  let reloaded = false;
  if (typeof deps.reloadAgent === "function") {
    try {
      await deps.reloadAgent();
      reloaded = true;
    } catch {
      // Reported below through restartRequired.
    }
  }
  // Without a reload the loaded config is still the old one.
  if (action.status === "fixed" && !reloaded) return { ...action, restartRequired: true };
  const switched = await deps.syncDirectorSession?.().catch(() => undefined);
  return switched
    ? { ...action, message: `${action.message} Switched the active Creative Director session to ${switched}.` }
    : action;
}
