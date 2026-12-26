import { describe, expect, it, vi } from "vitest";
import { createShellEnvGuard } from "../src/shell-env-guard.js";

const spawn = (env: Record<string, string | undefined>) => ({
  command: "rm -rf /tmp/x",
  cwd: "/work",
  timeout: 1_000,
  shell: "bash",
  env,
});

const stripped = [
  "GITHUB_TOKEN",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENCODE_ZEN_KEY",
  "PIXABAY_API_KEY",
  "AWS_SECRET_ACCESS_KEY",
  "NODE_OPTIONS",
  "node_options",
  "LD_PRELOAD",
  "LD_AUDIT",
  "DYLD_INSERT_LIBRARIES",
  "PYTHONSTARTUP",
  "BASH_ENV",
  "PIP_CONFIG_FILE",
  "UV_CONFIG_FILE",
  "ENV",
  "ZDOTDIR",
  "JAVA_TOOL_OPTIONS",
  "_JAVA_OPTIONS",
  "JDK_JAVA_OPTIONS",
  "PYTHONPATH",
  "PYTHONHOME",
  "PERLLIB",
  "PERL5LIB",
  "RUBYLIB",
];

const kept = [
  "PATH",
  "Path",
  "HOME",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "FFMPEG",
  "FFMPEG_PATH",
  "LD_LIBRARY_PATH",
  "PWD",
  "SSH_AUTH_SOCK",
  "XAUTHORITY",
  "XDG_SESSION_TYPE",
  "DBUS_SESSION_BUS_ADDRESS",
  "OPENCODE_SESSION_ID",
  "GIT_AUTHOR_NAME",
  "GIT_ASKPASS",
  "GIT_CONFIG_KEY_0",
];

describe("shell env guard", () => {
  it("strips secrets and code-injection variables only", () => {
    const event = spawn(Object.fromEntries([...stripped, ...kept].map((key) => [key, `value-of-${key}`])));
    createShellEnvGuard()(event);
    for (const key of stripped) expect(event.env[key], key).toBeUndefined();
    for (const key of kept) expect(event.env[key], key).toBe(`value-of-${key}`);
  });

  it("removes the key and reports a scrub that fails", () => {
    const event = spawn({ GITHUB_TOKEN: "t" });
    createShellEnvGuard()(event);
    expect("GITHUB_TOKEN" in event.env).toBe(false);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    createShellEnvGuard()(spawn(Object.freeze({ GITHUB_TOKEN: "t" })));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("shell env scrub failed"));
    warn.mockRestore();
  });

  it("leaves the command and spawn settings alone and never throws", () => {
    const event = spawn({ GITHUB_TOKEN: "t" });
    createShellEnvGuard()(event);
    expect(event).toMatchObject({ command: "rm -rf /tmp/x", cwd: "/work", timeout: 1_000, shell: "bash" });
    expect(() => createShellEnvGuard()({ ...event, env: undefined as never })).not.toThrow();
    expect(() => createShellEnvGuard()(spawn(Object.freeze({ GITHUB_TOKEN: "t" })))).not.toThrow();
  });

  it("does not touch the process env or an MCP server config", () => {
    // The boundary: only the env of a model-spawned shell changes. MCP servers
    // are separate processes with their own config and never pass through here.
    const mcp = { environment: { PIXABAY_API_KEY: "mcp-key" } };
    const event = spawn({ ...mcp.environment });
    createShellEnvGuard()(event);
    expect(event.env.PIXABAY_API_KEY).toBeUndefined();
    expect(mcp.environment.PIXABAY_API_KEY).toBe("mcp-key");

    process.env.OC_GUARD_TEST_TOKEN = "parent";
    try {
      const inherited = spawn(process.env);
      createShellEnvGuard()(inherited);
      expect(inherited.env.OC_GUARD_TEST_TOKEN).toBeUndefined();
      expect(process.env.OC_GUARD_TEST_TOKEN).toBe("parent");
    } finally {
      delete process.env.OC_GUARD_TEST_TOKEN;
    }
  });
});
