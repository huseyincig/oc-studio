/** Animation timeline and keyframe MCP tool for oc-krita; frame-sequence export is injected by the export module. */
import type { DocumentSession, JsonObject, KritaAnimationOpKind, ToolContext, ToolDefinition, ToolResult } from "./types.js";
import {
  argNumber, argString, callBridgeChecked, describeSnapshot, jsonResult, persistBridgeWorkingCopy, reqString, requireRunningBridge,
  restoreLiveDocument, syncLiveDocumentToWorkingCopy, type OcKritaRuntime,
} from "./tools-doc.js";
import { errorMessage } from "./mcp-stdio.js";

const ANIMATION_OP_KINDS: KritaAnimationOpKind[] = [
  "configure_timeline", "set_current_frame", "export_frame_sequence",
  "add_keyframe", "duplicate_keyframe", "remove_keyframe", "toggle_onion_skin",
];
const MUTATING_ANIMATION_OPS = new Set<KritaAnimationOpKind>(["configure_timeline", "add_keyframe", "duplicate_keyframe", "remove_keyframe", "toggle_onion_skin"]);
const FRAME_REQUIRED_OPS = new Set<KritaAnimationOpKind>(["add_keyframe", "duplicate_keyframe", "remove_keyframe"]);
const MAX_FRAME = 10000;
// Timeline ops run a Krita action, so a failure can leave the live document changed.
const TIMELINE_ACTION_OPS = new Set<KritaAnimationOpKind>([...FRAME_REQUIRED_OPS, "toggle_onion_skin"]);
// Codes the bridge only returns before the action is triggered.
const UNTOUCHED_CODES = new Set(["KEYFRAME_OP_UNSUPPORTED", "INVALID_ARGUMENT", "INVALID_OPERATION", "LAYER_LOCKED", "LAYER_NOT_FOUND", "NO_ACTIVE_LAYER", "DOCUMENT_NOT_FOUND", "NO_DOCUMENT", "UNSUPPORTED_OP", "UNAUTHORIZED", "BRIDGE_BUSY"]);

function mayHaveChanged(error: unknown): boolean {
  const code = (error as { code?: string }).code ?? /failed \[([A-Z_]+)\]/.exec(errorMessage(error))?.[1];
  return code === undefined || !UNTOUCHED_CODES.has(code);
}

export function validateFrameValue(value: number | undefined, key: string): void {
  if (value === undefined) return;
  if (!Number.isInteger(value) || value < 0 || value > MAX_FRAME) throw new Error(`\`${key}\` must be an integer between 0 and ${MAX_FRAME}.`);
}

export function framePayload(docId: string, op: KritaAnimationOpKind, data: JsonObject, extra: Record<string, unknown> = {}): ToolResult {
  return jsonResult({ ok: true, docId, action: "doc_animation_ops", op, ...data, ...extra });
}

export type FrameSequenceExporter = (args: JsonObject, context: ToolContext | undefined, session: DocumentSession) => Promise<ToolResult>;

export function createAnimTools(runtime: OcKritaRuntime, exportFrameSequence: FrameSequenceExporter): ToolDefinition[] {
  const animationOps: ToolDefinition = { name: "doc_animation_ops", description: "Configure timeline FPS/frame range, set current frame, add/duplicate/remove a layer keyframe, toggle layer onion skin, or export a workspace-confined numbered frame sequence via bridge or headless CLI --export-sequence fallback. Keyframe and onion skin ops need the live bridge, the document shown in the active Krita view and an active timeline; they fail with KEYFRAME_OP_UNSUPPORTED instead of reporting unverified keyframe success.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, op: { type: "string", enum: ANIMATION_OP_KINDS }, layer: { type: "string", description: "Keyframe/onion skin target (default: active layer)." }, fps: { type: "number" }, frame: { type: "number" }, startFrame: { type: "number" }, endFrame: { type: "number" }, currentFrame: { type: "number" }, outputDir: { type: "string" }, outputPath: { type: "string" }, path: { type: "string" }, pattern: { type: "string" }, fileName: { type: "string" }, overwrite: { type: "boolean", description: "Replace existing frame files (default false)." } }, required: ["docId", "op"] },
    async handler(args, context) {
      const docId = reqString(args, "docId"), op = reqString(args, "op").trim();
      if (!ANIMATION_OP_KINDS.includes(op as KritaAnimationOpKind)) throw new Error(`Unsupported doc_animation_ops operation: ${op}. Allowed: ${ANIMATION_OP_KINDS.join(", ")}.`);
      const animationOp = op as KritaAnimationOpKind, session = runtime.store.getSession(docId), fps = argNumber(args, "fps");
      if (fps !== undefined && (!Number.isFinite(fps) || fps < 1 || fps > 120)) throw new Error("`fps` must be between 1 and 120.");
      const startFrame = argNumber(args, "startFrame"), endFrame = argNumber(args, "endFrame");
      validateFrameValue(argNumber(args, "frame"), "frame"); validateFrameValue(argNumber(args, "currentFrame"), "currentFrame");
      validateFrameValue(startFrame, "startFrame"); validateFrameValue(endFrame, "endFrame");
      if (startFrame !== undefined && endFrame !== undefined && endFrame < startFrame) throw new Error("`endFrame` must be greater than or equal to `startFrame`.");
      if (FRAME_REQUIRED_OPS.has(animationOp) && argNumber(args, "frame") === undefined) throw new Error(`\`frame\` is required for ${animationOp}.`);
      if (animationOp === "export_frame_sequence") return exportFrameSequence(args, context, session);
      const { client } = await requireRunningBridge(runtime, context?.signal), mutating = MUTATING_ANIMATION_OPS.has(animationOp);
      const timelineAction = TIMELINE_ACTION_OPS.has(animationOp);
      // A failed action is rolled back by reloading the working copy, so it must first hold any unsaved live edits.
      if (timelineAction) await syncLiveDocumentToWorkingCopy(runtime, client, session, context?.signal);
      const snapshot = mutating ? runtime.store.snapshotWorkingCopy(docId, argString(args, "label") ?? `doc_animation_ops:${animationOp}`) : undefined;
      let data: JsonObject, updated: DocumentSession, mutated = false;
      try {
        data = await callBridgeChecked(runtime, client, "doc_animation_ops", { ...args, document: session.workingPath, op: animationOp }, context?.signal);
        if (mutating) mutated = true;
        updated = mutating ? await persistBridgeWorkingCopy(runtime, client, session, context?.signal) : session;
      } catch (error) {
        if (snapshot && !mutated && timelineAction && mayHaveChanged(error)) {
          if (!await restoreLiveDocument(runtime, client, session.workingPath)) {
            throw new Error(`${errorMessage(error)} Restoring the live document could not be confirmed; the pre-operation state is kept as snapshot ${snapshot.id}. Close this document in Krita without saving.`);
          }
          runtime.store.deleteSnapshot(docId, snapshot.id);
          throw new Error(`${errorMessage(error)} The live document was reloaded from the working copy, so nothing changed; reopen a view of it before retrying.`);
        }
        if (snapshot && !mutated) runtime.store.deleteSnapshot(docId, snapshot.id);
        throw error;
      }
      return framePayload(docId, animationOp, data, { ...(snapshot ? { snapshotId: snapshot.id, snapshot: describeSnapshot(snapshot) } : {}), workingPath: updated.workingPath, snapshotCount: updated.snapshotCount });
    } };

  return [animationOps];
}
