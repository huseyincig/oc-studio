import { applyOcStudioModels } from "./doctor-models.js";
import type { DoctorApplyAction, DoctorDeps, DoctorScope } from "./doctor-types.js";

/** Applies the role model preset, then reloads agents so the change takes effect. */
export async function applyModelsWithReload(
  deps: DoctorDeps,
  scope: DoctorScope,
  overwriteModels: boolean,
): Promise<DoctorApplyAction> {
  const action = await applyOcStudioModels(deps, scope, { overwriteModels });
  if (action.status !== "fixed") return action;
  if (typeof deps.reloadAgent !== "function") {
    return { ...action, restartRequired: true };
  }
  try {
    await deps.reloadAgent();
    return action;
  } catch {
    return { ...action, restartRequired: true };
  }
}
