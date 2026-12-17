import React, { useEffect, useState } from 'react';

export const slot = 'settings.section';
export const viewId = 'token-cache-settings';
export const title = 'Token Cache';
export const order = 50;

interface TokenCacheConfig {
  enablePromptCache: boolean;
  enableStickyKeyAffinity: boolean;
  enableFileHashCache: boolean;
  enableObservationMasking: boolean;
  freshCapChars: number;
  staleMaskThresholdChars: number;
}

interface TokenCacheStats {
  cacheHintsApplied: number;
  filesVerifiedUnchanged: number;
  observationsMasked: number;
  charsSaved: number;
}

interface ElectronApi {
  executePluginCommand?: (id: string, ...args: unknown[]) => Promise<{ config?: TokenCacheConfig; stats?: TokenCacheStats }>;
}

const DEFAULTS: TokenCacheConfig = {
  enablePromptCache: true,
  enableStickyKeyAffinity: true,
  enableFileHashCache: true,
  enableObservationMasking: true,
  freshCapChars: 6000,
  staleMaskThresholdChars: 4500,
};

const cardStyle: React.CSSProperties = {
  backgroundColor: 'var(--ostro-surface, #18181c)',
  border: '1px solid var(--ostro-border, #2b2c36)',
  borderRadius: 12,
  padding: 16,
};

const statBoxStyle: React.CSSProperties = {
  backgroundColor: 'var(--ostro-surface, #121318)',
  border: '1px solid var(--ostro-border, #262732)',
  borderRadius: 10,
  padding: '10px 12px',
};

