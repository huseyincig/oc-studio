# OC-Studio — Role and Model Profiles

**Final revision: 2026-12-30.** OpenCode V2: 2.7.0 (December 29). This revision keeps the 15 subscription profiles and application logic of the previous report, and re-evaluates the assignments against current independent benchmarks, the models.dev provider files read directly, the official Go quota table, and the actual OC-Studio role definitions. MiMo is **excluded**. There is no new runtime, proxy, paid API, external auth plugin, or repository change.

## Decision Summary

Instead of giving every role the strongest possible model, weigh task success, creative quality, vision input, tool use, duration, and shared subscription quota together. **Balanced recommendation with all four subscriptions:** Sonnet 5.6 for direction and copy; Helium for strategy; Neon for art direction; DeepSeek 1214 for technical motion; Astra for independent final QA. Ember is the low-cost alternative and Lab perspective; Sol the strong technical fallback; Opus the independent high-level review fallback. This is not a general intelligence ranking but a starting configuration suited to the workload. It can be changed based on production volume and evaluation of real output.

Important changes:

- Terra is no longer the default copywriter or strategist. It is clearly behind Sol/Astra on the same general index and in creative measurement. Astra max leading in creative writing does **not** prove that medium/high achieve the same rank, so it is backed by Sonnet medium, and max is not applied to every Astra copy call.
- Hy4.1 Flash is listed as the new version in the official Go table, while the models.dev route file is still registered as `tencent/hy4-flash`. This is a real metadata difference. The Go alias is the same and is limited to two efforts. The old Hy4 Flash's AA score of 22 cannot be assigned to the new version.
- DeepSeek 1214 carries more direct independent evidence than Ember/Hy4.1 for Go's technical chain and multimodal tasks. Ember has better proxy measurements and lower duration as a writing/creative alternative.
- Opus 5.6 low = 59 AA points; Sonnet 5.6 max = 59. Opus is therefore very strong even at low effort; the same score does not mean the same creative quality.
- Gemini Carbon is strong in writing preferences, but a single short probe of the Google AI Ultra native route file took about 13 minutes. One measurement is not universal latency; it is a concrete risk signal against making it a default role at high volume. Helium is used instead of Hydrogen.
- Gemini profiles apply only if the Google pilot's terms of use and account eligibility hold; for commercial client work, choose a profile without Gemini until permission is confirmed.

## 1. Official Connections and Quotas

| Subscription | OpenCode native connection | Provider ID | Quota |
| --- | --- | --- | --- |
| OpenCode Go (10 USD/month) | `/connect` → OpenCode → sign in with your own account | `opencode-go` | Shared 5-hour, weekly, and monthly |
| Claude Pro (20 USD/month) | Claude Code → `claude auth login` → OpenCode `/connect` → Claude Agent | `claude-agent` | 5-hour and weekly, shared by Claude/Claude Code |
| ChatGPT Plus (20 USD/month) | `/connect` → OpenAI → Sign in with ChatGPT | `openai` | Plus 5-hour and weekly allowance; ChatGPT/Codex sharing depends on the plan in the rollout |
| Google AI Ultra | `/connect` → Google AI Ultra plan → Sign in with Google (AI Ultra) | `google-ai-plan` | Separate monthly allowance for third-party apps, shared across all Gemini models |

Prices are standard individual US reference prices (excluding taxes, regional differences, and discounts). For Ultra, use the actual subscription price on your account.

**After connecting, check the accessible models with `/models`.** All four connections are built-in OpenCode paths; do not install external auth plugins.

### Claude Agent

- The machine running the OpenCode server must have Claude Code 2.1.248 or newer installed and signed in with the subscription account. `claude` must be reachable on PATH.
- After `claude auth login`, select Claude Agent in OpenCode. Use the subscription sign-in; do not select an Anthropic API key or paid cloud credentials.
- The native `claude-agent/sonnet`, `claude-agent/opus`, and `claude-agent/haiku` are family aliases. In current Claude Code, Sonnet and Opus 5.6 are the default on most subscriptions; verify the actual version from the account's catalog.
- OpenCode agent prompts, AGENTS.md, skills, MCP, permissions, tools, compaction, and the subagent flow remain in use. Claude Code's own local skill/hook/config instructions are not carried into OC-Studio; the Claude Code system prompt and OpenCode agent instructions are used together. HTTP plugin hooks do not run on Claude calls. Observe the native Claude Agent restriction for remote workspaces.
- A second authorized Claude subscription can be signed in officially into a separate config directory: Linux/macOS `CLAUDE_CONFIG_DIR="$HOME/.claude-2" claude auth login`; PowerShell `$env:CLAUDE_CONFIG_DIR = "$HOME\.claude-2"; claude auth login`. OpenCode's `providers.claude-agent.settings.configDir` setting accepts an array of authorized directories (e.g. `["~/.claude", "~/.claude-2"]`). OpenCode manages native quota switching; do not write a new account-management plugin. Applying this file does not change the user's existing account settings.

### Google AI Ultra: important temporary status

