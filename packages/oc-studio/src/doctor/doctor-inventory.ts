import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MODEL_PROFILES_FILE } from "./doctor-models-preset.js";
import type { DoctorReport } from "./doctor-types.js";

// Two levels up is the package root from both `src/doctor` and `dist/doctor`.
const packagePath = (relative: string): string =>
  fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const INVENTORY_PATH = packagePath("skills/oc-creative-direction/references/studio-capability-inventory.md");
const PROFILES_PATH = packagePath(`examples/${MODEL_PROFILES_FILE}`);

/** Names the loaded reference files, so no role has to search the disk for them. */
export function withCapabilityInventory(report: DoctorReport): DoctorReport {
  return {
    ...report,
    ...(existsSync(INVENTORY_PATH) ? { capabilityInventoryPath: INVENTORY_PATH } : {}),
    ...(existsSync(PROFILES_PATH) ? { modelProfilesPath: PROFILES_PATH } : {}),
  };
}
