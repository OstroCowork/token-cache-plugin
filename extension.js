'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const pkg = require('./package.json');
const { LlmResponseCache } = require('./src/LlmResponseCache');
const { WorkspaceShaLineCache, sha256 } = require('./src/WorkspaceShaLineCache');

const CONFIG_TABLE = 'plugin_token_cache_plugin__config';

const DEFAULT_CONFIG = Object.freeze({
  enablePromptCache: true,
  enableLlmResponseCache: true,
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
    p === 'kilo-code' ||
    p === 'omniroute' ||
    u.includes('api.openai.com') ||
    u.includes('openrouter.ai') ||
    u.includes('api.kilo.ai') ||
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
    } catch { /* fallback below */ }
  }

  const routes = [];
  const symbols = [];
  for (const ln of lines) {
    const routeMatch = ln.match(/\.(get|post|put|patch|delete|use)\(\s*['"`]([^'"`]+)['"`]/i);
    if (routeMatch && routes.length < 8) routes.push(`${routeMatch[1].toUpperCase()} ${routeMatch[2]}`);
    const symMatch = ln.match(
      /(?:export\s+(?:async\s+)?(?:function|class|const|interface|type)\s+|(?:async\s+)?function\s+|class\s+|(?:module\.exports|exports)\.)([A-Za-z0-9_$]+)/
    );
    if (symMatch && symMatch[1] && symbols.length < 8 && !symbols.includes(symMatch[1])) symbols.push(symMatch[1]);
  }
  const parts = [`${lines.length}L`];
  if (routes.length > 0) parts.push(`routes=[${routes.join(', ')}]`);
  if (symbols.length > 0) parts.push(`symbols=[${symbols.join(', ')}]`);
  if (routes.length === 0 && symbols.length === 0) parts.push(clean.replace(/\s+/g, ' ').slice(0, 140));
  return parts.join('; ').slice(0, 260);
}

function sanitizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const freshCap = Number(src.freshCapChars);
  const staleCap = Number(src.staleMaskThresholdChars);
  return {
    enablePromptCache: src.enablePromptCache !== false,
    enableLlmResponseCache: src.enableLlmResponseCache !== false,
    enableStickyKeyAffinity: src.enableStickyKeyAffinity !== false,
    enableFileHashCache: src.enableFileHashCache !== false,
    enableObservationMasking: src.enableObservationMasking !== false,
    freshCapChars: Number.isFinite(freshCap) && freshCap >= 1000 && freshCap <= 50000 ? Math.round(freshCap) : DEFAULT_CONFIG.freshCapChars,
    staleMaskThresholdChars: Number.isFinite(staleCap) && staleCap >= 300 && staleCap <= 40000 ? Math.round(staleCap) : DEFAULT_CONFIG.staleMaskThresholdChars,
  };
}

let activeConfig = { ...DEFAULT_CONFIG };
const wsCache = new WorkspaceShaLineCache();
const llmCache = new LlmResponseCache();
const runtimeStats = {
  cacheHintsApplied: 0,
  llmResponseCacheHits: 0,
  filesVerifiedUnchanged: 0,
  dbFileCacheHits: 0,
  dbLineDeltaHits: 0,
  dbDirCacheHits: 0,
  cacheInvalidations: 0,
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
  } catch { /* unit test without DB */ }
  activeConfig = { ...DEFAULT_CONFIG };
}

async function saveConfigToDb(context, nextConfig) {
  activeConfig = sanitizeConfig(nextConfig);
  try {
    await context.db?.upsert(CONFIG_TABLE, { id: 'default', config_json: JSON.stringify(activeConfig), updated_at: Date.now() });
  } catch { /* unit test without DB */ }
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

  context.events.on('ai.loop.llm.cache.store', (payload) => {
    if (activeConfig.enableLlmResponseCache && payload && typeof payload === 'object') {
      void llmCache.store(context, payload);
    }
  });

  context.pipelines.register('llm.provider.key', {
    priority: 10,
    async handle(ctx, next) {
      if (activeConfig.enableStickyKeyAffinity && Array.isArray(ctx.accounts) && ctx.accounts.length > 0) {
        const enabled = ctx.accounts.filter((a) => a.enabled !== false && Boolean(String(a.token || a.apiKey || '').trim()));
        const pool = enabled.length > 0 ? enabled : ctx.accounts.filter((a) => Boolean(String(a.token || a.apiKey || '').trim()));
        if (pool.length === 1) ctx.selectedKey = String(pool[0].token || pool[0].apiKey || '').trim();
        else if (pool.length > 1) ctx.selectedKey = String(pool[fnv1a(ctx.stickySeed || 'default') % pool.length].token || pool[0].apiKey || '').trim();
      }
      return next(ctx);
    },
  });

  context.pipelines.register('llm.payload.build', {
    priority: 10,
    async handle(ctx, next) {
      ctx.isCacheRejectionError = isCacheParamRejectionError;

      if (activeConfig.enableLlmResponseCache && ctx.readOnlyTurn) {
        const wsSha = await wsCache.getWorkspaceFingerprint(context, ctx.workspacePath);
        const llmKey = llmCache.buildKey({
          provider: ctx.provider,
          model: ctx.model,
          workspacePath: ctx.workspacePath,
          workspaceSha: wsSha,
          wireMessages: ctx.wireMessages,
          tools: ctx.tools,
        });
        ctx.llmCacheKey = llmKey;
        const cachedResp = await llmCache.lookup(context, llmKey, wsSha, runtimeStats);
        if (cachedResp) {
          ctx.cachedLlmResponse = cachedResp;
          ctx.cacheApplied = true;
          return next(ctx);
        }
      }

      if (!activeConfig.enablePromptCache) return next(ctx);

      const seed = `${ctx.provider}:${ctx.model || ''}:${ctx.workspacePath || ctx.conversationId || 'default'}`;
      const cacheKey = `ostro-${sha256(seed).slice(0, 16)}`;

      if (ctx.providerAdapter && typeof ctx.providerAdapter.applyPromptCache === 'function') {
        const decorated = ctx.providerAdapter.applyPromptCache({
          body: ctx.body,
          headers: ctx.headers || {},
          model: ctx.model,
          cacheKey,
          wireMessages: ctx.wireMessages,
          tools: ctx.tools,
          toolChoice: ctx.toolChoice,
        });
        ctx.body = decorated.body;
        if (decorated.headers) ctx.headers = decorated.headers;
        ctx.cacheApplied = Boolean(decorated.cacheApplied);
        if (ctx.cacheApplied) runtimeStats.cacheHintsApplied += 1;
        return next(ctx);
      }

      const useAnthropic = isAnthropicFamily(ctx.provider, ctx.model, ctx.baseUrl);
      const useCacheKey = supportsPromptCacheKey(ctx.provider, ctx.model, ctx.baseUrl);
      const messages = Array.isArray(ctx.wireMessages) ? ctx.wireMessages.map((m) => ({ ...m })) : [];
      let tools = Array.isArray(ctx.tools) ? [...ctx.tools] : [];
      let cacheApplied = false;

      if (useAnthropic && messages.length > 0) {
        const sys = messages[0];
        if (sys && sys.role === 'system' && typeof sys.content === 'string' && sys.content.length >= 256) {
          messages[0] = { role: 'system', content: [{ type: 'text', text: sys.content, cache_control: { type: 'ephemeral' } }] };
          cacheApplied = true;
        }
        if (tools.length > 0 && ctx.provider === 'anthropic') {
          tools = tools.map((t, idx) => (idx === tools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t));
          cacheApplied = true;
        }
        if (messages.length >= 4) {
          const bpIdx = messages.length - 2;
          const target = messages[bpIdx];
          if (target && typeof target.content === 'string' && target.content.length > 0) {
            messages[bpIdx] = { ...target, content: [{ type: 'text', text: target.content, cache_control: { type: 'ephemeral' } }] };
          }
        }
      }

      const includeStreamUsage = !(ctx.provider === 'anthropic') && ctx.body && ctx.body.stream === true;
      ctx.body = {
        ...ctx.body,
        ...(includeStreamUsage ? { stream_options: { include_usage: true } } : {}),
        ...(tools.length > 0 ? { tools, tool_choice: ctx.toolChoice || 'auto' } : {}),
        ...(useCacheKey ? { prompt_cache_key: cacheKey } : {}),
        messages,
      };
      if (useCacheKey || includeStreamUsage) cacheApplied = true;
      ctx.cacheApplied = cacheApplied;
      if (cacheApplied) runtimeStats.cacheHintsApplied += 1;
      return next(ctx);
    },
  });

  context.pipelines.register('llm.usage.normalize', {
    priority: 10,
    async handle(ctx, next) {
      const u = ctx.rawUsage;
      if (u && typeof u === 'object') {
        if (typeof u.prompt_tokens === 'number' && u.prompt_tokens > 0) ctx.promptTokens = u.prompt_tokens;
        if (typeof u.completion_tokens === 'number' && u.completion_tokens > 0) ctx.completionTokens = u.completion_tokens;
        const details = u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object' ? u.prompt_tokens_details : {};
        const openAiCached =
          Number(
            details.cached_tokens ??
              u.cached_tokens ??
              u.native_tokens_cached ??
              u.cached_content_token_count ??
              u.cachedContentTokenCount ??
              0
          ) || 0;
        const anthropicRead = Number(u.cache_read_input_tokens ?? 0) || 0;
        const anthropicWrite = Number(u.cache_creation_input_tokens ?? 0) || 0;
        ctx.cachedTokens = Math.max(ctx.cachedTokens || 0, Math.round(Math.max(openAiCached, anthropicRead)));
        ctx.cacheWriteTokens = Math.max(ctx.cacheWriteTokens || 0, Math.round(anthropicWrite));
      }
      return next(ctx);
    },
  });

  context.pipelines.register('context.assemble', {
    priority: 10,
    async handle(ctx, next) {
      if (ctx.phase === 'hydrate_workspace_cache' && activeConfig.enableFileHashCache) {
        ctx.workspaceCacheSnapshot = await wsCache.hydrateWorkspaceCache(
          context,
          ctx.workspacePath,
          Number(ctx.maxChars || 12000),
          runtimeStats
        );
      } else if (ctx.phase === 'verify_files' && activeConfig.enableFileHashCache) {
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
                if (!abs.startsWith(path.resolve(cleanRoot))) return { ...rec, status: 'missing', diskSha256: '' };
                const diskSha = sha256(await fs.readFile(abs, 'utf8'));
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
            const diffTag = Number(f.lines_added || 0) || Number(f.lines_removed || 0) ? ` (+${f.lines_added || 0}/-${f.lines_removed || 0})` : '';
            const diskSha = String(f.diskSha256 || '');
            const prevSha = String(f.file_sha256 || '');
            const shaTag = f.status === 'unchanged' ? `UNCHANGED sha256:${diskSha.slice(0, 12)}` : f.status === 'modified' ? `MODIFIED (${prevSha.slice(0, 8)}->${diskSha.slice(0, 8)})` : f.status === 'missing' ? 'MISSING' : '';
            return `- [${shaTag || f.change_type}] ${f.change_type}: \`${f.file_path}\`${f.line_range ? ` ${f.line_range}` : ''}${diffTag}`;
          });
          ctx.verifiedFileHint = `Verified Workspace Files (SHA-256 vs disk):\n${fLines.join('\n')}`;
        }
      } else if (ctx.phase === 'mask_observations' && activeConfig.enableObservationMasking) {
        const currentTurn = Number(ctx.currentTurn || 0);
        if (currentTurn >= 1 && Array.isArray(ctx.messages) && ctx.metaByToolCallId) {
          let maskedCount = 0;
          let savedChars = 0;
          for (const msg of ctx.messages) {
            if (!msg || msg.role !== 'tool' || typeof msg.content !== 'string' || !msg.tool_call_id) continue;
            const meta = ctx.metaByToolCallId.get(msg.tool_call_id);
            if (!meta) continue;
            const isDiscovery = meta.toolName === 'list_files' || meta.toolName === 'search_code';
            const minAge = isDiscovery ? 1 : 2;
            const threshold = isDiscovery ? Math.min(600, activeConfig.staleMaskThresholdChars) : activeConfig.staleMaskThresholdChars;
            if (meta.turn > currentTurn - minAge || msg.content.length <= threshold || msg.content.startsWith('[Masked tool output')) continue;
            const origLen = msg.content.length;
            msg.content = `[Masked tool output (${meta.toolName}, ${origLen} chars) stored in conversation_activities id="${meta.activityId}".]`;
            maskedCount += 1;
            savedChars += Math.max(0, origLen - msg.content.length);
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

  context.pipelines.register('tool.output.record', {
    priority: 10,
    async handle(ctx, next) {
      if (ctx.action === 'read_file_cached' && activeConfig.enableFileHashCache) {
        ctx.cachedPayload = await wsCache.readFileCached(context, ctx, runtimeStats, extractStructuralSummary);
      } else if (ctx.action === 'list_dir_cached' && activeConfig.enableFileHashCache) {
        ctx.cachedPayload = await wsCache.listDirCached(context, ctx, runtimeStats);
      } else if (ctx.action === 'invalidate_file') {
        const res = await wsCache.invalidateFile(context, ctx, runtimeStats, extractStructuralSummary);
        await llmCache.invalidateWorkspace(context, ctx.workspacePath);
        ctx.sha256 = res.sha256;
        ctx.summary = res.summary;
      } else if (ctx.action === 'hash_summary' && activeConfig.enableFileHashCache) {
        ctx.sha256 = sha256(ctx.content);
        ctx.summary = extractStructuralSummary(ctx.filePath || '', ctx.content);
      } else if (ctx.action === 'cap_fresh' && activeConfig.enableObservationMasking) {
        let raw = String(ctx.content || '');
        if (ctx.toolName === 'list_files' && raw.includes('"cached":true')) {
          try {
            const parsedDir = JSON.parse(raw);
            if (parsedDir && parsedDir.cached === true) {
              const { stdout: _omitStdout, ...compactDir } = parsedDir;
              raw = JSON.stringify(compactDir);
            }
          } catch { /* keep raw */ }
        }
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

async function deactivate() {}

function getManifest() {
  return pkg;
}

module.exports = { activate, deactivate, getManifest };
