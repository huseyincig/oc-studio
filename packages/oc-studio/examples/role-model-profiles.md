# OC-Studio — Role and Model Profiles

Updated: 2026-12-29. This file is a connection-agnostic reference for the director to update an existing OC-Studio model configuration according to the subscription combination selected by the user.

## 1. Profile Selection and Application

The profiles below are mutually exclusive alternatives. Apply the profile selected by the user; do not load this file unnecessarily during ordinary content production.

| Profile | Subscription combination | Nominal monthly total |
| --- | --- | --- |
| `go` | OpenCode Go | 10 USD |
| `claude` | Claude Pro | 20 USD |
| `openai` | ChatGPT Plus | 20 USD |
| `go-claude` | Go + Claude Pro | 30 USD |
| `go-openai` | Go + ChatGPT Plus | 30 USD |
| `claude-openai` | Claude Pro + ChatGPT Plus | 40 USD |
| `go-claude-openai` | Go + Claude Pro + ChatGPT Plus | 50 USD |

Prices assume a single standard individual subscription; taxes, additional accounts, and extra credits are excluded. `Go`, `Claude`, and `OpenAI` in the profile table represent subscription groups, not fixed OpenCode provider IDs.

Example instruction: `"Apply the Go + Claude configuration based on this reference."` An explicit profile selection from the user is sufficient.

### Director Application Instructions

- Base the configuration on the chosen subscription combination and the user's existing connection preference. Claude access may come through Cortex Kit Claude Connect, native Claude Agent, or another subscription connection the user has already authorized. Do not enforce any specific connection method. Do not break existing account management or account rotation.
- Inspect OpenCode's live, connected model catalog. Resolve each model family and version listed in the tables to the real `provider/model` ID accessible through that subscription. Verify the display model name, version, provider, and authorization connection together. Never guess IDs; do not assume different connections use identical model naming. If the same model appears under multiple connections, preserve the user's chosen or currently active subscription connection; ask one short question only if there is genuine ambiguity.
- Verify required vision input, tool-calling capabilities, and available variants for each model. Never silently switch to an older or different version, a paid API, or a subscription outside the selected profile. If a target model is missing, verify the profile's single fallback and clearly note that it is a temporary fallback. If the fallback is also unavailable, leave working settings intact and report the gap explicitly.
- Create or update the configuration using the real configuration schema of the installed OC-Studio version. This reference is not a ready-to-paste JSON preset; its purpose is to write real runtime-verified model IDs into the proper configuration. If the user asks for job- or project-scoped settings, do not alter global preferences. Keep role prompts, default skills, permissions, hardware settings, MCPs, QA, recovery, and all other settings untouched.
- Define one primary model and one fallback per role. In hybrid profiles, the fallback must come from a different subscription; merely using a different provider alias is not sufficient. Replace the Creative Lab pool with the selected profile so old profile models/variants do not accumulate. Do not alter Creative Lab's dynamic seat and round management.
- Resolve the adaptive effort matrix separately for each primary model, fallback, and Lab model. Use the variant names in the table only if supported in the live model catalog; otherwise use the available supported equivalent or the model default. Preserve the user's explicit effort selection. Prevent an old model's variant map from carrying over onto a new model.
- Apply the change through the existing configuration mechanism and re-verify the effective settings. Also verify the director's own session model. Do not interrupt active production to change configuration; report if a reload is required. Do not install any new plugin, runtime layer, permission system, job manager, or quota manager.
- At the end of application, briefly report the chosen profile, actual effective role/model and fallback mappings, the Lab pool, and any missing model. Do not re-run research from scratch to generate a new profile.

## 2. Role and Model Mappings

Each table lists the model family/version and its subscription group. The actual `provider/model` mapping through the user's connection is resolved at apply time.

### 2.1. OpenCode Go — `go`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | Go · DeepSeek V4.1 Flash 1214 |
| `brand-strategist` | Go · MiMo V2.6 Flash | Go · Muse Ember 1.1 |
| `copywriter` | Go · Muse Ember 1.1 | Go · Hy4.1 Flash |
| `art-director` | Go · DeepSeek V4.1 Flash 1214 | Go · Muse Ember 1.1 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | Go · MiMo V2.6 Flash |
| `brand-guardian` | Go · MiMo V2.6 Flash | Go · Muse Ember 1.1 |

Creative Lab: Go · Muse Ember 1.1, Go · DeepSeek V4.1 Flash 1214, Go · MiMo V2.6 Flash, Go · Hy4.1 Flash.

### 2.2. Claude Pro — `claude`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `brand-strategist` | Claude · Sonnet 5.6 | Claude · Haiku 5.5 |
| `copywriter` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `art-director` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `motion-designer` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `brand-guardian` | Claude · Opus 5.6 | Claude · Sonnet 5.6 |

Creative Lab: Claude · Sonnet 5.6, Claude · Haiku 5.5, Claude · Opus 5.6.

### 2.3. ChatGPT Plus — `openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | OpenAI · GPT-6.2 Sol | OpenAI · GPT-6.1 Terra |
| `brand-strategist` | OpenAI · GPT-6.1 Terra | OpenAI · GPT-6.2 Sol |
| `copywriter` | OpenAI · GPT-6.1 Terra | OpenAI · GPT-6.2 Sol |
| `art-director` | OpenAI · GPT-6.2 Sol | OpenAI · GPT-6.3 Astra |
| `motion-designer` | OpenAI · GPT-6.2 Sol | OpenAI · GPT-6.3 Astra |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | OpenAI · GPT-6.2 Sol |

Creative Lab: OpenAI · GPT-6.2 Sol, OpenAI · GPT-6.1 Terra, OpenAI · GPT-6 Luna.

