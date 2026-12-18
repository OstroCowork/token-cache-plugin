'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  normalizeIntervals,
  subtractIntervals,
  formatIntervals,
  parseRangesJson,
} = require('./intervalMath');

const FILE_CACHE_TABLE = 'plugin_token_cache_plugin__file_cache';
const DIR_CACHE_TABLE = 'plugin_token_cache_plugin__dir_cache';
const SINGLE_CACHED_FILE_CAP = 4800;

function sha256(content) {
  return crypto.createHash('sha256').update(String(content || ''), 'utf8').digest('hex');
}

function normWorkspace(ws) {
  return ws ? path.resolve(String(ws).trim()) : '';
}

function normRelPath(rel) {
  const clean = String(rel || '').trim().replace(/^\.\/+/, '').replace(/\\/g, '/');
  return clean || '.';
}

class WorkspaceShaLineCache {
  constructor() {
    this.memFiles = new Map();
    this.memDirs = new Map();
    this.hydratedRanges = new Map();
    this.agentDeliveredRanges = new Map();
  }

  clearDeliveredForId(id) {
    for (const k of this.hydratedRanges.keys()) {
      if (k.startsWith(`${id}::`)) this.hydratedRanges.delete(k);
    }
    for (const k of this.agentDeliveredRanges.keys()) {
      if (k.includes(`::${id}::`)) this.agentDeliveredRanges.delete(k);
    }
  }

  workerKey(ctx) {
    const reqPart = String(ctx.requestId || ctx.conversationId || 'req');
    const lanePart = String(ctx.laneId || ctx.agentName || 'Agent');
    return `${reqPart}::${lanePart}`;
  }

  recordAgentDelivered(ctx, id, sha, interval) {
    const key = `${this.workerKey(ctx)}::${id}::${sha}`;
    const prev = this.agentDeliveredRanges.get(key) || [];
    this.agentDeliveredRanges.set(key, normalizeIntervals([...prev, interval]));
  }

  isAlreadyInAgentContext(ctx, id, sha, reqStart, reqEnd) {
    const hyd = this.hydratedRanges.get(`${id}::${sha}`) || [];
    const deliv = this.agentDeliveredRanges.get(`${this.workerKey(ctx)}::${id}::${sha}`) || [];
    const combined = normalizeIntervals([...hyd, ...deliv]);
    return subtractIntervals(reqStart, reqEnd, combined).length === 0;
  }

  async getWorkspaceFingerprint(context, wsRaw) {
    const ws = normWorkspace(wsRaw);
    if (!ws) return '';
    let rows = [];
    try {
      rows = (await context.db?.select(FILE_CACHE_TABLE, { workspace_path: ws }, 60)) || [];
    } catch {
      rows = Array.from(this.memFiles.values()).filter((r) => r.workspace_path === ws);
    }
    if (!Array.isArray(rows) || rows.length === 0) return '';
    const sig = rows
      .map((r) => `${r.file_path}:${r.sha256}`)
      .sort()
      .join('|');
    return sha256(sig).slice(0, 16);
  }

  async getFileRow(context, id) {
    if (this.memFiles.has(id)) return this.memFiles.get(id);
    try {
      const rows = await context.db?.select(FILE_CACHE_TABLE, { id }, 1);
      if (Array.isArray(rows) && rows[0]) {
        this.memFiles.set(id, rows[0]);
        return rows[0];
      }
    } catch { /* isolated test fallback */ }
    return null;
  }

  async putFileRow(context, row) {
    this.memFiles.set(row.id, row);
    try {
      await context.db?.upsert(FILE_CACHE_TABLE, row);
    } catch { /* isolated test fallback */ }
  }

  async deleteFileRow(context, id) {
    this.memFiles.delete(id);
    this.clearDeliveredForId(id);
    try {
      await context.db?.delete(FILE_CACHE_TABLE, { id });
    } catch { /* isolated test fallback */ }
  }

