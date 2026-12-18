'use strict';

const crypto = require('node:crypto');
const path = require('node:path');

const LLM_CACHE_TABLE = 'plugin_token_cache_plugin__llm_cache';
const TTL_MS = 30 * 60 * 1000;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function normWs(ws) {
  return ws ? path.resolve(String(ws).trim()) : '';
}

class LlmResponseCache {
  constructor() {
    this.mem = new Map();
    this.pendingMeta = new Map();
  }

  buildKey({ provider, model, workspacePath, workspaceSha, wireMessages, tools }) {
    const ws = normWs(workspacePath);
    const toolNames = Array.isArray(tools)
      ? tools.map((t) => (t && t.function ? t.function.name : t && t.name ? t.name : '')).filter(Boolean)
      : [];
    const normalizedMsgs = Array.isArray(wireMessages)
      ? wireMessages.map((m) => ({
          role: m && m.role ? String(m.role) : '',
          content: typeof (m && m.content) === 'string' ? m.content : JSON.stringify((m && m.content) || ''),
          tool_call_id: m && m.tool_call_id ? String(m.tool_call_id) : undefined,
        }))
      : [];
    const rawKey = JSON.stringify({
      p: String(provider || ''),
      m: String(model || ''),
      ws,
      wsha: String(workspaceSha || ''),
      t: toolNames,
      msgs: normalizedMsgs,
    });
    const key = `llm-${sha256(rawKey).slice(0, 32)}`;
    this.pendingMeta.set(key, { workspace_path: ws, workspace_sha: String(workspaceSha || '') });
    if (this.pendingMeta.size > 200) {
      const first = this.pendingMeta.keys().next().value;
      if (first) this.pendingMeta.delete(first);
    }
    return key;
  }

  async lookup(context, cacheKey, expectedWorkspaceSha, stats) {
    let row = this.mem.get(cacheKey) || null;
    if (!row) {
      try {
        const rows = await context.db?.select(LLM_CACHE_TABLE, { cache_key: cacheKey }, 1);
        if (Array.isArray(rows) && rows[0]) {
          row = rows[0];
          this.mem.set(cacheKey, row);
        }
      } catch { /* standalone fallback */ }
    }
    if (!row) return null;
    const age = Date.now() - Number(row.created_at || 0);
    if (age > TTL_MS || (expectedWorkspaceSha && row.workspace_sha && row.workspace_sha !== expectedWorkspaceSha)) {
      await this.evictKey(context, cacheKey);
      return null;
    }
    stats.llmResponseCacheHits = (stats.llmResponseCacheHits || 0) + 1;
    const pTok = Math.max(1, Number(row.prompt_tokens || Math.ceil(String(row.content || '').length / 4)));
    stats.charsSaved += String(row.content || '').length;
    return {
      id: `cached-${cacheKey}`,
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: String(row.content || ''),
            ...(row.reasoning ? { reasoning_content: String(row.reasoning) } : {}),
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: pTok,
        completion_tokens: 0,
        cached_tokens: pTok,
        prompt_tokens_details: { cached_tokens: pTok },
      },
    };
  }

  async store(context, payload) {
    if (!payload || !payload.cacheKey || !payload.content) return;
    const meta = this.pendingMeta.get(payload.cacheKey) || {};
    const ws = meta.workspace_path !== undefined ? meta.workspace_path : normWs(payload.workspacePath);
    const row = {
      cache_key: String(payload.cacheKey),
      workspace_path: ws,
      workspace_sha: String(meta.workspace_sha || payload.workspaceSha || ''),
      provider: String(payload.provider || ''),
      model: String(payload.model || ''),
      content: String(payload.content || '').slice(0, 24000),
      reasoning: String(payload.reasoning || '').slice(0, 8000),
      prompt_tokens: Math.max(0, Math.round(Number(payload.promptTokens || 0))),
      completion_tokens: Math.max(0, Math.round(Number(payload.completionTokens || 0))),
      created_at: Date.now(),
    };
    this.mem.set(row.cache_key, row);
    try {
      await context.db?.upsert(LLM_CACHE_TABLE, row);
    } catch { /* standalone fallback */ }
  }

  async evictKey(context, cacheKey) {
    this.mem.delete(cacheKey);
    try {
      await context.db?.delete(LLM_CACHE_TABLE, { cache_key: cacheKey });
    } catch { /* standalone fallback */ }
  }

  async invalidateWorkspace(context, workspacePath) {
    const ws = normWs(workspacePath);
    if (!ws) return;
    for (const [k, v] of this.mem.entries()) {
      if (v.workspace_path === ws) this.mem.delete(k);
    }
    try {
      await context.db?.delete(LLM_CACHE_TABLE, { workspace_path: ws });
    } catch { /* standalone fallback */ }
  }
}

module.exports = { LlmResponseCache };