- The official pilot started on 2026-12-09 and its announced last day is **2027-01-09**. It may be extended or become permanent, but that is not confirmed as of December 30. Check the current announcement afterwards; if the connection is gone, continue with the other subscriptions.
- Authorize OpenCode on the Google sign-in screen with an eligible personal Ultra account. No API key is needed; do not reuse Antigravity credentials through a third-party plugin.
- This monthly allowance is separate from the Antigravity, Gemini app, and AI Studio allowances; however, OpenCode and other participating tools use the same third-party pool. Do not assume a fixed request count. If the quota is exhausted, do not switch on your own to a paid API or Ultra API credits.
- **Neon** and **Helium** are preferred in the current pilot. Helium was released on December 18; per the OpenCode release notes, from 2.6.5 it is the default with high effort in Google plan sessions. Hydrogen and Carbon access were also announced at the start; do not turn Hydrogen into a separate routine model while Helium is available. Prefer Neon over using Carbon for continuous expensive thinking tasks; consider Carbon only if the user specifically chooses it and it is in the catalog.
- **Personal/commercial caveat:** the Google pilot is for personal use; Google points to the paid API path for work/commercial code. Under the free-service data terms, inputs, tool calls, and outputs may be used for model improvement and human review. Do not use Gemini profiles for commercial client work until the eligibility of work/commercial use is confirmed; do not send confidential client material to this connection. To work without a paid API, choose the equivalent profile without Gemini. Do not conflate this limit with other providers' data terms.

## 2. Profile Selection and Director Application

The 15 profiles below are all non-empty combinations of the four providers. `gemini` means Google AI Ultra, not the Google API key provider.

| Profile | Subscription combination | Monthly price reference |
| --- | --- | ---: |
| `go` | OpenCode Go | 10 USD |
| `claude` | Claude Pro | 20 USD |
| `openai` | ChatGPT Plus | 20 USD |
| `gemini` | Google AI Ultra | Ultra |
| `go-claude` | OpenCode Go + Claude Pro | 30 USD |
| `go-openai` | OpenCode Go + ChatGPT Plus | 30 USD |
| `go-gemini` | OpenCode Go + Google AI Ultra | 10 USD + Ultra |
| `claude-openai` | Claude Pro + ChatGPT Plus | 40 USD |
| `claude-gemini` | Claude Pro + Google AI Ultra | 20 USD + Ultra |
| `openai-gemini` | ChatGPT Plus + Google AI Ultra | 20 USD + Ultra |
| `go-claude-openai` | OpenCode Go + Claude Pro + ChatGPT Plus | 50 USD |
| `go-claude-gemini` | OpenCode Go + Claude Pro + Google AI Ultra | 30 USD + Ultra |
| `go-openai-gemini` | OpenCode Go + ChatGPT Plus + Google AI Ultra | 30 USD + Ultra |
| `claude-openai-gemini` | Claude Pro + ChatGPT Plus + Google AI Ultra | 40 USD + Ultra |
| `go-claude-openai-gemini` | OpenCode Go + Claude Pro + ChatGPT Plus + Google AI Ultra | 50 USD + Ultra |

Example user instructions: "Apply the Go + Claude + Gemini profile", "Use OpenAI only", "Apply the four-subscription hybrid profile".

### Director Application Instructions

```text
oc_doctor_apply({ confirm: true, targets: ["oc-studio-models"], modelProfile: "<id>", overwriteModels: true })
```

1. Apply only the profile the user explicitly selected; do not repeatedly load this reference during production. Verify the built-in connections and the live `/models` list. If a connection is missing, tell the user briefly; do not add paid keys, buy a new subscription, or change an installed connection without permission.
2. Model IDs use the native forms below. Check the actual model version behind Claude aliases, the current version behind Go aliases, and the accessible variants on every connection. Even if a model name matches, do not use the wrong credential or a paid route. Do not claim a model is usable without verifying its visibility on the user's account.
3. Through the existing OC-Studio configuration mechanism (the call above; `scope: "project"` if project scope is requested), update the `roles.<role>.model`, `fallback.model`, `defaultEffort`, `variantsByEffort`, `fallback.variantsByEffort`, `global.creativeLab.models`, and `variantsByModel` fields. Preserve global effort and user preferences. Leave no model from outside the profile; when a model changes, clear variant leftovers specific to the old model. Do not change role prompts, skills, MCP, QA, hardware, recovery, permissions, or other settings.
4. **One primary model and one fallback per role.** In hybrids, use a different subscription pool; aliases of the same provider are not a separate quota. In single-provider profiles, a fallback in the same subscription can help with a model error but is no solution once the quota is fully exhausted. If the target is missing, verify the fallback listed in the table. If that is missing too, do not break the working setting; offer the user a suitable accessible profile. Never switch on your own to a paid API, extra credits, a free contributor, or another provider.
5. Resolve adaptive effort separately for the primary model, fallback, and Lab. For tasks needing direct visual inspection, require real image input; for video/audio, verify that the native integration actually delivers them. If needed, use the existing scene/frame and transcript workflow. Do not present visual QA as passed without having seen an output.
6. Check the effective configuration and the director's session model. Do not interrupt active work with a profile change; apply it to the next job or at an existing safe change point. The Lab's dynamic seats and rounds do not change; not every model in the pool is called every round. Briefly summarize the profile, primary/fallback, Lab, and any missing access.

