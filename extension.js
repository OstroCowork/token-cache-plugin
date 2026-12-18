'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const pkg = require('./package.json');

const CONFIG_TABLE = 'plugin_token_cache_plugin__config';

const DEFAULT_CONFIG = Object.freeze({
  enablePromptCache: true,
  enableStickyKeyAffinity: true,
  enableFileHashCache: true,
  enableObservationMasking: true,
  freshCapChars: 5000,
  staleMaskThresholdChars: 1100,
});

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function sha256(content) {
  return crypto.createHash('sha256').update(String(content || ''), 'utf8').digest('hex');
}

function isAnthropicFamily(provider, model, baseUrl) {
  const p = String(provider || '').toLowerCase();
  const m = String(model || '').toLowerCase();
  const u = String(baseUrl || '').toLowerCase();
  return p === 'anthropic' || u.includes('api.anthropic.com') || m.includes('claude');
}

function supportsPromptCacheKey(provider, model, baseUrl) {
  const p = String(provider || '').toLowerCase();
  const m = String(model || '').toLowerCase();
  const u = String(baseUrl || '').toLowerCase();
  return (
    p === 'openai' ||
    p === 'chatgpt' ||
    p === 'codex' ||
    u.includes('api.openai.com') ||
    u.includes('openrouter.ai') ||
    p === 'omniroute' ||
    /^(openai\/)?(gpt-|o1|o3|o4|codex)/i.test(m)
  );
}

function isCacheParamRejectionError(status, errText) {
  if (status !== 400 && status !== 422) return false;
  return /prompt_cache_key|cache_control|stream_options|include_usage|reasoning_effort|reasoning|unknown field|additional properties|unexpected property/i.test(
    String(errText || '')
  );
}