  async getDirRow(context, id) {
    if (this.memDirs.has(id)) return this.memDirs.get(id);
    try {
      const rows = await context.db?.select(DIR_CACHE_TABLE, { id }, 1);
      if (Array.isArray(rows) && rows[0]) {
        this.memDirs.set(id, rows[0]);
        return rows[0];
      }
    } catch { /* isolated test fallback */ }
    return null;
  }

  async putDirRow(context, row) {
    this.memDirs.set(row.id, row);
    try {
      await context.db?.upsert(DIR_CACHE_TABLE, row);
    } catch { /* isolated test fallback */ }
  }

  async invalidateWorkspaceDirs(context, ws) {
    for (const [k, v] of this.memDirs.entries()) {
      if (v.workspace_path === ws) this.memDirs.delete(k);
    }
    try {
      await context.db?.delete(DIR_CACHE_TABLE, { workspace_path: ws });
    } catch { /* isolated test fallback */ }
  }

  async readFileCached(context, ctx, stats, summarizeFn) {
    const ws = normWorkspace(ctx.workspacePath);
    const rel = normRelPath(ctx.filePath);
    const raw = String(ctx.content || '');
    const diskSha = sha256(raw);
    const summary = summarizeFn(rel, raw);
    const lines = raw.split('\n');
    const totalLines = lines.length;
    const reqStart = Math.max(1, Number(ctx.startLine ?? 1));
    const reqEnd = Math.min(totalLines, Number(ctx.endLine ?? Math.min(totalLines, reqStart + 250)));
    const maxPreview = Number(ctx.maxPreviewChars || 14000);
    const id = `${ws}::${rel}`;
    const existing = ws ? await this.getFileRow(context, id) : null;

    if (existing && existing.sha256 && existing.sha256 !== diskSha) {
      stats.cacheInvalidations += 1;
      await this.deleteFileRow(context, id);
    } else if (existing && existing.sha256 === diskSha) {
      const covered = parseRangesJson(existing.ranges_json);
      const uncovered = subtractIntervals(reqStart, reqEnd, covered);
      if (uncovered.length === 0) {
        stats.dbFileCacheHits += 1;
        const sliceText = lines.slice(reqStart - 1, reqEnd).join('\n').slice(0, maxPreview);
        const alreadyInCtx = this.isAlreadyInAgentContext(ctx, id, diskSha, reqStart, reqEnd);
        if (alreadyInCtx) {
          stats.charsSaved += sliceText.length;
          return {
            ok: true,
            unchanged: true,
            cached: true,
            cacheMode: 'hit',
            sha256: diskSha,
            summary: existing.summary || summary,
            totalLines,
            range: `${reqStart}-${reqEnd}`,
            cachedRange: formatIntervals(covered),
            analyzedBy: existing.analyzed_by || '',
            note: `DB SHA-256 cache hit (#Line ${reqStart}-${reqEnd} unchanged; already in your context above${existing.analyzed_by ? ` from ${existing.analyzed_by}` : ''} — do NOT call read_file on "${rel}" again).`,
          };
        }
        this.recordAgentDelivered(ctx, id, diskSha, [reqStart, reqEnd]);
        return {
          ok: true,
          cached: true,
          cacheMode: 'hit',
          sha256: diskSha,
          summary: existing.summary || summary,
          totalLines,
          range: `${reqStart}-${reqEnd}`,
          cachedRange: formatIntervals(covered),
          analyzedBy: existing.analyzed_by || '',
          note: `Served #Line ${reqStart}-${reqEnd} from DB SHA-256 cache (analyzed${existing.analyzed_by ? ` by ${existing.analyzed_by}` : ''}).`,
          content: sliceText,
        };
      }

      // Same SHA-256, different/wider line range -> return ONLY uncovered extra lines!
      const extraChunks = uncovered.map(([s, e]) => {
        const body = lines.slice(s - 1, e).join('\n');
        return uncovered.length > 1 ? `// #Line ${s}-${e}\n${body}` : body;
      });
      const extraContent = extraChunks.join('\n...\n').slice(0, maxPreview);
      const mergedRanges = normalizeIntervals([...covered, [reqStart, reqEnd]]);
      const fullEnd = mergedRanges[mergedRanges.length - 1]?.[1] || reqEnd;
      const mergedPreview = lines.slice(0, Math.min(totalLines, fullEnd)).join('\n').slice(0, SINGLE_CACHED_FILE_CAP);
      await this.putFileRow(context, {
        ...existing,
        total_lines: totalLines,
        ranges_json: JSON.stringify(mergedRanges),
        summary,
        cached_content: mergedPreview,
        updated_at: Date.now(),
      });
      stats.dbLineDeltaHits += 1;
      this.recordAgentDelivered(ctx, id, diskSha, [reqStart, reqEnd]);
      return {
        ok: true,
        cached: true,
        cacheMode: 'delta',
        sha256: diskSha,
        summary,
        totalLines,
        requestedRange: `${reqStart}-${reqEnd}`,
        cachedRange: formatIntervals(covered),
        range: formatIntervals(uncovered),
        analyzedBy: existing.analyzed_by || '',
        note: `DB SHA-256 cache hit for #Line ${formatIntervals(covered)}; returning extra uncovered #Line ${formatIntervals(uncovered)} only.`,
        content: extraContent,
      };
    }

    const freshSlice = lines.slice(reqStart - 1, reqEnd).join('\n').slice(0, maxPreview);
    if (ws) {
      await this.putFileRow(context, {
        id,
        workspace_path: ws,
        file_path: rel,
        sha256: diskSha,
        total_lines: totalLines,
        ranges_json: JSON.stringify([[reqStart, reqEnd]]),
        summary,
        cached_content: freshSlice.slice(0, SINGLE_CACHED_FILE_CAP),
        analyzed_by: String(ctx.agentName || 'Agent'),
        updated_at: Date.now(),
      });
      this.recordAgentDelivered(ctx, id, diskSha, [reqStart, reqEnd]);
    }
    return {
      ok: true,
      cached: false,
      cacheMode: 'fresh',
      sha256: diskSha,
      summary,
      totalLines,
      range: `${reqStart}-${reqEnd}`,
      content: freshSlice,
    };
  }