## 3. All 15 Profiles

### 3.1 `go`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `opencode-go/muse-ember-1.1` | `opencode-go/deepseek-v4.1-flash` |
| `brand-strategist` | `opencode-go/deepseek-v4.1-flash` | `opencode-go/muse-ember-1.1` |
| `copywriter` | `opencode-go/muse-ember-1.1` | `opencode-go/hy4-flash` |
| `art-director` | `opencode-go/deepseek-v4.1-flash` | `opencode-go/hy4-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `opencode-go/muse-ember-1.1` |
| `brand-guardian` | `opencode-go/muse-ember-1.1` | `opencode-go/deepseek-v4.1-flash` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `opencode-go/deepseek-v4.1-flash`, `opencode-go/hy4-flash`.

### 3.2 `claude`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `claude-agent/opus` |
| `brand-strategist` | `claude-agent/sonnet` | `claude-agent/opus` |
| `copywriter` | `claude-agent/sonnet` | `claude-agent/opus` |
| `art-director` | `claude-agent/sonnet` | `claude-agent/opus` |
| `motion-designer` | `claude-agent/sonnet` | `claude-agent/opus` |
| `brand-guardian` | `claude-agent/opus` | `claude-agent/sonnet` |

**Creative Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `claude-agent/haiku`.

### 3.3 `openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `openai/gpt-6.3-astra` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `openai/gpt-6.3-astra` |
| `copywriter` | `openai/gpt-6.3-astra` | `openai/gpt-6.2-sol` |
| `art-director` | `openai/gpt-6.3-astra` | `openai/gpt-6.2-sol` |
| `motion-designer` | `openai/gpt-6.2-sol` | `openai/gpt-6.3-astra` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `openai/gpt-6.2-sol` |

**Creative Lab:** `openai/gpt-6.3-astra`, `openai/gpt-6.2-sol`, `openai/gpt-6.1-terra`.

### 3.4 `gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `google-ai-plan/gemini-helium` | `google-ai-plan/gemini-4-neon` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `google-ai-plan/gemini-4-neon` |
| `copywriter` | `google-ai-plan/gemini-4-neon` | `google-ai-plan/gemini-helium` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `google-ai-plan/gemini-helium` |
| `motion-designer` | `google-ai-plan/gemini-helium` | `google-ai-plan/gemini-4-neon` |
| `brand-guardian` | `google-ai-plan/gemini-4-neon` | `google-ai-plan/gemini-helium` |

**Creative Lab:** `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.5 `go-claude`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `claude-agent/sonnet` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `claude-agent/sonnet` | `opencode-go/deepseek-v4.1-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `claude-agent/sonnet` |
| `brand-guardian` | `claude-agent/opus` | `opencode-go/deepseek-v4.1-flash` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `claude-agent/opus`, `opencode-go/deepseek-v4.1-flash`.

### 3.6 `go-openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `openai/gpt-6.3-astra` | `opencode-go/muse-ember-1.1` |
| `art-director` | `openai/gpt-6.3-astra` | `opencode-go/deepseek-v4.1-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `opencode-go/deepseek-v4.1-flash` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `openai/gpt-6.2-sol`, `openai/gpt-6.3-astra`, `opencode-go/deepseek-v4.1-flash`.

### 3.7 `go-gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `google-ai-plan/gemini-helium` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `google-ai-plan/gemini-4-neon` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `opencode-go/deepseek-v4.1-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `google-ai-plan/gemini-helium` |
| `brand-guardian` | `google-ai-plan/gemini-4-neon` | `opencode-go/deepseek-v4.1-flash` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `google-ai-plan/gemini-helium`, `opencode-go/deepseek-v4.1-flash`, `google-ai-plan/gemini-4-neon`.

### 3.8 `claude-openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `openai/gpt-6.2-sol` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `claude-agent/sonnet` |
| `copywriter` | `claude-agent/sonnet` | `openai/gpt-6.3-astra` |
| `art-director` | `openai/gpt-6.3-astra` | `claude-agent/sonnet` |
| `motion-designer` | `openai/gpt-6.2-sol` | `claude-agent/sonnet` |
| `brand-guardian` | `claude-agent/opus` | `openai/gpt-6.3-astra` |

**Creative Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `openai/gpt-6.2-sol`, `openai/gpt-6.3-astra`.

### 3.9 `claude-gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `google-ai-plan/gemini-helium` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `claude-agent/sonnet` |
| `copywriter` | `claude-agent/sonnet` | `google-ai-plan/gemini-helium` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `claude-agent/sonnet` |
| `motion-designer` | `google-ai-plan/gemini-helium` | `claude-agent/opus` |
| `brand-guardian` | `claude-agent/opus` | `google-ai-plan/gemini-4-neon` |

