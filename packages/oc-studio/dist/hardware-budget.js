import { probeHardwareFacts } from "./doctor/doctor-hardware.js";
import { buildHardwareReport } from "./doctor/hardware-profile.js";
// A missing FFmpeg item skips the test encodes, which limits do not depend on.
const NO_FFMPEG = { id: "ffmpeg", title: "FFmpeg", status: "missing", summary: "", fixable: false };
const HINT_PREFIX = "[Hardware budget]";
function limitsFrom(report) {
    const { maxHeavyConcurrentJobs, hyperframesConcurrency, maxParallelStaticJobs } = report.recommendations;
    return { tier: report.tier, maxHeavyConcurrentJobs, hyperframesConcurrency, maxParallelStaticJobs };
}
export function createHardwareBudget(options) {
    const { getConfig, signal } = options;
    const deps = signal ? { ...options.deps, signal } : options.deps;
    let probe;
    let facts;
    const derive = (from) => limitsFrom(buildHardwareReport(from, getConfig().global.hardware));
    const limits = async () => {
        // The first completed probe stays pinned until plugin reload, GPU warnings included, to keep the prompt-cache prefix stable.
        probe ??= probeHardwareFacts(deps, NO_FFMPEG);
        const current = probe;
        try {
            const probed = await current;
            if (deps.signal?.aborted) {
                if (probe === current)
                    probe = undefined;
            }
            else
                facts = probed;
            return derive(probed);
        }
        catch (error) {
            if (probe === current)
                probe = undefined;
            throw error;
        }
    };
    const workerLine = (role, activeHeavyCount) => {
        if (!facts || (role !== "motion-designer" && role !== "art-director"))
            return undefined;
        const current = derive(facts);
        if (role === "art-director") {
            return `[Hardware] Run at most ${current.maxParallelStaticJobs} independent static jobs in parallel, machine-wide.`;
        }
        const { maxHeavyConcurrentJobs: maxHeavy, hyperframesConcurrency: total } = current;
        if (activeHeavyCount > maxHeavy) {
            return `[Hardware] Use 1 HyperFrames worker; ${activeHeavyCount} motion jobs exceed the advised ${maxHeavy}, so prefer queuing heavy renders.`;
        }
        // Shared by the advised job count, not the live one, so launch order cannot oversubscribe the total.
        const perJob = Math.max(1, Math.floor(total / Math.max(1, maxHeavy)));
        return `[Hardware] Use at most ${perJob} HyperFrames worker${perJob === 1 ? "" : "s"} for this job (${activeHeavyCount} motion job${activeHeavyCount === 1 ? "" : "s"} active).`;
    };
    const withDirectorHint = (baseHook) => (event) => {
        // Tool hiding must happen synchronously, before anything is awaited.
        const base = baseHook(event);
        if (event.agent !== getConfig().global.directorId)
            return base;
        return (async () => {
            await base;
            try {
                const current = await limits();
                const system = event.system;
                if (!system || system.some((part) => part.text.startsWith(HINT_PREFIX)))
                    return;
                system.push({
                    type: "text",
                    text: `${HINT_PREFIX} tier=${current.tier}; machine-wide limits: ${current.maxHeavyConcurrentJobs} heavy jobs, ${current.hyperframesConcurrency} HyperFrames workers total, ${current.maxParallelStaticJobs} static jobs.`,
                });
            }
            catch {
                // Advice only: a failed probe must never fail the model request.
            }
        })();
    };
    return { limits, workerLine, withDirectorHint };
}
//# sourceMappingURL=hardware-budget.js.map