  async listDirCached(context, ctx, stats) {
    const ws = normWorkspace(ctx.workspacePath);
    const relDir = normRelPath(ctx.filePath);
    const maxDepth = Number(ctx.maxDepth || 3);
    const statList = Array.isArray(ctx.dirEntries) ? ctx.dirEntries : [];
    const entries = statList.map((e) => e.path);
    const fingerprint = statList.map((e) => `${e.path}:${e.mtimeMs}:${e.size}`).sort().join('|');
    const dirSha = sha256(fingerprint);
    const id = `${ws}::${relDir}::${maxDepth}`;
    const existing = ws ? await this.getDirRow(context, id) : null;

    if (existing && existing.dir_sha256 === dirSha) {
      stats.dbDirCacheHits += 1;
      stats.charsSaved += JSON.stringify(entries).length;
      return {
        ok: true,
        unchanged: true,
        cached: true,
        cacheMode: 'hit',
        dirSha256: dirSha,
        entryCount: entries.length,
        exploredBy: existing.explored_by || '',
        note: `DB SHA-256 directory cache hit ("${relDir}" unchanged, ${entries.length} entries${existing.explored_by ? ` explored by ${existing.explored_by}` : ''}; reuse <db_workspace_cache>).`,
      };
    }

    if (ws) {
      await this.putDirRow(context, {
        id,
        workspace_path: ws,
        dir_path: relDir,
        max_depth: maxDepth,
        dir_sha256: dirSha,
        entries_json: JSON.stringify(entries),
        explored_by: String(ctx.agentName || 'Agent'),
        updated_at: Date.now(),
      });
    }
    return { ok: true, cached: false, cacheMode: 'fresh', dirSha256: dirSha, entries };
  }

  async invalidateFile(context, ctx, stats, summarizeFn) {
    const ws = normWorkspace(ctx.workspacePath);
    const rel = normRelPath(ctx.filePath);
    const raw = String(ctx.content || '');
    const nextSha = sha256(raw);
    const summary = summarizeFn(rel, raw);
    if (ws) {
      await this.deleteFileRow(context, `${ws}::${rel}`);
      if (ctx.isNewFile) {
        await this.invalidateWorkspaceDirs(context, ws);
      }
      stats.cacheInvalidations += 1;
    }
    return { sha256: nextSha, summary };
  }

