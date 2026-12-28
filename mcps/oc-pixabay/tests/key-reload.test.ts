import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_API_KEY, createPixabayServer, maskedKey, type FetchLike } from "../src/index";
import { cleanupTempDirs, jsonResponse, tempDir, toolJson } from "./test-helpers";

afterEach(cleanupTempDirs);

const FIRST_KEY = "first-key-11111111";
const SECOND_KEY = "second-key-2222222222";

const emptyPage = (): Response => jsonResponse({ total: 0, totalHits: 0, hits: [] });

function setup(env: NodeJS.ProcessEnv = {}, respond: (key: string) => Response | Promise<Response> = emptyPage) {
  const home = tempDir("oc-pixabay-reload-home-");
  const configPath = path.join(home, ".config", "opencode", "oc-pixabay.json");
  mkdirSync(path.dirname(configPath), { recursive: true });
  const sentKeys: string[] = [];
  const fetchImpl: FetchLike = async (input) => {
    const key = new URL(String(input)).searchParams.get("key") ?? "";
    sentKeys.push(key);
    return respond(key);
  };
  const server = createPixabayServer({
    env: { PIXABAY_DATA_DIR: tempDir("oc-pixabay-reload-data-"), ...env },
    homeDir: home,
    fetchImpl,
    sleepImpl: async () => {},
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const tool = server.tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`Missing tool: ${name}`);
    return await tool.handler(args, { requestId: 1 });
  };
  const status = async () => toolJson(await call("pixabay_status"));
  const search = (query: string) => call("pixabay_search_images", { query });
  const writeKey = (apiKey: string) => writeFileSync(configPath, JSON.stringify({ apiKey }));
  return { server, configPath, sentKeys, status, search, writeKey };
}

const demoStatus = { api_key: maskedKey(DEMO_API_KEY), using_demo_key: true };
const keyStatus = (key: string) => ({ api_key: maskedKey(key), using_demo_key: false });

describe("oc-pixabay.json hot reload", () => {
  it("picks up a config file created mid-session and scrubs the new key from errors", async () => {
    const ctx = setup({}, (key) =>
      key === DEMO_API_KEY ? emptyPage() : new Response(`Invalid API key ${key}`, { status: 400 }),
    );
    expect(await ctx.status()).toMatchObject(demoStatus);
    await ctx.search("before");

    ctx.writeKey(FIRST_KEY);
    expect(await ctx.status()).toMatchObject(keyStatus(FIRST_KEY));
    expect(ctx.server.runtime.config).toMatchObject({ apiKey: FIRST_KEY, usingDemoKey: false });
    const error = await ctx.search("after").catch((reason: unknown) => reason);
    expect(ctx.sentKeys).toEqual([DEMO_API_KEY, FIRST_KEY]);
    expect((error as Error).message).toContain(maskedKey(FIRST_KEY));
    expect((error as Error).message).not.toContain(FIRST_KEY);
  });

  it("uses a new key for API requests without a preceding status call", async () => {
    const ctx = setup();
    ctx.writeKey(FIRST_KEY);
    await ctx.search("direct");
    expect(ctx.sentKeys).toEqual([FIRST_KEY]);
    expect(ctx.server.runtime.config).toMatchObject({ apiKey: FIRST_KEY, usingDemoKey: false });
  });

  it("switches to a rotated key immediately", async () => {
    const ctx = setup();
    ctx.writeKey(FIRST_KEY);
    await ctx.search("one");
    ctx.writeKey(SECOND_KEY);
    expect(await ctx.status()).toMatchObject(keyStatus(SECOND_KEY));
    await ctx.search("two");
    expect(ctx.sentKeys).toEqual([FIRST_KEY, SECOND_KEY]);
  });

  it("falls back to the demo key when the file is removed, corrupted or empty", async () => {
    const ctx = setup();
    const breakers = [
      () => rmSync(ctx.configPath),
      () => writeFileSync(ctx.configPath, "{broken"),
      () => writeFileSync(ctx.configPath, ""),
    ];
    for (const [index, breakConfig] of breakers.entries()) {
      ctx.writeKey(FIRST_KEY);
      expect(await ctx.status()).toMatchObject(keyStatus(FIRST_KEY));
      breakConfig();
      expect(await ctx.status()).toMatchObject(demoStatus);
      await ctx.search(`broken-${index}`);
      expect(ctx.sentKeys.at(-1)).toBe(DEMO_API_KEY);
    }
  });

  it("does not re-read a file whose mtime, size and inode are unchanged", async () => {
    const ctx = setup();
    const stamp = new Date("2026-01-01T00:00:00Z");
    ctx.writeKey(FIRST_KEY);
    utimesSync(ctx.configPath, stamp, stamp);
    expect(await ctx.status()).toMatchObject(keyStatus(FIRST_KEY));

    ctx.writeKey("other-key-33333333");
    utimesSync(ctx.configPath, stamp, stamp);
    expect(await ctx.status()).toMatchObject(keyStatus(FIRST_KEY));
  });

  it("keeps PIXABAY_API_KEY ahead of a file created or modified mid-session", async () => {
    const envKey = "env-key-44444444";
    const ctx = setup({ PIXABAY_API_KEY: envKey });
    for (const [index, key] of [FIRST_KEY, SECOND_KEY].entries()) {
      ctx.writeKey(key);
      expect(await ctx.status()).toMatchObject(keyStatus(envKey));
      await ctx.search(`env-${index}`);
    }
    expect(ctx.sentKeys).toEqual([envKey, envKey]);
  });

  it("scrubs the old key from a request still in flight during rotation", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ctx = setup({}, async (key) => {
      if (key !== FIRST_KEY) return emptyPage();
      await gate;
      return new Response(`Invalid API key ${key}`, { status: 400 });
    });
    ctx.writeKey(FIRST_KEY);
    const pending = ctx.search("slow").catch((reason: unknown) => reason);
    ctx.writeKey(SECOND_KEY);
    await ctx.search("fast");
    release();
    const error = (await pending) as Error;
    expect(error.message).toContain(maskedKey(FIRST_KEY));
    expect(error.message).not.toContain(FIRST_KEY);
  });

  it("loads a UTF-8 BOM-prefixed oc-pixabay.json key file without falling back to demo", async () => {
    const ctx = setup();
    writeFileSync(ctx.configPath, `\uFEFF${JSON.stringify({ apiKey: FIRST_KEY })}`, "utf8");
    expect(await ctx.status()).toMatchObject(keyStatus(FIRST_KEY));
    expect(ctx.server.runtime.config).toMatchObject({ apiKey: FIRST_KEY, usingDemoKey: false });
  });
});
