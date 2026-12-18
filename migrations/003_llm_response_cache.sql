-- @up
CREATE TABLE IF NOT EXISTS plugin_token_cache_plugin__llm_cache (
  cache_key TEXT PRIMARY KEY,
  workspace_path TEXT NOT NULL DEFAULT '',
  workspace_sha TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  content TEXT NOT NULL,
  reasoning TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_token_cache_plugin__llm_ws
  ON plugin_token_cache_plugin__llm_cache (workspace_path);

-- @down
DROP TABLE IF EXISTS plugin_token_cache_plugin__llm_cache;