### 2.4. Go + Claude Pro — `go-claude`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | Claude · Sonnet 5.6 |
| `brand-strategist` | Go · MiMo V2.6 Flash | Claude · Sonnet 5.6 |
| `copywriter` | Go · Muse Ember 1.1 | Claude · Sonnet 5.6 |
| `art-director` | Claude · Sonnet 5.6 | Go · DeepSeek V4.1 Flash 1214 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | Claude · Sonnet 5.6 |
| `brand-guardian` | Claude · Opus 5.6 | Go · MiMo V2.6 Flash |

Creative Lab: Go · Muse Ember 1.1, Go · MiMo V2.6 Flash, Go · Hy4.1 Flash, Claude · Sonnet 5.6.

### 2.5. Go + ChatGPT Plus — `go-openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | OpenAI · GPT-6.2 Sol |
| `brand-strategist` | Go · MiMo V2.6 Flash | OpenAI · GPT-6.1 Terra |
| `copywriter` | OpenAI · GPT-6.1 Terra | Go · Muse Ember 1.1 |
| `art-director` | OpenAI · GPT-6.2 Sol | Go · DeepSeek V4.1 Flash 1214 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | OpenAI · GPT-6.2 Sol |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | Go · MiMo V2.6 Flash |

Creative Lab: Go · Muse Ember 1.1, Go · MiMo V2.6 Flash, Go · Hy4.1 Flash, OpenAI · GPT-6.1 Terra.

### 2.6. Claude Pro + ChatGPT Plus — `claude-openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | Claude · Sonnet 5.6 | OpenAI · GPT-6.2 Sol |
| `brand-strategist` | OpenAI · GPT-6.1 Terra | Claude · Haiku 5.5 |
| `copywriter` | Claude · Sonnet 5.6 | OpenAI · GPT-6.1 Terra |
| `art-director` | Claude · Sonnet 5.6 | OpenAI · GPT-6.2 Sol |
| `motion-designer` | OpenAI · GPT-6.2 Sol | Claude · Sonnet 5.6 |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | Claude · Opus 5.6 |

Creative Lab: Claude · Sonnet 5.6, Claude · Haiku 5.5, OpenAI · GPT-6.2 Sol, OpenAI · GPT-6.1 Terra.

### 2.7. Go + Claude Pro + ChatGPT Plus — `go-claude-openai`

| Role | Primary model | Single fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | OpenAI · GPT-6.2 Sol |
| `brand-strategist` | Go · MiMo V2.6 Flash | OpenAI · GPT-6.1 Terra |
| `copywriter` | Claude · Sonnet 5.6 | Go · Muse Ember 1.1 |
| `art-director` | Claude · Sonnet 5.6 | Go · DeepSeek V4.1 Flash 1214 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | OpenAI · GPT-6.2 Sol |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | Go · MiMo V2.6 Flash |

Creative Lab: Go · Muse Ember 1.1, Go · MiMo V2.6 Flash, Claude · Sonnet 5.6, OpenAI · GPT-6.1 Terra.

## 3. Adaptive Effort

| Model | Low | Balanced | Deep |
| --- | --- | --- | --- |
| Muse Ember 1.1 | `low` | `high` | `xhigh` |
| DeepSeek V4.1 Flash 1214 | `low` | `high` | `max` |
| MiMo V2.6 Flash | Default | Default | Default |
| Hy4.1 Flash | `none` | `high` | `high` |
| Claude Opus 5.6 | `low` | `medium` | `high` |
| Claude Sonnet 5.6 | `low` | `medium` | `high` |
| Claude Haiku 5.5 | `low` | `medium` | `high` |
| GPT-6.3 Astra | `low` | `medium` | `high` |
| GPT-6.2 Sol | `low` | `medium` | `high` |
| GPT-6.1 Terra | `low` | `medium` | `high` |
| GPT-6 Luna | `low` | `medium` | `high` |

Ember uses `low` / `medium` / `high` in the Copywriter role; the general mapping applies to all other roles and Creative Lab. Effort names represent target levels rather than guaranteed connection-specific technical identifiers. Discover each provider's actual variants and map them to the existing adaptive mechanism. Do not add unverified variants for MiMo.

## 4. Subscription and Quota Principles

- Stay within base subscription entitlements: OpenCode Go, Claude Pro, ChatGPT Plus. Never automatically switch to paid APIs, extra credits, or higher plans.
- Go's four models share a common 5-hour, weekly, and monthly usage pool. Claude Pro is subject to shared 5-hour and weekly quotas, and ChatGPT Plus is subject to 5-hour and weekly usage limits. Verify actual remaining allowances from the current information available on the account. Switching models does not reset a shared quota.
- Fable requires extra credits and is excluded from Claude Pro profiles. Do not automatically enable extra-quota options such as Fast/Ultrafast.
- Hybrid profiles rely on existing cross-provider recovery. Preserve the user's chosen account-management plugin or native account connection.
- Creative Lab operates with its existing dynamic seat and round logic; the table does not mean every model is called on every round. Do not introduce new fixed parallelism or revision caps.

## 5. Technical References

- https://github.com/huseyincig/oc-studio
- https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/examples/oc-studio.opencode-go.json
- https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/config.ts
- https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/creative-lab-config.ts
- https://opencode.ai/docs/providers/
- https://opencode.ai/docs/models/
- https://opencode.ai/docs/claude-agent
- https://models.dev/
- https://opencode.ai/console/go
- https://learn.chatgpt.com/docs/pricing
- https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan

This reference requires verifying model IDs and variants against the live catalog. It does not mandate any specific connection plugin.