**Creative Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.10 `openai-gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `google-ai-plan/gemini-helium` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `openai/gpt-6.2-sol` |
| `copywriter` | `openai/gpt-6.3-astra` | `google-ai-plan/gemini-helium` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `google-ai-plan/gemini-helium` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `google-ai-plan/gemini-4-neon` |

**Creative Lab:** `openai/gpt-6.3-astra`, `google-ai-plan/gemini-helium`, `openai/gpt-6.2-sol`, `google-ai-plan/gemini-4-neon`.

### 3.11 `go-claude-openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `openai/gpt-6.3-astra` | `claude-agent/sonnet` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `claude-agent/opus` | `openai/gpt-6.3-astra` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `openai/gpt-6.2-sol`, `openai/gpt-6.3-astra`.

### 3.12 `go-claude-gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `claude-agent/sonnet` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `google-ai-plan/gemini-helium` |
| `brand-guardian` | `claude-agent/opus` | `google-ai-plan/gemini-4-neon` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.13 `go-openai-gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `openai/gpt-6.3-astra` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `google-ai-plan/gemini-4-neon` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `openai/gpt-6.2-sol`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.14 `claude-openai-gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `google-ai-plan/gemini-helium` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `openai/gpt-6.2-sol` |
| `copywriter` | `claude-agent/sonnet` | `openai/gpt-6.3-astra` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `openai/gpt-6.2-sol` | `claude-agent/opus` |
| `brand-guardian` | `claude-agent/opus` | `openai/gpt-6.3-astra` |

**Creative Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.15 `go-claude-openai-gemini`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `claude-agent/opus` |

**Creative Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `openai/gpt-6.2-sol`, `google-ai-plan/gemini-4-neon`.

## 4. Models.dev V2 Native Route and Variant Audit

On December 30, the **provider-specific TOML files** on the models.dev GitHub `dev` branch were read directly. Vendor model cards and provider route capabilities are separate things. Variant names come from the catalog as listed below; do not use them without verifying them on the account and in the adapter OpenCode selects. Low/Balanced/Deep are OC-Studio's classes and are not the same as native variants.

| Route | Catalog efforts | Low | Balanced | Deep |
| --- | --- | --- | --- | --- |
| `opencode-go/muse-ember-1.1` | minimal, low, medium, high, xhigh, max | `low` | `high` | `xhigh` |
| `opencode-go/deepseek-v4.1-flash` | low, high, max | `low` | `high` | `max` |
| `opencode-go/hy4-flash` | none, high | `none` | `high` | `high` |
| `claude-agent/sonnet` | Claude Code live list; benchmarked: low, medium, high, xhigh, max | `low` | `medium` | `high` |
| `claude-agent/opus` | Claude Code live list; benchmarked: low, medium, high, xhigh, max | `low` | `low` | `high` |
| `claude-agent/haiku` | Claude Code live list; benchmarked: low, medium, high, xhigh, max | `low` | `medium` | `high` |
| `openai/gpt-6.3-astra` | low, medium, high, xhigh, max; Responses also disabled, no max in Chat Completions | `low` | `medium` | `high` |
| `openai/gpt-6.2-sol` | low, medium, high, xhigh, max; no max in Chat Completions | `low` | `medium` | `high` |
| `openai/gpt-6.1-terra` | none, low, medium, high, xhigh, max; no max in Chat Completions | `low` | `medium` | `high` |
| `openai/gpt-6-luna` | none, low, medium, high, xhigh, max; no max in Chat Completions | `none` | `low` | `medium` |
| `google-ai-plan/gemini-helium` | minimal, low, medium, high, xhigh; native default high | `low` | `high` | `xhigh` |
| `google-ai-plan/gemini-4-neon` | low, medium, high, xhigh; native default high | `low` | `medium` | `high` |
| `google-ai-plan/gemini-4-carbon` | low, medium, high | `low` | `medium` | `high` |

**Role exceptions:** use `low` / `medium` / `high` for Ember as `copywriter`. Use `low` / `medium` / `high` for Astra as `copywriter`; raising a complex creative final text to `xhigh` at Deep depends on the user's effort selection and the actual list. Choosing low effort for Opus at Balanced rests on the measured AA 59/59 and the duration difference, but `medium` can be used for creative writing (Arena 1505). It is normal for Hy4.1's Balanced and Deep to be identical (only two options). The DeepSeek Go TOML states low/high/max, but the file's own note says it was not tested directly with a Go key, so do not invent `none` or `medium`. The Go Ember provider file declares video/mp4 input; do not claim native video analysis without verifying actual OpenCode media delivery. ChatGPT/Codex login for OpenAI may use a narrower input limit than the catalog API; the official provider documentation states a 272k input cap for Astra/pre-GPT-6.1 and 500k for other GPT-6.1+ models.

