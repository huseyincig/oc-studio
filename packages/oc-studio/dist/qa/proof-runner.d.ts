import type { QaRunnerDeps } from "./qa-runner.js";
import type { ProofRequest, ProofResult } from "./proof-types.js";
export type ProofDeps = Pick<QaRunnerDeps, "workspaceRoot" | "signal" | "exec" | "find" | "host">;
export declare function runQaProof(request: ProofRequest, deps: ProofDeps): Promise<ProofResult>;
//# sourceMappingURL=proof-runner.d.ts.map