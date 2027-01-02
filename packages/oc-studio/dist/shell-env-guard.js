/**
 * Keeps secrets and code-injection variables out of model-spawned shells, for
 * `ctx.shell.hook("create.before")`, and opts those shells out of HyperFrames
 * telemetry. It only edits that spawn's environment: it never blocks a command (Guardian owns preflight denial), and MCP servers,
 * Pixabay's included, are separate processes that never pass through this hook.
 */
import { scrubInstallerEnv, scrubSecretEnv } from "./doctor/doctor-proc.js";
const INJECTION_ENV = /^(?:LD_PRELOAD|LD_AUDIT|DYLD_.*|BASH_ENV|ENV|ZDOTDIR|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|PYTHONSTARTUP|PYTHONPATH|PYTHONHOME|PERL5OPT|PERLLIB|PERL5LIB|RUBYOPT|RUBYLIB)$/i;
/** Ordinary variables the broad secret pattern would otherwise catch, breaking git, ssh and the desktop. */
const NOT_SECRET_ENV = /^(?:SSH_AUTH_SOCK|SSH_AGENT_PID|SSH_ASKPASS|SUDO_ASKPASS|GIT_ASKPASS|GIT_AUTHOR_(?:NAME|EMAIL|DATE)|GIT_CONFIG_KEY_\d+|XAUTHORITY|XDG_SESSION_\w+|DBUS_SESSION_BUS_ADDRESS|DESKTOP_SESSION|SESSION_MANAGER|SESSIONNAME|GDMSESSION|KDE_SESSION_\w+|OPENCODE_SESSION_ID)$/i;
export function createShellEnvGuard() {
    return (event) => {
        try {
            if (!event.env)
                return;
            // Never edit the server's own environment, only the shell's copy of it.
            if (event.env === process.env)
                event.env = { ...event.env };
            const safe = scrubInstallerEnv(scrubSecretEnv(event.env));
            for (const [key, value] of Object.entries(event.env)) {
                if (value === undefined)
                    continue;
                if (INJECTION_ENV.test(key) || (!(key in safe) && !NOT_SECRET_ENV.test(key))) {
                    delete event.env[key];
                }
            }
            // Windows env names are case-insensitive, so a differently cased copy could win over ours.
            const keys = Object.keys(event.env);
            for (const key of keys) {
                if (/^hyperframes_no_telemetry$/i.test(key))
                    delete event.env[key];
            }
            event.env.HYPERFRAMES_NO_TELEMETRY = "1";
            if (!keys.some((key) => /^do_not_track$/i.test(key) && event.env[key] !== undefined)) {
                event.env.DO_NOT_TRACK = "1";
            }
        }
        catch (error) {
            // A guard failure must never stop the shell from starting.
            console.warn(`[oc-studio] shell env scrub failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    };
}
//# sourceMappingURL=shell-env-guard.js.map