**Applying:** write the matching effort mapping of the same model into `roles.<id>.variantsByEffort`, `fallback.variantsByEffort`, and `global.creativeLab.variantsByModel`. Check the effective model/provider and the selected `#variant` value against the live catalog. Adding an effort that is not in the catalog causes an error. Preserve the user's existing auto/manual effort selection. Match models and efforts; do not change other existing behavior. If changing effort is problematic, use the native default; do not write a new mechanism.

## 5. Independent Benchmark Evidence Matrix

### 5.1. General intelligence and effort curve — Artificial Analysis v5.1.1

Scores are from the model pages as accessed on December 30. Data from different versions or harnesses is not merged into one score. Best-effort scores alone are not a daily model choice. `—` means no data or no comparable test; it is not zero.

| Model | none / minimal | low | medium | high | xhigh | max | Source |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Claude Opus 5.6 | — | 59 | 59 | 61 | 62 | 65 | [AA-Opus] |
| Claude Sonnet 5.6 | — | 46 | 49 | 54 | 57 | 59 | [AA-Sonnet] |
| GPT-6.3 Astra | — | 39 | 54 | 58 | 59 | 61 | [AA-Astra] |
| GPT-6.2 Sol | — | 36 | 48 | 51 | 52 | 54 | [AA-Sol] |
| GPT-6.1 Terra | 28 (none) | 25 | 34 | 38 | 41 | 47 | [AA-Terra] |
| GPT-6 Luna | 9 (none) | 9 | 16 | 19 | 21 | 24 | [AA-Luna] |
| Gemini 4 Neon | — | 39 | 51 | 57 | 59 | — | [AA-Neon] |
| Gemini Helium | 21 (minimal) | 25 | 40 | 50 | 55 | — | [AA-Helium] |
| Claude Haiku 5.5 | — | 17 | 22 | 26 | 31 | 34 | [AA-Haiku] |
| DeepSeek V4.1 Flash 1214 | 25 | 35 | — | 37 | — | 40 | [AA-DeepSeek] |
| Muse Ember 1.1 | — | — | — | 34 | 36 | 37 | [AA-Ember] |
| Hy4.1 Flash | — | — | — | — | — | — | [AA-Tencent], [Go] |
| Hy4 Flash (old 4.0; reference) | — | — | — | 22 (default) | — | — | [AA-Tencent] |

### 5.2. Production-related task tests

Real terminal tasks (Terminal-Bench 4.1), multi-step automation (AutomationBench-AA v1.5), research/knowledge work (AA-Briefcase Elo), originality and visual code (AA-3D). These are the highest tested efforts on the model pages and must **not** be read as results for routine effort.

| Model / tested effort | Terminal-Bench % | Automation % | Briefcase Elo | AA-3D v2 | Source |
| --- | ---: | ---: | ---: | ---: | --- |
| Opus 5.6 max | 73.7 | 91.8 | 1756 | — | [AA-Opus] |
| Sonnet 5.6 max | 62.6 | 83.4 | 1731 | 1259 | [AA-Sonnet] |
| Astra max | 66.2 | 82.4 | 1748 | 1360 | [AA-Astra] |
| Sol max | 60.1 | 68.9 | 1607 | 1281 | [AA-Sol] |
| Terra max | 56.6 | 64.0 | 1396 | — | [AA-Terra] |
| Neon xhigh | 65.2 | 89.3 | 1691 | 1219 | [AA-Neon] |
| Helium xhigh | 62.1 | 85.2 | — | — | [AA-Helium] |
| Haiku max | 34.3 | 45.9 | 1567 | 891 | [AA-Haiku] |
| DeepSeek 1214 max | 55.6 | 75.8 | 1631 | — | [AA-DeepSeek] |
| Ember max | 54.0 | 61.4 | 1567 | 1101 | [AA-Ember] |
| Hy4.1 flash | — | — | — | — | [Go], [Arena-Code] |

Do not squeeze every kind of creative work into one index. AA-3D is a relevant proxy for producing 3D scenes with code, not an Instagram visual design score. Agent Arena Coding Index, December 28 (real user tasks, harness differences): Opus 5.6 high **1445**, Sonnet 5.6 max **1384**, Astra medium **1358**, Terra medium **1192**, DeepSeek 1214 max **1189**, Hy4.1 high **1117**, Ember max **1104**. Median costs on the same page are about 5.21, 4.73, 1.68, 0.27, 0.26, 0.12, and 0.08 USD respectively; these are not the actual cost or duration on a Go/Plus subscription. [Arena-Code]

Agent Arena **Task Outcome Coding**, same December 28 snapshot: DeepSeek 1214 max 1196, Hy4.1 high 1142, Ember max 1100; Astra medium 1410, Sonnet max 1417, Opus high 1539. This separate measurement supports DS being one of the three strongest routine candidates within Go for Technical Motion, and Ember being considered for creative/coordination work before technical specialism. [Arena-Outcome]

### 5.3. Writing, ideas, and brand language