function extractStructuralSummary(filePath, content) {
  const clean = String(content || '').trim();
  if (!clean) return 'empty file';
  const lines = clean.split('\n');
  const base = path.basename(String(filePath || '')).toLowerCase();

  if (base === 'package.json') {
    try {
      const parsed = JSON.parse(clean);
      const deps = Object.keys(parsed.dependencies || {}).slice(0, 8).join(', ');
      const scripts = Object.keys(parsed.scripts || {}).slice(0, 6).join(', ');
      return `${lines.length}L; name=${parsed.name || '?'}; main=${parsed.main || '-'}; scripts=[${scripts}]; deps=[${deps}]`.slice(0, 260);
    } catch {
      // fallback below
    }
  }

  const routes = [];
  const symbols = [];
  for (const ln of lines) {
    const routeMatch = ln.match(/\.(get|post|put|patch|delete|use)\(\s*['"`]([^'"`]+)['"`]/i);
    if (routeMatch && routes.length < 8) {
      routes.push(`${routeMatch[1].toUpperCase()} ${routeMatch[2]}`);
    }
    const symMatch = ln.match(
      /(?:export\s+(?:async\s+)?(?:function|class|const|interface|type)\s+|(?:async\s+)?function\s+|class\s+|(?:module\.exports|exports)\.)([A-Za-z0-9_$]+)/
    );
    if (symMatch && symMatch[1] && symbols.length < 8 && !symbols.includes(symMatch[1])) {
      symbols.push(symMatch[1]);
    }
  }
  const parts = [`${lines.length}L`];
  if (routes.length > 0) parts.push(`routes=[${routes.join(', ')}]`);
  if (symbols.length > 0) parts.push(`symbols=[${symbols.join(', ')}]`);
  if (routes.length === 0 && symbols.length === 0) {
    parts.push(clean.replace(/\s+/g, ' ').slice(0, 140));
  }
  return parts.join('; ').slice(0, 260);
}

function sanitizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const freshCap = Number(src.freshCapChars);
  const staleCap = Number(src.staleMaskThresholdChars);
  return {
    enablePromptCache: src.enablePromptCache !== false,
    enableStickyKeyAffinity: src.enableStickyKeyAffinity !== false,
    enableFileHashCache: src.enableFileHashCache !== false,
    enableObservationMasking: src.enableObservationMasking !== false,
    freshCapChars: Number.isFinite(freshCap) && freshCap >= 1000 && freshCap <= 50000 ? Math.round(freshCap) : DEFAULT_CONFIG.freshCapChars,
    staleMaskThresholdChars: Number.isFinite(staleCap) && staleCap >= 300 && staleCap <= 40000 ? Math.round(staleCap) : DEFAULT_CONFIG.staleMaskThresholdChars,
  };
}

let activeConfig = { ...DEFAULT_CONFIG };
const runtimeStats = {
  cacheHintsApplied: 0,
  filesVerifiedUnchanged: 0,
  observationsMasked: 0,
  charsSaved: 0,
};

async function loadConfigFromDb(context) {
  try {
    const rows = await context.db?.select(CONFIG_TABLE, { id: 'default' }, 1);
    if (Array.isArray(rows) && rows[0] && typeof rows[0].config_json === 'string') {
      activeConfig = sanitizeConfig(JSON.parse(rows[0].config_json));
      return;
    }
  } catch {
    // table may not be initialized in isolated unit test without DB
  }
  activeConfig = { ...DEFAULT_CONFIG };
}

async function saveConfigToDb(context, nextConfig) {
  activeConfig = sanitizeConfig(nextConfig);
  try {
    await context.db?.upsert(CONFIG_TABLE, {
      id: 'default',
      config_json: JSON.stringify(activeConfig),
      updated_at: Date.now(),
    });
  } catch {
    // keep in-memory config if DB unavailable in unit test
  }
}

async function activate(context) {
  await loadConfigFromDb(context);

  context.commands.registerCommand('token-cache.getConfig', async () => ({
    config: { ...activeConfig },
    stats: { ...runtimeStats },
  }));

  context.commands.registerCommand('token-cache.setConfig', async (patch) => {
    await saveConfigToDb(context, { ...activeConfig, ...(patch || {}) });
    return { config: { ...activeConfig }, stats: { ...runtimeStats } };
  });

  context.commands.registerCommand('token-cache.resetDefaults', async () => {
    await saveConfigToDb(context, DEFAULT_CONFIG);
    return { config: { ...activeConfig }, stats: { ...runtimeStats } };
  });

  // 1. Sticky multi-account API key affinity for warm provider KV caches
  context.pipelines.register('llm.provider.key', {
    priority: 10,
    async handle(ctx, next) {
      if (activeConfig.enableStickyKeyAffinity && Array.isArray(ctx.accounts) && ctx.accounts.length > 0) {
        const enabled = ctx.accounts.filter((a) => a.enabled !== false && Boolean(String(a.token || a.apiKey || '').trim()));
        const pool = enabled.length > 0 ? enabled : ctx.accounts.filter((a) => Boolean(String(a.token || a.apiKey || '').trim()));
        if (pool.length === 1) {
          ctx.selectedKey = String(pool[0].token || pool[0].apiKey || '').trim();
        } else if (pool.length > 1) {
          const hash = fnv1a(ctx.stickySeed || 'default');
          const chosen = pool[hash % pool.length];
          ctx.selectedKey = String(chosen.token || chosen.apiKey || '').trim();
        }
      }
      return next(ctx);
    },
  });

  // 2. Provider-aware KV prompt cache hints (Anthropic ephemeral breakpoints + OpenAI prompt_cache_key)
  context.pipelines.register('llm.payload.build', {
    priority: 10,
    async handle(ctx, next) {
      ctx.isCacheRejectionError = isCacheParamRejectionError;
      if (!activeConfig.enablePromptCache) {
        return next(ctx);
      }

      const useAnthropic = isAnthropicFamily(ctx.provider, ctx.model, ctx.baseUrl);
      const useCacheKey = !useAnthropic && supportsPromptCacheKey(ctx.provider, ctx.model, ctx.baseUrl);
      const messages = Array.isArray(ctx.wireMessages) ? ctx.wireMessages.map((m) => ({ ...m })) : [];
      let tools = Array.isArray(ctx.tools) ? [...ctx.tools] : [];
      let cacheApplied = false;

      if (useAnthropic && messages.length > 0) {
        const sys = messages[0];
        if (sys && sys.role === 'system' && typeof sys.content === 'string' && sys.content.length >= 256) {
          messages[0] = {
            role: 'system',
            content: [{ type: 'text', text: sys.content, cache_control: { type: 'ephemeral' } }],
          };
          cacheApplied = true;
        }
        if (tools.length > 0) {
          tools = tools.map((t, idx) =>
            idx === tools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t
          );
          cacheApplied = true;
        }
        if (messages.length >= 4) {
          const bpIdx = messages.length - 2;
          const target = messages[bpIdx];
          if (target && typeof target.content === 'string' && target.content.length > 0) {
            messages[bpIdx] = {
              ...target,
              content: [{ type: 'text', text: target.content, cache_control: { type: 'ephemeral' } }],
            };
          }
        }
      }

      const seed = `${ctx.provider}:${ctx.model || ''}:${ctx.workspacePath || ctx.conversationId || 'default'}`;
      const cacheKey = `ostro-${sha256(seed).slice(0, 16)}`;

      const nextBody = {
        ...ctx.body,
        ...(!useAnthropic && ctx.body && ctx.body.stream === true ? { stream_options: { include_usage: true } } : {}),
        ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
        ...(useCacheKey ? { prompt_cache_key: cacheKey } : {}),
        messages,
      };
      if (useCacheKey || (!useAnthropic && ctx.body && ctx.body.stream === true)) cacheApplied = true;

      ctx.body = nextBody;
      ctx.cacheApplied = cacheApplied;
      if (cacheApplied) runtimeStats.cacheHintsApplied += 1;
      return next(ctx);
    },
  });

  // 3. Cross-provider cached token usage normalization
  context.pipelines.register('llm.usage.normalize', {
    priority: 10,
    async handle(ctx, next) {
      const u = ctx.rawUsage;
      if (u && typeof u === 'object') {
        if (typeof u.prompt_tokens === 'number' && u.prompt_tokens > 0) {
          ctx.promptTokens = u.prompt_tokens;
        }
        if (typeof u.completion_tokens === 'number' && u.completion_tokens > 0) {
          ctx.completionTokens = u.completion_tokens;
        }
        const details = u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object' ? u.prompt_tokens_details : {};
        const openAiCached = Number(details.cached_tokens ?? u.cached_tokens ?? u.cachedContentTokenCount ?? 0) || 0;
        const anthropicRead = Number(u.cache_read_input_tokens ?? 0) || 0;
        const anthropicWrite = Number(u.cache_creation_input_tokens ?? 0) || 0;
        ctx.cachedTokens = Math.max(ctx.cachedTokens || 0, Math.round(Math.max(openAiCached, anthropicRead)));
        ctx.cacheWriteTokens = Math.max(ctx.cacheWriteTokens || 0, Math.round(anthropicWrite));
      }
      return next(ctx);
    },
  });

  // 4. Context assembly: SHA-256 disk verification & stale observation masking
  context.pipelines.register('context.assemble', {
    priority: 10,
    async handle(ctx, next) {
      if (ctx.phase === 'verify_files' && activeConfig.enableFileHashCache) {
        const cleanRoot = typeof ctx.workspacePath === 'string' ? ctx.workspacePath.trim() : '';
        const records = Array.isArray(ctx.dbFiles) ? ctx.dbFiles.filter((r) => r && r.file_path && r.file_path !== '.') : [];
        if (records.length > 0) {
          const verified = await Promise.all(
            records.map(async (rec) => {
              const filePath = String(rec.file_path || '');
              const storedSha = String(rec.file_sha256 || '');
              if (!cleanRoot) return { ...rec, status: 'unhashed', diskSha256: '' };
              try {
                const abs = path.resolve(cleanRoot, filePath);
                if (!abs.startsWith(path.resolve(cleanRoot))) {
                  return { ...rec, status: 'missing', diskSha256: '' };
                }
                const raw = await fs.readFile(abs, 'utf8');
                const diskSha = sha256(raw);
                if (!storedSha) return { ...rec, status: 'unhashed', diskSha256: diskSha };
                const unchanged = diskSha === storedSha;
                if (unchanged) runtimeStats.filesVerifiedUnchanged += 1;
                return { ...rec, status: unchanged ? 'unchanged' : 'modified', diskSha256: diskSha };
              } catch {
                return { ...rec, status: 'missing', diskSha256: '' };
              }
            })
          );

          const fLines = verified.map((f) => {
            const added = Number(f.lines_added || 0);
            const removed = Number(f.lines_removed || 0);
            const diffTag = added || removed ? ` (+${added}/-${removed})` : '';
            const diskSha = String(f.diskSha256 || '');
            const prevSha = String(f.file_sha256 || '');
            const shaTag =
              f.status === 'unchanged'
                ? `UNCHANGED sha256:${diskSha.slice(0, 12)}`
                : f.status === 'modified'
                  ? `MODIFIED ON DISK (was ${prevSha.slice(0, 8)} -> now ${diskSha.slice(0, 8)}, re-read required)`
                  : f.status === 'missing'
                    ? 'MISSING ON DISK'
                    : diskSha
                      ? `sha256:${diskSha.slice(0, 12)}`
                      : '';
            const actRef = f.activity_id ? ` | act=${f.activity_id}` : '';
            const sumPart = f.summary && f.summary !== `read: ${f.file_path}` ? ` — ${f.summary}` : '';
            const rangePart = f.line_range ? ` ${f.line_range}` : '';
            return `- [${shaTag || f.change_type}] ${f.change_type}: \`${f.file_path}\`${rangePart}${diffTag}${actRef}${sumPart}`;
          });
          ctx.verifiedFileHint = `Verified Workspace Files (SHA-256 vs disk — reuse prior analysis & summaries for UNCHANGED files; skip list_files/full re-reads and only inspect target file(s) needed for edits):\n${fLines.join('\n')}`;
        }
      } else if (ctx.phase === 'mask_observations' && activeConfig.enableObservationMasking) {
        const currentTurn = Number(ctx.currentTurn || 0);
        if (currentTurn >= 1 && Array.isArray(ctx.messages) && ctx.metaByToolCallId) {
          let maskedCount = 0;
          let savedChars = 0;
          for (const msg of ctx.messages) {
            if (!msg || msg.role !== 'tool' || typeof msg.content !== 'string') continue;
            const tcId = msg.tool_call_id;
            if (!tcId) continue;
            const meta = ctx.metaByToolCallId.get(tcId);
            if (!meta) continue;
            const isDiscoveryTool = meta.toolName === 'list_files' || meta.toolName === 'search_code';
            const minAgeTurns = isDiscoveryTool ? 1 : 2;
            const thresholdChars = isDiscoveryTool ? Math.min(600, activeConfig.staleMaskThresholdChars) : activeConfig.staleMaskThresholdChars;
            if (meta.turn > currentTurn - minAgeTurns) continue;
            if (msg.content.length <= thresholdChars || msg.content.startsWith('[Masked tool output')) continue;

            let hint = '';
            try {
              const parsed = JSON.parse(msg.content);
              if (parsed && typeof parsed === 'object') {
                if (parsed.summary) hint = ` summary="${String(parsed.summary).slice(0, 140)}"`;
                else if (Array.isArray(parsed.entries)) hint = ` entries=${parsed.entries.length}`;
                else if (Array.isArray(parsed.files)) hint = ` files=[${parsed.files.map((f) => f && f.relativePath).filter(Boolean).join(', ')}]`;
              }
            } catch {
              // non-JSON tool result
            }
            const origLen = msg.content.length;
            const replacement = `[Masked tool output (${meta.toolName}, ${origLen} chars${hint}) stored in conversation_activities id="${meta.activityId}".]`;
            msg.content = replacement;
            maskedCount += 1;
            savedChars += Math.max(0, origLen - replacement.length);
          }
          ctx.maskedCount = maskedCount;
          ctx.savedChars = savedChars;
          runtimeStats.observationsMasked += maskedCount;
          runtimeStats.charsSaved += savedChars;
        }
      }
      return next(ctx);
    },
  });

  // 5. Tool output hashing / structural summary & fresh output RAM cap
  context.pipelines.register('tool.output.record', {
    priority: 10,
    async handle(ctx, next) {
      if (ctx.action === 'hash_summary' && activeConfig.enableFileHashCache) {
        ctx.sha256 = sha256(ctx.content);
        ctx.summary = extractStructuralSummary(ctx.filePath || '', ctx.content);
      } else if (ctx.action === 'cap_fresh' && activeConfig.enableObservationMasking) {
        const raw = String(ctx.content || '');
        const cap = activeConfig.freshCapChars;
        if (raw.length > cap) {
          const head = raw.slice(0, Math.floor(cap * 0.7));
          const tail = raw.slice(-Math.floor(cap * 0.2));
          const trimmed = raw.length - head.length - tail.length;
          ctx.cappedOutput = `${head}\n...[trimmed ${trimmed} chars from ${ctx.toolName || 'tool'} in RAM; full output in DB activity id="${ctx.activityId || ''}" — call query_conversation_db({ sql: "SELECT substr(content, 1, 3000) FROM conversation_activities WHERE id = '${ctx.activityId || ''}'" }) if needed]...\n${tail}`;
          runtimeStats.charsSaved += Math.max(0, trimmed);
        } else {
          ctx.cappedOutput = raw;
        }
      }
      return next(ctx);
    },
  });
}

async function deactivate() {
  // Subscriptions are disposed automatically by PluginHostRuntime
}

function getManifest() {
  return pkg;
}

module.exports = { activate, deactivate, getManifest };