export default function TokenCacheSettingsPanel(): JSX.Element {
  const [config, setConfig] = useState<TokenCacheConfig>(DEFAULTS);
  const [stats, setStats] = useState<TokenCacheStats>({
    cacheHintsApplied: 0,
    filesVerifiedUnchanged: 0,
    observationsMasked: 0,
    charsSaved: 0,
  });
  const [status, setStatus] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);

  const getApi = (): ElectronApi | undefined =>
    (window as unknown as { electron?: ElectronApi }).electron;

  const refresh = async (): Promise<void> => {
    setLoading(true);
    try {
      const res = await getApi()?.executePluginCommand?.('token-cache.getConfig');
      if (res?.config) setConfig({ ...DEFAULTS, ...res.config });
      if (res?.stats) setStats(res.stats);
    } catch {
      // keep defaults
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const saveConfig = async (next: TokenCacheConfig): Promise<void> => {
    setConfig(next);
    setStatus('Saving...');
    try {
      const res = await getApi()?.executePluginCommand?.('token-cache.setConfig', next);
      if (res?.config) setConfig(res.config);
      if (res?.stats) setStats(res.stats);
      setStatus('Saved');
      setTimeout(() => setStatus(''), 1500);
    } catch {
      setStatus('Failed to save');
    }
  };

  const resetDefaults = async (): Promise<void> => {
    setStatus('Resetting...');
    try {
      const res = await getApi()?.executePluginCommand?.('token-cache.resetDefaults');
      if (res?.config) setConfig(res.config);
      setStatus('Reset to defaults');
      setTimeout(() => setStatus(''), 1500);
    } catch {
      setStatus('Reset failed');
    }
  };

  const toggleRow = (
    key: 'enablePromptCache' | 'enableStickyKeyAffinity' | 'enableFileHashCache' | 'enableObservationMasking',
    label: string,
    desc: string
  ): JSX.Element => (
    <label
      key={key}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 16,
        padding: '10px 0',
        borderBottom: '1px solid var(--ostro-border, #24252e)',
        cursor: 'pointer',
      }}
    >
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ostro-text, #f1f5f9)' }}>{label}</div>
        <div style={{ fontSize: 11, color: 'var(--ostro-muted, #94a3b8)', marginTop: 2 }}>{desc}</div>
      </div>
      <input
        type="checkbox"
        checked={config[key]}
        disabled={loading}
        onChange={(e) => void saveConfig({ ...config, [key]: e.target.checked })}
        style={{ marginTop: 3, width: 16, height: 16, accentColor: '#38bdf8' }}
      />
    </label>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="token-cache-settings-panel">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ostro-border, #2a2b32)', paddingBottom: 12 }}>
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 600, color: 'var(--ostro-text, #ffffff)', margin: 0 }}>Token &amp; Prompt Cache</h3>
          <p style={{ fontSize: 12, color: 'var(--ostro-muted, #94a3b8)', margin: '4px 0 0' }}>
            Provided by official plugin <code style={{ color: '#38bdf8' }}>token-cache-plugin</code> — optimize KV caching, SHA-256 file reuse, and multi-turn masking.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {status && <span style={{ fontSize: 11, color: '#34d399' }}>{status}</span>}
          <button
            type="button"
            onClick={() => void resetDefaults()}
            style={{
              backgroundColor: 'var(--ostro-elevated, #252630)',
              border: '1px solid var(--ostro-border, #353644)',
              borderRadius: 8,
              color: 'var(--ostro-muted, #cbd5e1)',
              fontSize: 11,
              padding: '6px 10px',
              cursor: 'pointer',
            }}
          >
            Reset Defaults
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
        <div style={statBoxStyle}>
          <div style={{ fontSize: 10, color: 'var(--ostro-muted, #94a3b8)', textTransform: 'uppercase' }}>KV Cache Hints</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#38bdf8', marginTop: 4 }}>{stats.cacheHintsApplied}</div>
        </div>
        <div style={statBoxStyle}>
          <div style={{ fontSize: 10, color: 'var(--ostro-muted, #94a3b8)', textTransform: 'uppercase' }}>Unchanged Files Reused</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#34d399', marginTop: 4 }}>{stats.filesVerifiedUnchanged}</div>
        </div>
        <div style={statBoxStyle}>
          <div style={{ fontSize: 10, color: 'var(--ostro-muted, #94a3b8)', textTransform: 'uppercase' }}>Stale Outputs Masked</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#a78bfa', marginTop: 4 }}>{stats.observationsMasked}</div>
        </div>
        <div style={statBoxStyle}>
          <div style={{ fontSize: 10, color: 'var(--ostro-muted, #94a3b8)', textTransform: 'uppercase' }}>Estimated Chars Saved</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#fbbf24', marginTop: 4 }}>{stats.charsSaved.toLocaleString()}</div>
        </div>
      </div>

      <div style={cardStyle}>
        {toggleRow(
          'enablePromptCache',
          'Provider KV Prompt Caching',
          'Attach Anthropic ephemeral cache_control breakpoints and OpenAI / OpenRouter prompt_cache_key hints.'
        )}
        {toggleRow(
          'enableStickyKeyAffinity',
          'Sticky Multi-Account Key Affinity',
          'Pin each conversation consistently to one enabled provider key (FNV-1a) so remote KV caches stay warm.'
        )}
        {toggleRow(
          'enableFileHashCache',
          'Workspace SHA-256 File Analysis Reuse',
          'Verify previously analyzed workspace files against disk hashes so unchanged files skip redundant re-reads.'
        )}
        {toggleRow(
          'enableObservationMasking',
          'Multi-Turn Observation Masking & Fresh Output Cap',
          'Mask stale tool outputs older than 2 turns and cap oversized fresh outputs in RAM while preserving full SQLite logs.'
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, paddingTop: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ostro-muted, #cbd5e1)' }}>Fresh Tool Output Cap (chars)</span>
            <input
              type="number"
              min={1000}
              max={50000}
              step={500}
              value={config.freshCapChars}
              onChange={(e) => setConfig({ ...config, freshCapChars: Number(e.target.value) || DEFAULTS.freshCapChars })}
              onBlur={() => void saveConfig(config)}
              style={{
                backgroundColor: 'var(--ostro-surface, #121318)',
                border: '1px solid var(--ostro-border, #303240)',
                borderRadius: 8,
                color: 'var(--ostro-text, #ffffff)',
                fontSize: 12,
                padding: '6px 10px',
              }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ostro-muted, #cbd5e1)' }}>Stale Mask Threshold (chars)</span>
            <input
              type="number"
              min={500}
              max={40000}
              step={500}
              value={config.staleMaskThresholdChars}
              onChange={(e) => setConfig({ ...config, staleMaskThresholdChars: Number(e.target.value) || DEFAULTS.staleMaskThresholdChars })}
              onBlur={() => void saveConfig(config)}
              style={{
                backgroundColor: 'var(--ostro-surface, #121318)',
                border: '1px solid var(--ostro-border, #303240)',
                borderRadius: 8,
                color: 'var(--ostro-text, #ffffff)',
                fontSize: 12,
                padding: '6px 10px',
              }}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
