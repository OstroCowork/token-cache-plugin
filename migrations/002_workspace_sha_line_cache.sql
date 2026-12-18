-- @up
CREATE TABLE IF NOT EXISTS plugin_token_cache_plugin__file_cache (
  id TEXT PRIMARY KEY,
  workspace_path TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL DEFAULT '',
  total_lines INTEGER NOT NULL DEFAULT 0,
  ranges_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  cached_content TEXT NOT NULL DEFAULT '',
  analyzed_by TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plugin_token_cache_plugin__fc_ws
  ON plugin_token_cache_plugin__file_cache(workspace_path, updated_at DESC);

CREATE TABLE IF NOT EXISTS plugin_token_cache_plugin__dir_cache (
  id TEXT PRIMARY KEY,
  workspace_path TEXT NOT NULL DEFAULT '',
  dir_path TEXT NOT NULL DEFAULT '',
  max_depth INTEGER NOT NULL DEFAULT 3,
  dir_sha256 TEXT NOT NULL DEFAULT '',
  entries_json TEXT NOT NULL DEFAULT '[]',
  explored_by TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plugin_token_cache_plugin__dc_ws
  ON plugin_token_cache_plugin__dir_cache(workspace_path, updated_at DESC);

-- @down
DROP INDEX IF EXISTS idx_plugin_token_cache_plugin__dc_ws;
DROP TABLE IF EXISTS plugin_token_cache_plugin__dir_cache;
DROP INDEX IF EXISTS idx_plugin_token_cache_plugin__fc_ws;
DROP TABLE IF EXISTS plugin_token_cache_plugin__file_cache;
