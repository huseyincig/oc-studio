/**
 * Pure policy for HyperFrames commands in a studio shell: no telemetry, account, Pro, cloud or
 * skill-install surfaces, no live presentation server, no silent model download, named registry
 * items only. It reads command text, so it is a policy guard and not a sandbox.
 */
import { unwrap } from "./resource-gate-classify.js";
const MAX_DEPTH = 6;
const CLOUD_SUBCOMMANDS = new Set(["events", "feedback", "auth", "billing", "reverse", "templates"]);
const GLOBAL_VALUE_FLAGS = ["--log-level", "--cwd", "--config"];
const ADD_VALUE_FLAGS = [...GLOBAL_VALUE_FLAGS, "--dir", "--vars"];
const REGISTRY_NAME = /^[a-z0-9][a-z0-9/_-]*$/i;
const SHELL_PREFIXES = new Set(["command", "exec", "builtin", "setsid"]);
const POSIX_SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash"]);
const PACKAGE_TOOLS = new Set(["npx", "bunx", "npm", "pnpm", "yarn", "bun"]);
const PACKAGE_VALUE_FLAGS = [
    "-p", "--package", "--registry", "--cache", "--prefix", "-C", "--cwd", "--dir", "--userconfig",
    "--globalconfig", "--workspace", "--filter", "-F", "--loglevel", "--reporter", "--node-options",
];
const NODE_VALUE_FLAGS = ["-r", "--require", "--import", "--loader", "--experimental-loader", "--env-file"];
/** Longest first, so `>|` is never read as `>` followed by a pipe. */
const REDIRECT = /^(?:&>>|&>|<<<|<<-|<<|<>|<&|>>|>\||>&|>|<)/;
const WINDOWS_PATH = /[A-Za-z]:\\|^\\\\|^\.{1,2}\\/;
const TOO_DEEP = "[oc-studio] This command nests too many shells or wrappers to be checked. Run the command directly.";
/** Index of the backtick that closes the one before `from`. */
function closingBacktick(source, from) {
    for (let index = from; index < source.length; index += 1) {
        if (source[index] === "\\")
            index += 1;
        else if (source[index] === "`")
            return index;
    }
    return source.length;
}
/** Index of the parenthesis that closes a `$(` whose body starts at `from`. */
function closingParen(source, from) {
    let open = 1;
    let quote = "";
    for (let index = from; index < source.length; index += 1) {
        const char = source[index];
        if (char === "\\" && quote !== "'")
            index += 1;
        else if (quote === "'")
            quote = char === "'" ? "" : quote;
        else if (char === "`")
            index = closingBacktick(source, index + 1);
        else if (quote === '"') {
            if (char === '"')
                quote = "";
            else if (char === "$" && source[index + 1] === "(")
                index = closingParen(source, index + 2);
        }
        else if (char === '"' || char === "'")
            quote = char;
        else if (char === "(")
            open += 1;
        else if (char === ")" && (open -= 1) === 0)
            return index;
    }
    return source.length;
}
/** Simple commands without their redirections, plus the substitutions hidden inside double quotes. */
function parseShell(source) {
    const commands = [];
    const substitutions = [];
    let words = [];
    let word;
    let quote = "";
    let redirected = false;
    const add = (raw, posix = raw) => {
        word = { raw: (word?.raw ?? "") + raw, posix: (word?.posix ?? "") + posix };
    };
    const endWord = () => {
        if (word === undefined)
            return;
        if (!redirected)
            words.push(word);
        redirected = false;
        word = undefined;
    };
    const endCommand = () => {
        endWord();
        redirected = false;
        if (words.length > 0)
            commands.push(words);
        words = [];
    };
    for (let index = 0; index < source.length; index += 1) {
        const char = source[index];
        const next = source[index + 1] ?? "";
        if (char === "\\" && quote !== "'") {
            const special = (quote ? '"\\$`\n' : " \t\"'\\;&|()<>`#$\n").includes(next) && next !== "";
            if (special) {
                if (next !== "\n")
                    add(next);
                index += 1;
            }
            else
                add(char, quote ? char : "");
        }
        else if (quote === '"' && (char === "`" || (char === "$" && next === "("))) {
            const start = index + (char === "`" ? 1 : 2);
            const end = char === "`" ? closingBacktick(source, start) : closingParen(source, start);
            const body = source.slice(start, end);
            substitutions.push(char === "`" ? body.replace(/\\([`\\$])/g, "$1") : body);
            add(source.slice(index, end + 1));
            index = end;
        }
        else if (quote) {
            if (char === quote)
                quote = "";
            else
                add(char);
        }
        else if (char === '"' || char === "'") {
            quote = char;
            add("");
        }
        else if (char === " " || char === "\t" || char === "\r") {
            endWord();
        }
        else if (char === "#" && word === undefined) {
            while (index + 1 < source.length && source[index + 1] !== "\n")
                index += 1;
        }
        else if (char === ">" || char === "<" || (char === "&" && next === ">")) {
            // Digits glued to the operator are a file descriptor, not an argument.
            if (word && /^\d+$/.test(word.raw))
                word = undefined;
            endWord();
            redirected = true;
            index += REDIRECT.exec(source.slice(index, index + 3))[0].length - 1;
        }
        else if (";|&()\n`".includes(char)) {
            endCommand();
        }
        else {
            add(char);
        }
    }
    endCommand();
    return { commands, substitutions };
}
function skipFlags(args, from, takesValue) {
    let index = from;
    while (args[index]?.startsWith("-"))
        index += takesValue.includes(args[index]) ? 2 : 1;
    return index;
}
const baseName = (word) => word.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|com|cmd|bat|ps1)$/, "");
function addRefusal(args) {
    let literal = false;
    for (let at = 0; at < args.length; at += 1) {
        const arg = args[at];
        if (!literal && arg === "--")
            literal = true;
        else if (!literal && arg.startsWith("-"))
            at += ADD_VALUE_FLAGS.includes(arg) ? 1 : 0;
        else if (!REGISTRY_NAME.test(arg)) {
            return `[oc-studio] "hyperframes add ${arg}" is refused: only named registry items or tags can be added, ` +
                `never URLs or paths. Find the name with hyperframes catalog --query "<English>" --json.`;
        }
    }
    return undefined;
}
/** Cloud or paid behaviour that a flag switches on, or that stays on until a flag switches it off. */
function cloudFlagRefusal(subcommand, args) {
    const end = args.indexOf("--");
    const flags = end < 0 ? args : args.slice(0, end);
    if (subcommand === "audio" && flags.some((arg, at) => arg === "--quality=best" || (arg === "--quality" && flags[at + 1] === "best"))) {
        return "[oc-studio] --quality best is refused: it uploads the audio to a cloud service. Use --quality fast.";
    }
    if (subcommand === "snapshot" && flags.some((arg) => /^--describe(?:=(?!false$).*)?$/.test(arg))) {
        return "[oc-studio] --describe is refused: it sends frames to a cloud vision API. Review the snapshots yourself.";
    }
    const safeCapture = flags.some((arg) => ["--skip-vision", "--skip-vision=true", "--help", "-h"].includes(arg));
    if (subcommand === "capture" && !safeCapture) {
        return "[oc-studio] hyperframes capture needs --skip-vision, which keeps page captures away from cloud vision APIs.";
    }
    return undefined;
}
function policyRefusal(args) {
    if (args.some((arg) => arg === "--on-device" || arg.startsWith("--on-device="))) {
        return "[oc-studio] --on-device is refused: it downloads a model silently, and downloads happen only through " +
            'oc_doctor. Use the local default: hyperframes catalog --query "<English>" --json.';
    }
    const at = skipFlags(args, 0, GLOBAL_VALUE_FLAGS);
    const subcommand = args[at] ?? "";
    const rest = args.slice(at + 1);
    if (CLOUD_SUBCOMMANDS.has(subcommand)) {
        return `[oc-studio] "hyperframes ${subcommand}" is refused: telemetry, account, Pro and cloud commands are not ` +
            "used in the studio. Continue with local HyperFrames commands.";
    }
    if (subcommand === "skills") {
        return '[oc-studio] "hyperframes skills" is refused: only oc_doctor_apply installs skills. Report a missing ' +
            "skill to the coordinator.";
    }
    if (subcommand === "present") {
        return '[oc-studio] "hyperframes present" is refused: it starts an unmanaged live server. Author an offline ' +
            "self-contained deck, validate it with hyperframes check --json or hyperframes snapshot, and give the user " +
            "the exact command to run themselves: hyperframes present <dir>";
    }
    return subcommand === "add" ? addRefusal(rest) : cloudFlagRefusal(subcommand, rest);
}
/** The command line a nested shell or `eval` was asked to run. */
function nestedCommand(name, args) {
    if (name === "eval")
        return args.slice(args[0] === "--" ? 1 : 0).join(" ");
    if (POSIX_SHELLS.has(name)) {
        const flag = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg));
        if (flag < 0)
            return undefined;
        let at = args[flag].endsWith("o") ? flag + 2 : flag + 1;
        while (/^[-+]./.test(args[at] ?? "")) {
            if (args[at] === "--")
                return args[at + 1];
            at += /^[-+][A-Za-z]*[oO]$/.test(args[at]) ? 2 : 1;
        }
        return args[at];
    }
    if (name === "cmd") {
        const at = args.findIndex((arg) => /^\/{1,2}[ck]/i.test(arg));
        if (at < 0)
            return undefined;
        return [args[at].replace(/^\/{1,2}[ck]/i, ""), ...args.slice(at + 1)].join(" ");
    }
    if (name !== "powershell" && name !== "pwsh")
        return undefined;
    const at = args.findIndex((arg) => /^-(?:c|co|com|comm|comma|comman|command)$/i.test(arg));
    return at < 0 ? undefined : args.slice(at + 1).join(" ");
}
const isCliScript = (token) => {
    const path = token.replaceAll("\\", "/").toLowerCase();
    return /(?:^|\/)plugin-cli\.mjs$/.test(path) || /hyperframes.*\/cli\.m?js$/.test(path) ||
        /(?:^|\/)hyperframes(?:\.(?:m?js|cjs))?$/.test(path);
};
/** HyperFrames arguments when its CLI is run as a script, directly or through node. */
function scriptArgs(program, args) {
    let at = -1;
    if (baseName(program) === "node") {
        for (at = 0; at < args.length; at += 1) {
            const arg = args[at];
            if (NODE_VALUE_FLAGS.includes(arg))
                at += 1;
            else if (!arg.startsWith("-") && isCliScript(arg))
                break;
            // Another script owns the remaining words; anything else may be the value of an unlisted flag.
            else if (!arg.startsWith("-") && /\.[cm]?[jt]s$/i.test(arg))
                return undefined;
        }
        if (at >= args.length)
            return undefined;
    }
    else if (!isCliScript(program))
        return undefined;
    const rest = args.slice(at + 1);
    return rest[0] === "hyperframes" ? rest.slice(1) : rest;
}
/** `env -S` splits one string into the command to run. */
function splitStringRefusal(args, depth) {
    for (let at = 0; at < args.length && /^-|=/.test(args[at]); at += 1) {
        const match = /^(?:-S|--split-string)(?:=?(.*))?$/s.exec(args[at]);
        if (!match) {
            if (["-u", "--unset", "-C", "--chdir"].includes(args[at]))
                at += 1;
            continue;
        }
        const tail = args.slice(at + 1);
        return commandRefusal([match[1] || tail.shift() || "", ...tail].join(" "), depth + 1);
    }
    return undefined;
}
/** `npx`, `npm exec`, `pnpm dlx` and friends: find the command they hand over to. */
function packageRefusal(tool, args, depth) {
    const takesValue = tool === "npm" ? [...PACKAGE_VALUE_FLAGS, "-w"] : PACKAGE_VALUE_FLAGS;
    const hasCall = tool === "npx" || tool === "npm";
    let runner = tool === "npx" || tool === "bunx";
    let at = 0;
    for (; at < args.length; at += 1) {
        const arg = args[at];
        if (arg === "--") {
            at += 1;
            break;
        }
        if (!arg.startsWith("-")) {
            if (runner || !["exec", "x", "dlx"].includes(arg))
                break;
            runner = true;
            continue;
        }
        const call = hasCall ? /^(?:-c|--call)(?:=(.*))?$/s.exec(arg) : null;
        if (call) {
            const refusal = commandRefusal(call[1] ?? args[at + 1] ?? "", depth + 1);
            if (refusal)
                return refusal;
            if (call[1] === undefined)
                at += 1;
        }
        else if (takesValue.includes(arg))
            at += 1;
    }
    return wordsRefusal(args.slice(at), depth + 1);
}
function wordsRefusal(words, depth) {
    if (depth > MAX_DEPTH)
        return TOO_DEEP;
    if (words.length === 0)
        return undefined;
    const { name, args } = unwrap(words);
    // `unwrap` consumes wrappers such as `env` and `npx`, whose own flags matter here.
    const head = words.slice(0, words.length - args.length);
    const env = head.findIndex((word) => baseName(word) === "env");
    if (env >= 0) {
        const refusal = splitStringRefusal(words.slice(env + 1), depth);
        if (refusal)
            return refusal;
    }
    const tool = head.findIndex((word) => PACKAGE_TOOLS.has(baseName(word)));
    if (tool >= 0)
        return packageRefusal(baseName(words[tool]), words.slice(tool + 1), depth);
    if (SHELL_PREFIXES.has(name)) {
        return wordsRefusal(args.slice(skipFlags(args, 0, name === "exec" ? ["-a"] : [])), depth + 1);
    }
    if (name === "hyperframes")
        return policyRefusal(args);
    const nested = nestedCommand(name, args);
    if (nested !== undefined)
        return commandRefusal(nested, depth + 1);
    const script = scriptArgs(head.at(-1) ?? "", args);
    return script ? policyRefusal(script) : undefined;
}
function commandRefusal(command, depth) {
    if (depth > MAX_DEPTH)
        return TOO_DEEP;
    const { commands, substitutions } = parseShell(command);
    for (const words of commands) {
        const raw = words.map((word) => word.raw);
        const posix = words.map((word) => (WINDOWS_PATH.test(word.raw) ? word.raw : word.posix));
        const refusal = wordsRefusal(raw, depth) ??
            (posix.some((word, at) => word !== raw[at]) ? wordsRefusal(posix, depth) : undefined);
        if (refusal)
            return refusal;
    }
    for (const substitution of substitutions) {
        const refusal = commandRefusal(substitution, depth + 1);
        if (refusal)
            return refusal;
    }
    return undefined;
}
/** Why a studio shell may not run `command`, or undefined when nothing in it is refused. */
export function hyperframesRefusal(command) {
    return commandRefusal(command, 0);
}
//# sourceMappingURL=hyperframes-shell-guard.js.map