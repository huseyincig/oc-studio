/** Contracts, schema and bounds of the Director-only `oc_cleanup` tool. */

export const OC_CLEANUP_TOOL_NAME = "oc_cleanup";
export const CLEANUP_ACTIONS = ["plan", "apply", "restore", "purge"] as const;
export type CleanupAction = (typeof CLEANUP_ACTIONS)[number];

export const OC_CLEANUP_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["action", "projectId"],
  properties: {
    action: { type: "string", enum: [...CLEANUP_ACTIONS] },
    projectId: { type: "string", minLength: 1, maxLength: 200, description: "<slug>, or <client>:<slug>." },
    planId: { type: "string", minLength: 1, maxLength: 64, description: "From plan; required by apply and purge." },
    quarantineId: { type: "string", minLength: 1, maxLength: 64, description: "From plan or apply; required by restore." },
  },
} as const;

export const WORK_DIR = ".oc-work";
export const QUARANTINE_DIR = ".quarantine";
export const LOCK_NAME = ".cleanup.lock";
/**
 * The record holding quarantined HyperFrames backups. No worker owns it, so it never has a `childOutcome`
 * and project close therefore never moves or purges its files.
 */
export const BACKUP_RECORD_ID = "hyperframes-backups";

export const CLEANUP_LIMITS = {
  maxScanEntries: 20_000,
  maxDepth: 16,
  maxFileBytes: 512 * 1024 * 1024,
  maxHashBytes: 2 * 1024 * 1024 * 1024,
  maxRootsPerProject: 128,
  maxQuarantineEntries: 1_000,
  maxPlans: 32,
  planTtlMs: 15 * 60_000,
  maxListed: 100,
  minAgeMs: 5_000,
  retentionDays: 7,
} as const;

export const EXTERNAL_WRITER_NOTE = "Writers outside this OpenCode process cannot be ruled out.";

export class CleanupRefusal extends Error {
  constructor(message: string) {
    super(`oc_cleanup refused: ${message}`);
    this.name = "CleanupRefusal";
  }
}

export interface ProjectTarget {
  projectId: string;
  /** Workspace-relative project folder. */
  relative: string;
  /** Canonical project folder. */
  root: string;
  dev: string;
  ino: string;
  workspaceRoot: string;
}

export interface FileIdentity {
  dev: string;
  ino: string;
  size: number;
  mtimeMs: number;
  ctimeNs: string;
  sha256: string;
}

export interface QuarantineEntry {
  id: string;
  /** Project-relative path the file was moved from. */
  originRel: string;
  name: string;
  dev: string;
  ino: string;
  size: number;
  sha256: string;
  quarantinedAt: number;
}

/** Journalled before a rename or unlink and cleared after it. */
export interface PendingIntent {
  op: "quarantine" | "restore" | "purge";
  quarantineId: string;
  quarantineName: string;
  originRel: string;
  dev: string;
  ino: string;
  size: number;
  sha256: string;
  at: number;
}

export type ChildOutcome = "completed" | "failed" | "interrupted";

/** A root whose list is full is left to manual cleanup altogether. */
export const MAX_RESTORED_PATHS = 200;

/** One plugin-created `.oc-work/<callId>/` folder. */
export interface ScratchRoot {
  callId: string;
  projectId: string;
  canonicalProjectRoot: string;
  rootDev: string;
  rootIno: string;
  childSessionId?: string;
  /** The session whose delegation created this folder. */
  parentSessionId?: string;
  /** How the worker's last execution ended; unset while it runs or when that was never seen. */
  childOutcome?: ChildOutcome;
  /** Files somebody restored on purpose; automatic cleanup never deletes them. */
  restoredPaths?: string[];
  createdAt: number;
  /** "orphaned": no owner can be confirmed, so its files are only reported. */
  state: "active" | "terminal" | "orphaned";
  quarantineEntries: QuarantineEntry[];
  pendingIntent?: PendingIntent;
}

/** Cancelled or failed work is evidence for recovery; no later event or cleanup may discard it. */
export const endedUnsuccessfully = (root: ScratchRoot): boolean =>
  root.childOutcome === "failed" || root.childOutcome === "interrupted";

export interface ProjectRecord {
  version: 1;
  canonicalProjectRoot: string;
  roots: ScratchRoot[];
}

export type CandidateClass = "PROTECT" | "QUARANTINE" | "REVIEW";

export interface CleanupCandidate {
  /** Project-relative, forward slashes. */
  path: string;
  class: CandidateClass;
  reason: string;
  bytes: number;
  callId?: string;
  identity?: FileIdentity;
}

export interface ScratchPlan {
  project: ProjectTarget;
  callId: string;
  /** Added to the specialist's assignment. */
  line: string;
}

export interface CreatedScratch extends ScratchPlan {
  rootDev: string;
  rootIno: string;
  /** Project folders made for this launch, shallowest first. */
  createdDirs?: string[];
}

export interface ScratchSettlement {
  prompt: string;
  childSessionId?: string;
  running: boolean;
  /** For a call that returned finished; defaults to "completed". */
  outcome?: ChildOutcome;
}

/** What the delegation hooks need from the scratch tracker. */
export interface ScratchHooks {
  prepare(parentSessionId: string, prompt: string): Promise<ScratchPlan | undefined>;
  create(plan: ScratchPlan): CreatedScratch | undefined;
  commit(created: CreatedScratch, parentSessionId: string, hostCallId: string, childSessionId?: string): Promise<boolean>;
  settle(parentSessionId: string, hostCallId: string, settlement: ScratchSettlement): Promise<void>;
  /** Call before a child is reused: its unfinished folders become report-only. */
  sealChild(childSessionId: string): Promise<void>;
}
