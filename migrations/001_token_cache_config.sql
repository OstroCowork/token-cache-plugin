-- @up
CREATE TABLE IF NOT EXISTS plugin_token_cache_plugin__config (
  id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- @down
DROP TABLE IF EXISTS plugin_token_cache_plugin__config;
