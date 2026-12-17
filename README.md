# Token & Prompt Cache (`token-cache-plugin`)

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://www.apache.org/licenses/LICENSE-2.0)
[![Version](https://img.shields.io/badge/Version-v1.0.0-emerald.svg)](https://github.com/OstroCowork/token-cache-plugin)
[![Type](https://img.shields.io/badge/Type-plugins-violet.svg)](https://marketplace.ostrojs.com/plugins/token-cache-plugin)
[![Category](https://img.shields.io/badge/Category-performance-sky.svg)](https://marketplace.ostrojs.com/plugins/token-cache-plugin)
[![Marketplace](https://img.shields.io/badge/Marketplace-Ostro%20Cowork-0ea5e9.svg)](https://marketplace.ostrojs.com/plugins/token-cache-plugin)
[![Team](https://img.shields.io/badge/Team-%40OstroCowork%2Fplugins-slate.svg)](https://github.com/orgs/OstroCowork/teams/plugins)

## Overview & Features

Official optional performance plugin (`official_optional`, `removable: true`, `audience: system_only`, `trustStatus: verified_official`) implementing Ostro Cowork's 5-pipeline token and prompt cache optimization engine.

- **Sticky Multi-Account Key Affinity (`llm.provider.key`)**: Uses deterministic FNV-1a hashing over `stickySeed` to pin each conversation consistently to one enabled provider API key so remote KV caches stay warm.
- **Provider-Aware KV Prompt Caching (`llm.payload.build`)**: Attaches Anthropic `cache_control: { type: 'ephemeral' }` breakpoints (system prompt `>= 256` chars, last tool definition, and penultimate message) or deterministic `prompt_cache_key` (`ostro-<sha256>`) + `stream_options: { include_usage: true }` for OpenAI/ChatGPT/Codex/OpenRouter/OmniRoute, plus `isCacheRejectionError` fallback detection.
- **Cross-Provider Cached Token Normalization (`llm.usage.normalize`)**: Normalizes `cached_tokens`, `cachedContentTokenCount`, `cache_read_input_tokens`, and `cache_creation_input_tokens` into unified `cachedTokens` and `cacheWriteTokens`.
- **Workspace SHA-256 File Verification & Observation Masking (`context.assemble`)**: Verifies prior `dbFiles` against disk SHA-256 hashes (`UNCHANGED` vs. `MODIFIED ON DISK` vs. `MISSING ON DISK`) and masks stale tool outputs older than 2 turns exceeding `staleMaskThresholdChars` while referencing `conversation_activities`.
- **Structural Summary Hashing & Fresh Output RAM Cap (`tool.output.record`)**: Computes SHA-256 hashes and structural summaries (routes, exported symbols, `package.json` metadata) and trims oversized fresh tool outputs above `freshCapChars` (70% head / 20% tail) in RAM while keeping full logs in SQLite.

## Architecture & Files

| File | Responsibility |
| :--- | :--- |
| [`package.json`](./package.json) | Plugin manifest, 5 pipelines, `settings.section` view, commands, `settingsSchema`, and permissions. |
| [`extension.js`](./extension.js) | Main-process runtime registering the 5 optimization pipelines, runtime stats counters, SQLite config persistence, and config commands. |
| [`ui.tsx`](./ui.tsx) | React Settings panel (`settings.section` / `token-cache-settings`) displaying live cache stats, feature toggles, character cap inputs, and **Reset Defaults**. |
| [`ui.js`](./ui.js) | Compiled CommonJS UI bundle loaded by the renderer. |
| [`migrations/001_token_cache_config.sql`](./migrations/001_token_cache_config.sql) | Creates `plugin_token_cache_plugin__config` table. |
| [`README.md`](./README.md) | Plugin documentation. |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release history. |

## Contributed Slots, Settings Menu & Commands

- **UI Slot**: `settings.section` (`viewId`: `token-cache-settings`, title: `Token Cache`, order: `50`)
- **Tray / Right Section**: `tray: false`, `rightSection: false`
- **Pipelines**: `llm.provider.key`, `context.assemble`, `llm.payload.build`, `llm.usage.normalize`, `tool.output.record`

| Command | Description |
| :--- | :--- |
| `token-cache.getConfig` | Returns `{ config, stats }` (`cacheHintsApplied`, `filesVerifiedUnchanged`, `observationsMasked`, `charsSaved`). |
| `token-cache.setConfig` | Sanitizes, persists to SQLite, and returns updated `{ config, stats }`. |
| `token-cache.resetDefaults` | Restores `DEFAULT_CONFIG`, saves to SQLite, and returns `{ config, stats }`. |

## Permissions & Database Schema

### Permissions
- `db.plugin_table`
- `llm.pipeline`
- `fs.read`
- `ui.settings`

### Database Schema (`migrations/`)

#### `plugin_token_cache_plugin__config`
Created by `001_token_cache_config.sql` (tracked in `migration_tables`; dropped on uninstall):

| Column | Type | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `config_json` | `TEXT` | `NOT NULL` |
| `updated_at` | `INTEGER` | `NOT NULL` |

## Configuration (`settingsSchema`)

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `enablePromptCache` | `boolean` | `true` | Attach Anthropic ephemeral `cache_control` breakpoints and OpenAI/OpenRouter `prompt_cache_key` hints. |
| `enableStickyKeyAffinity` | `boolean` | `true` | Pin each conversation consistently to one enabled provider API key (FNV-1a). |
| `enableFileHashCache` | `boolean` | `true` | Verify analyzed workspace files against disk hashes so unchanged files skip redundant re-reads. |
| `enableObservationMasking` | `boolean` | `true` | Mask stale tool outputs older than 2 turns and cap oversized fresh outputs in RAM. |
| `freshCapChars` | `number` (`1000–50000`) | `6000` | Fresh Tool Output Cap (chars). |
| `staleMaskThresholdChars` | `number` (`500–40000`) | `4500` | Stale Mask Threshold (chars). |

## Installation & Copyright

Install directly inside Ostro Cowork via deep link:

```text
ostro-cowork://install?type=plugins&slug=token-cache-plugin&repo=https://github.com/OstroCowork/token-cache-plugin
```

Copyright © 2026 Amar Kumar Singh (OstroJS / Ostro Cowork) — Apache-2.0
