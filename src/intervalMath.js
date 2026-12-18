'use strict';

/**
 * Pure 1-based inclusive line-interval algebra for SHA-256 validated file analysis caching.
 */

function normalizeIntervals(rawRanges) {
  if (!Array.isArray(rawRanges) || rawRanges.length === 0) return [];
  const valid = rawRanges
    .map((pair) => {
      if (!Array.isArray(pair) || pair.length < 2) return null;
      const s = Math.max(1, Math.floor(Number(pair[0])));
      const e = Math.max(s, Math.floor(Number(pair[1])));
      return Number.isFinite(s) && Number.isFinite(e) ? [s, e] : null;
    })
    .filter(Boolean)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  if (valid.length === 0) return [];
  const merged = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1];
    const cur = valid[i];
    if (cur[0] <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

function subtractIntervals(reqStart, reqEnd, coveredIntervals) {
  const s = Math.max(1, Math.floor(Number(reqStart)));
  const e = Math.max(s, Math.floor(Number(reqEnd)));
  const covered = normalizeIntervals(coveredIntervals);
  if (covered.length === 0) return [[s, e]];

  const uncovered = [];
  let cursor = s;
  for (const [cs, ce] of covered) {
    if (ce < cursor) continue;
    if (cs > e) break;
    if (cs > cursor) {
      uncovered.push([cursor, Math.min(e, cs - 1)]);
    }
    cursor = Math.max(cursor, ce + 1);
    if (cursor > e) break;
  }
  if (cursor <= e) {
    uncovered.push([cursor, e]);
  }
  return uncovered;
}

function formatIntervals(intervals) {
  const clean = normalizeIntervals(intervals);
  if (clean.length === 0) return '';
  return clean.map(([s, e]) => `${s}-${e}`).join(', ');
}

function parseRangesJson(raw) {
  if (!raw || typeof raw !== 'string') return [];
  try {
    return normalizeIntervals(JSON.parse(raw));
  } catch {
    return [];
  }
}

module.exports = {
  normalizeIntervals,
  subtractIntervals,
  formatIntervals,
  parseRangesJson,
};