Arena Creative Writing, 2026-12-28: Astra max **1547** (estimated rank 1–5; same displayed score as Carbon high), Opus 5.6 medium **1505**, Helium xhigh **1504**, Sonnet 5.6 medium **1499**. Neon xhigh is 5th. This rests on anonymous pairwise response preferences; it is not an ad conversion rate or a test of Turkish brand language. [Arena-Writing]

AA-PersonalityBench percentile scores, expressiveness (% rank) / imagination: Sonnet max 90/96, Opus max 79/95, Astra max 36/93, Neon xhigh 90/78, Ember max 85/83, Sol max 37/54, DeepSeek max 42/23, Terra max 19/34. These are separate traits that help explain preference, not an absolute measure of writing quality. Ember shows a good expressiveness and imagination signal, but also a high tendency toward generic/filler language on the same test; copy must be judged against the real brief and brand voice. Despite Astra's Arena writing win, its expressiveness trait is low, so Sonnet medium remains the strong daily copy choice. Creative writing rank is not carried over to another variant unless that version and effort were explicitly measured.

### 5.4. Visual, motion content, and sign-off

- Arena Multimodal Index: Astra max 1408, Astra medium 1338, DeepSeek 1214 max 1153 (December 28). This covers visual/document operations, not pixel-level design aesthetics. [Arena-Multimodal]
- Google Neon model card (vendor data): MKA 56.5%, LVBench 89.0%, Chartography 73.5%; for the comparison model Sol 52.7%, 87.6%, 75.1%. Neon is a strong candidate for reviewing video references; Sol is ahead on some visual knowledge tasks. [Neon-Card]
- In Google's Helium testing, >40% fewer output tokens than Hydrogen at default thinking; xhigh Agent Arena Index 1284 vs 1265 and a 43% drop in median task duration are reported. This is a vendor report and not the same measurement as the Go benchmarks. [Helium-Launch]
- For Hy4.1, Tencent reports OSWorld 2.1 74.9% and WorkIndex about 58.5 (no independent verification found on the same test). Independent Arena Coding and Task Outcome figures are given above. Do not accept visual design claims as verified advertising aesthetics. [Hy41]
- Accuracy/non-hallucination pairs on AA-Omniscience factual QA (highest tested effort): Astra 65.37/36.00, Sonnet 71.60/65.38, Neon 60.47/85.58, DeepSeek 38.77/35.82, Ember 24.97/75.83. Fewer fabrications alone does not mean more correct answers (a model may abstain more when it does not know). The Guardian checks against real sources and the final render; a model score is not independent evidence for WCAG, platform rules, or advertising claims. [AA-Astra], [AA-Sonnet], [AA-Neon], [AA-DeepSeek], [AA-Ember]

### 5.5. Speed, quota, and broad candidate screening

AA durations are the measured weighted average of all Intelligence Index tasks, not the seconds for one creative prompt. Sonnet: low 2.6, medium 3.4, high 5.9, xhigh 10.4, max 22.1 minutes. Opus: low 4.5, medium 4.9, max 27.2 minutes. Haiku: low 3.0, max 18.3 minutes. Sol max 9.2, Terra max 14.9, Astra max 16.0, Helium xhigh 12.8, Neon xhigh 23.1 minutes. Astra API time to first answer token: low 1.97 s, medium 2.77 s, high 11.75 s, xhigh 39.67 s, max 145.95 s. [AA model pages] Making every role Deep/max therefore worsens both quota and user waiting time. An earlier real Translarr speed test (a different workload) points to Ember's advantage, but is not an OC-Studio benchmark.

**Go official Console, December 30, assuming a candidate is used on its own:**

| Candidate | Go estimate, 5 hours | Go Plus estimate, 5 hours | Go/Plus monthly value | Decision |
| --- | ---: | ---: | ---: | --- |
| Hy4.1 Flash | 60,700 | 121,000 | 100/200 USD | economical visual alternative; evaluate the new version's own output separately |
| DeepSeek V4.1 Flash 1214 | 43,300 | 86,700 | 100/200 USD | primary candidate for technical tools and motion |
| Ember 1.1 | 41,200 | 165,000 | 60/240 USD | creative writing, management, low-cost Lab |
| SubQ Savant 1.4/1.5 | 14,000 | 56,100 | 60/240 USD | regional and lower usage; no comprehensive OC-Studio evidence |
| GLM-5.3 | 2,640 | 5,280 | 200/400 USD | high monthly value, low estimated frequent calls; not a default for everything |
| Kimi K3.2 Flash | 2,650 | 10,600 | 15/60 USD | strong technical candidate with Arena Coding max 1246; 5-hour estimate about 1/16 of DS |
| DeepSeek 1214 Fast | 4,300 | 17,200 | 20/80 USD | same base version, tighter quota/higher price; not a separate quota pool |
| DeepSeek V4 Pro | 1,040 | 4,180 | 15/60 USD | narrower routine quota |
| MiniMax M4 | 790 | 3,160 | 15/60 USD | strong, but quota too narrow for a high-volume default |
| Gemini 4 Argon | 142 | 566 | 15/60 USD | strong in Arena creative writing; narrow quota for daily routine volume on Go |
| Claude Haiku 5.5 | 3,850 | 15,400 | 15/60 USD | not an alternative to Sonnet/Opus; lower allowance than the Go trio |
| GPT-6 Luna | 4,230 | 16,900 | 15/60 USD | AA max 24; not preferred for a primary role |

