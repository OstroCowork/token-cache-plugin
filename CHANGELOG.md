# Changelog

## 1.0.0
- Initial baseline release of `token-cache-plugin` with 5 LLM/context pipelines (`llm.provider.key`, `llm.payload.build`, `llm.usage.normalize`, `context.assemble`, `tool.output.record`), FNV-1a sticky API key affinity, Anthropic & OpenAI/OpenRouter KV prompt cache hints, SHA-256 disk file verification, multi-turn observation masking, SQLite config persistence (`001_token_cache_config.sql`), and Settings UI (`token-cache-settings`).