  async hydrateWorkspaceCache(context, wsRaw, maxChars, stats) {
    const ws = normWorkspace(wsRaw);
    if (!ws || maxChars <= 0) return '';
    let dbFiles = [];
    let dbDirs = [];
    try {
      dbFiles = (await context.db?.select(FILE_CACHE_TABLE, { workspace_path: ws }, 60)) || [];
      dbDirs = (await context.db?.select(DIR_CACHE_TABLE, { workspace_path: ws }, 20)) || [];
    } catch {
      dbFiles = Array.from(this.memFiles.values()).filter((r) => r.workspace_path === ws);
      dbDirs = Array.from(this.memDirs.values()).filter((r) => r.workspace_path === ws);
    }
    if (dbFiles.length === 0 && dbDirs.length === 0) return '';

    const parts = [];
    let used = 0;

    for (const d of dbDirs.slice(0, 8)) {
      let list = [];
      try { list = JSON.parse(d.entries_json || '[]'); } catch { list = []; }
      if (list.length === 0) continue;
      const line = `Explored "${d.dir_path}" [sha256:${String(d.dir_sha256 || '').slice(0, 10)}]: ${list.join(', ')}`;
      if (used + line.length <= maxChars) {
        parts.push(line);
        used += line.length;
      }
    }

    const validFiles = [];
    for (const row of dbFiles) {
      this.memFiles.set(row.id, row);
      const abs = path.resolve(ws, String(row.file_path || ''));
      if (!abs.startsWith(ws)) continue;
      try {
        const diskRaw = await fs.readFile(abs, 'utf8');
        const diskSha = sha256(diskRaw);
        if (diskSha !== row.sha256) {
          await this.deleteFileRow(context, row.id);
          stats.cacheInvalidations += 1;
          continue;
        }
        validFiles.push(row);
      } catch {
        await this.deleteFileRow(context, row.id);
        stats.cacheInvalidations += 1;
      }
    }

    validFiles.sort((a, b) => Number(b.updated_at || 0) - Number(a.updated_at || 0));
    const fileSections = [];
    for (const f of validFiles) {
      const parsedIntervals = parseRangesJson(f.ranges_json);
      const rangeText = formatIntervals(parsedIntervals) || `1-${f.total_lines}`;
      const header = `### ${f.file_path} [#Line ${rangeText} of ${f.total_lines} · sha256:${String(f.sha256).slice(0, 10)}]`;
      const body = String(f.cached_content || '');
      if (body && used + header.length + body.length + 20 <= maxChars) {
        const block = `${header}\n\`\`\`\n${body}\n\`\`\``;
        fileSections.push(block);
        used += block.length;
        const bodyLines = body.split('\n').length;
        const embeddedEnd = Math.min(Number(f.total_lines || bodyLines), bodyLines);
        const embeddedIntervals = parsedIntervals.length > 0 && body.length < SINGLE_CACHED_FILE_CAP
          ? parsedIntervals
          : [[1, embeddedEnd]];
        this.hydratedRanges.set(`${f.id}::${f.sha256}`, embeddedIntervals);
      } else {
        const compactLine = `- ${f.file_path} [#Line ${rangeText} · sha256:${String(f.sha256).slice(0, 10)}]: ${f.summary}`;
        if (used + compactLine.length <= maxChars) {
          fileSections.push(compactLine);
          used += compactLine.length;
        }
      }
    }

    if (fileSections.length > 0) {
      parts.push(
        `DB SHA-256 Cached File Analyses (DO NOT re-explore or re-read identical #Line ranges; request only extra uncovered line numbers or edited files):\n${fileSections.join('\n\n')}`
      );
    }
    return parts.length > 0 ? `<db_workspace_cache>\n${parts.join('\n\n')}\n</db_workspace_cache>` : '';
  }
}

module.exports = { WorkspaceShaLineCache, sha256 };