Go Console reports 34 models / a shared limit. This screening does not reproduce synthetic scores for all 34: the preselected strong quota trio for the high-volume paid Go profile was checked against existing candidates that may be stronger but have a narrower allowance. Kimi K3.2 Flash's technical score is ahead of DeepSeek's; it is therefore a serious candidate for quality-first, low-task-count special use, but was not preferred under the fixed profile's high-volume assumption. 20% per 5 hours, 50% per week, on a shared monthly limit. Go/Go Plus usage estimates are not guarantees; difficulty, effort, context, and cache affect them. Use balance is off; a free contributor or paid API is not added automatically. MiMo is never a role, fallback, or Lab recommendation. [Go-Console], [Go]

## 6. Role-Based Rationales and Selection Principles

| Role | Priority | Rationale |
| --- | --- | --- |
| `creative-director` | 1. work planning and tools/delegation, 2. creative synthesis, 3. speed | Sonnet medium 49, strong expression/automation; Sol medium 48, balanced tools/technical; Helium high 50; on Go only, Ember high (34) for fast coordination and ideas, DeepSeek high (37) as hard-task fallback. |
| `brand-strategist` | Sourced research, competitor/audience synthesis, claim accuracy | Helium high or Sol medium. Sonnet is strong at professional tasks; DS is the Go primary candidate (Briefcase 1631, Ember 1567); research claims must always be sourced. |
| `copywriter` | Originality, brand voice, creative text, language | Sonnet medium, Arena 1499 with strong expressiveness/imagination. Astra max leads Arena; preferring routine medium or Deep high needs separate measurement. Go-only: Ember with Hy4.1 fallback; Gemini-only: Neon/Helium. |
| `art-director` | Visual reference, product placement, design language, consistency | Neon for visual/long video and high automation; Astra is the leading candidate on multimodal score and AA-3D; Claude-only: Sonnet/Opus; Go-only: DS 1214 multimodal statistic, Hy4.1 as economical alternative. |
| `motion-designer` | Storyboard, scene rhythm, FFmpeg/MCP and technical production | Sol and DS are effective in technical production; Helium/Opus when needed. Neon especially for reviewing visual/video references; there is no requirement to review every video with long context, and the existing shot/keyframe flow is kept. |
| `brand-guardian` | Separate critique, claim/accessibility/dimensions, render QA | Opus, Astra, and Neon are strong but have different error profiles. Go-only: Ember for abstention and a separate view; DS as technical fallback. Verify visual/dimension/audio checks with automated output. |

**Quota distribution is deliberate:** with Go only, combine two contrasting strengths; with Claude + OpenAI, copy goes to Sonnet/Astra, technical work to Sol, QA to Opus/Astra; with Gemini, Neon for visuals, Helium for research, Go DS for technical work. Do not use the premium Sol/Astra/Opus models at max for every small tool call. The recommendation is bound to the fixed single primary/fallback rule; there is no third fallback at runtime. The Lab picks from isolated perspectives instead of re-calling the same model lists; high effort only for justified deep tasks. Haiku is a light, different perspective only in the Claude-only Lab; Luna was removed from the final Lab for its low general and creative measurements; Terra is a third perspective only in the OpenAI-only Lab. The current Ultra plan TOML for Carbon declares low/medium/high; one short route probe took about 13 minutes (December 1); it was not made a default role. Do not use Fable if it requires extra usage credits outside the plan.

## 7. Direct Project and Source Evidence

Files read directly from the OC-Studio main branch (blob SHA):

- [default-roles.ts](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/default-roles.ts) — `d2ddd942ecb6dae06c9f4847d0a8c651a42b6da0`: six roles, actual task definitions, skill relationships.
- [oc-studio.opencode-go.json](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/examples/oc-studio.opencode-go.json) — `16e458f12d76ef26bfa3150d69f1ad54c79ea690`: `variantsByEffort`, single fallback, Lab `variantsByModel`.
- [creative-lab-config.ts](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/creative-lab-config.ts) — `5043afe4518fb1e94f4c7f6d3ea993492cb67cea`.
- [config.ts](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/config.ts) — `be35e0bc765f3b3a25497748e0296f21e48453a1`.

**models.dev (route-specific sources, accessed December 30):**

