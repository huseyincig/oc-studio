#!/usr/bin/env node
/**
 * Reports role prompt, oc_delegate schema and bundled skill sizes.
 * Sizes above the reference baselines only warn; they flag growth worth a look and are not caps.
 * Exit codes: 0 structure intact, 1 structural error (missing, empty or unreadable input).
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PROMPTS_DIR = "packages/oc-studio/prompts";
const SKILLS_DIR = "packages/oc-studio/skills";
const SCHEMA_FILE = "packages/oc-studio/src/delegation.ts";
const SCHEMA = /OC_DELEGATE_INPUT_SCHEMA\s*=\s*(\{[\s\S]*?\})\s*as const/;

/** Token baselines per prompt and in total; `schema` is in characters. */
export const REFERENCE_BASELINES = {
  prompts: {
    "creative-director.md": 5600,
    "motion-designer.md": 3700,
    "brand-guardian.md": 2700,
    "art-director.md": 2100,
    "brand-strategist.md": 1850,
    "copywriter.md": 1450,
    "creative-lab-seat.md": 450,
  },
  total: 17750,
  schema: 1150,
};

const REQUIRED_PROMPTS = Object.keys(REFERENCE_BASELINES.prompts);

const estimateTokens = (text) => Math.ceil(text.length / 4);
const countLines = (text) => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

function attempt(read) {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function summarizeSkills(dir) {
  const texts = (attempt(() => readdirSync(dir)) ?? [])
    .map((name) => attempt(() => readFileSync(join(dir, name, "SKILL.md"), "utf8")))
    .filter((text) => text !== undefined);
  const sum = (measure) => texts.reduce((total, text) => total + measure(text), 0);
  return { count: texts.length, lines: sum(countLines), tokens: sum(estimateTokens) };
}

export function checkPromptBudgets({ root = ROOT, budgets = REFERENCE_BASELINES, requiredPrompts = REQUIRED_PROMPTS } = {}) {
  const errors = [];
  const warnings = [];
  const rows = [];

  const dir = join(root, PROMPTS_DIR);
  const entries = attempt(() => readdirSync(dir));
  const present = (entries ?? []).filter((name) => name.endsWith(".md")).sort();
  if (!entries) errors.push(`missing prompts directory: ${PROMPTS_DIR}`);
  else if (present.length === 0) errors.push(`no prompt files in ${PROMPTS_DIR}`);
  for (const file of requiredPrompts) {
    if (!present.includes(file)) errors.push(`missing required prompt: ${file}`);
  }

  for (const file of present) {
    const text = attempt(() => readFileSync(join(dir, file), "utf8"));
    if (text === undefined) {
      errors.push(`unreadable prompt: ${file}`);
      continue;
    }
    if (!text.trim()) errors.push(`empty prompt: ${file}`);
    const tokens = estimateTokens(text);
    const baseline = budgets.prompts[file];
    rows.push({ file, chars: text.length, lines: countLines(text), tokens, baseline });
    if (baseline === undefined) warnings.push(`no reference baseline for prompt: ${file}`);
    else if (tokens > baseline) warnings.push(`${file} is above its baseline: ${tokens} > ${baseline} tokens`);
  }
  const totalTokens = rows.reduce((sum, row) => sum + row.tokens, 0);
  if (totalTokens > budgets.total) {
    warnings.push(`total prompt size is above its baseline: ${totalTokens} > ${budgets.total} tokens`);
  }

  const source = attempt(() => readFileSync(join(root, SCHEMA_FILE), "utf8"));
  const schema = source === undefined ? undefined : SCHEMA.exec(source)?.[1];
  const schemaChars = schema?.length ?? 0;
  if (!schema) errors.push(`OC_DELEGATE_INPUT_SCHEMA not found in ${SCHEMA_FILE}`);
  else if (schemaChars > budgets.schema) {
    warnings.push(`delegate schema is above its baseline: ${schemaChars} > ${budgets.schema} chars`);
  }

  return {
    ok: errors.length === 0,
    rows,
    totalTokens,
    totalBaseline: budgets.total,
    schemaChars,
    skills: summarizeSkills(join(root, SKILLS_DIR)),
    warnings,
    errors,
  };
}

export function main(argv = process.argv.slice(2), { root, write = (text) => process.stdout.write(text) } = {}) {
  const result = checkPromptBudgets({ root });
  if (argv.includes("--json")) write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    for (const row of result.rows) {
      write(`${row.file}: ${row.tokens} tokens, ${row.lines} lines (baseline ${row.baseline ?? "none"})\n`);
    }
    write(`total: ${result.totalTokens} tokens (baseline ${result.totalBaseline}); delegate schema: ${result.schemaChars} chars\n`);
    const { count, lines, tokens } = result.skills;
    write(`skills: ${count} SKILL.md files, ${lines} lines, ${tokens} tokens\n`);
    for (const warning of result.warnings) write(`warning: ${warning}\n`);
    for (const error of result.errors) write(`error: ${error}\n`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  process.exitCode = main();
}
