import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DoctorReport } from "./doctor-types.js";

// Two levels up is the package root from both `src/doctor` and `dist/doctor`.
const INVENTORY_PATH = fileURLToPath(new URL(
  "../../skills/oc-creative-direction/references/studio-capability-inventory.md",
  import.meta.url,
));

/** Names the loaded capability inventory, so no role has to search the disk for it. */
export function withCapabilityInventory(report: DoctorReport): DoctorReport {
  return existsSync(INVENTORY_PATH) ? { ...report, capabilityInventoryPath: INVENTORY_PATH } : report;
}