- [opencode-go/models/muse-ember-1.1.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/opencode-go/models/muse-ember-1.1.toml) — blob `c3f309ff7e93a4453601c40be904adfb590cf20d`.
- [opencode-go/models/deepseek-v4.1-flash.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/opencode-go/models/deepseek-v4.1-flash.toml) — blob `31fd46525215d7bcb46180b00cad729b3407b128`.
- [opencode-go/models/hy4-flash.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/opencode-go/models/hy4-flash.toml) — blob `79799ced6b7be3edffdf4b72bcceab887cd93d1d`.
- [openai/models/gpt-6.3-astra.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6.3-astra.toml) — blob `b88f6250e8fd5c6c68bd1e75cf9f169b4d18bc30`.
- [openai/models/gpt-6.2-sol.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6.2-sol.toml) — blob `1ddc02d5c7e6fbd1f58bfd2157a2fcf54da845f4`.
- [openai/models/gpt-6.1-terra.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6.1-terra.toml) — blob `2a5f33f7ab811cef7518fe6d8592417522b4b172`.
- [openai/models/gpt-6-luna.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6-luna.toml) — blob `04a97bd062501f5e163544cb5432e261e230293c`.
- [google-ai-plan/models/gemini-helium.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/google-ai-plan/models/gemini-helium.toml) — blob `e6e656660ba93f4ed32397781113ec95eabc82f6`.
- [google-ai-plan/models/gemini-4-neon.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/google-ai-plan/models/gemini-4-neon.toml) — blob `2bc0106c3e8acdd167bf327a47b408212c2cbc8b`.
- [google-ai-plan Carbon](https://github.com/anomalyco/models.dev/blob/dev/providers/google-ai-plan/models/gemini-4-carbon.toml) — blob `5319896a6f6eec95020ad7bb9bcb86e564147c1c`.
- [OpenCode Go provider catalog](https://models.dev/providers/opencode-go/)
- [OpenCode model/variant documentation](https://opencode.ai/docs/models)
- [Claude Agent live aliases and effort](https://opencode.ai/docs/claude-agent)
- [OpenCode providers and context limits](https://opencode.ai/docs/providers/)
- [OpenCode v2.7.0](https://github.com/anomalyco/opencode/releases/tag/v2.7.0)

**Benchmarks (accessed December 30, Arena snapshot December 28):**

- [AA-Opus]: https://artificialanalysis.ai/models/claude-opus-5-6
- [AA-Sonnet]: https://artificialanalysis.ai/models/claude-sonnet-5-6
- [AA-Haiku]: https://artificialanalysis.ai/models/claude-haiku-5-5
- [AA-Astra]: https://artificialanalysis.ai/models/gpt-6-3-astra/
- [AA-Sol]: https://artificialanalysis.ai/models/gpt-6-2-sol
- [AA-Terra]: https://artificialanalysis.ai/models/gpt-6-1-terra/
- [AA-Luna]: https://artificialanalysis.ai/models/gpt-6-luna/
- [AA-Neon]: https://artificialanalysis.ai/models/gemini-4-neon
- [AA-Helium]: https://artificialanalysis.ai/models/gemini-helium
- [AA-Ember]: https://artificialanalysis.ai/models/muse-ember-1-1
- [AA-DeepSeek]: https://artificialanalysis.ai/models/deepseek-v4-1-flash
- [AA-Tencent]: https://artificialanalysis.ai/models/creators/tencent
- AA effort comparison: https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6
- [Arena-Code]: https://arena.ai/leaderboard/agent/code?license=open-source
- [Arena-Outcome]: https://arena.ai/leaderboard/agent/task-feedback?category=code
- [Arena-Writing]: https://arena.ai/leaderboard/chat/text/creative-writing?rankBy=labs
- [Arena-Multimodal]: https://arena.ai/leaderboard/agent/multimodal
- [Neon-Card]: https://deepmind.google/models/model-cards/gemini-4-neon/
- [Helium-Launch]: https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-helium/
- [Hy41]: https://aifirstlook.com/hy4-1-flash/ (states explicitly that there is no independent comparison of the vendor scores)
- [Go-Console]: https://opencode.ai/console/go
- [Go]: https://opencode.ai/docs/console/go
- [Go public model list]: https://opencode.ai/inference/go/v1/models

**Subscription and native access sources:**

- https://code.claude.com/docs/en/changelog
- https://support.claude.com/en/articles/8325606-what-is-the-pro-plan
- https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan
- https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits
- https://help.openai.com/en/articles/20001516-managing-usage-with-gpt-6-astra-in-chatgpt-and-codex
- https://help.openai.com/en/articles/20001275-agentic-tools-in-chatgpt
- https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/
- https://ai.dev/ultra

## 8. Final Verification and Boundaries

15 profiles / 90 role assignments were checked; every row has two different models, and hybrids have two different providers; all model IDs are consistent with the selected subscription; MiMo is not part of the active configuration. 9 actual provider TOML files plus Carbon and 4 OC-Studio source files were read. Model names, effort options, quota, and benchmarks were kept separate as different kinds of evidence. The subscription/application sections and conditions of the previous document were preserved; live account access, actual plan quota consumption, and an end-to-end production test of the same brief with OC-Studio were not performed. This gap does not mean benchmarks were invented or that extra work is required; the result is finalized as a strong **applicable starting recommendation** on the currently verifiable data. After connecting each account, verify the effective model and variant information. The Hy4.1 model update and the Gemini pilot status in particular may change. The user's single primary / single fallback and local production principles do not change.
