"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// extensions/plugins/token-cache-plugin/ui.tsx
var ui_exports = {};
__export(ui_exports, {
  default: () => TokenCacheSettingsPanel,
  order: () => order,
  slot: () => slot,
  title: () => title,
  viewId: () => viewId
});
module.exports = __toCommonJS(ui_exports);
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
var slot = "settings.section";
var viewId = "token-cache-settings";
var title = "Token Cache";
var order = 50;
var DEFAULTS = {
  enablePromptCache: true,
  enableStickyKeyAffinity: true,
  enableFileHashCache: true,
  enableObservationMasking: true,
  freshCapChars: 6e3,
  staleMaskThresholdChars: 4500
};
var cardStyle = {
  backgroundColor: "var(--ostro-surface, #18181c)",
  border: "1px solid var(--ostro-border, #2b2c36)",
  borderRadius: 12,
  padding: 16
};
var statBoxStyle = {
  backgroundColor: "var(--ostro-surface, #121318)",
  border: "1px solid var(--ostro-border, #262732)",
  borderRadius: 10,
  padding: "10px 12px"
};
function TokenCacheSettingsPanel() {
  const [config, setConfig] = (0, import_react.useState)(DEFAULTS);
  const [stats, setStats] = (0, import_react.useState)({
    cacheHintsApplied: 0,
    filesVerifiedUnchanged: 0,
    observationsMasked: 0,
    charsSaved: 0
  });
  const [status, setStatus] = (0, import_react.useState)("");
  const [loading, setLoading] = (0, import_react.useState)(true);
  const getApi = () => window.electron;
  const refresh = async () => {
    setLoading(true);
    try {
      const res = await getApi()?.executePluginCommand?.("token-cache.getConfig");
      if (res?.config) setConfig({ ...DEFAULTS, ...res.config });
      if (res?.stats) setStats(res.stats);
    } catch {
    } finally {
      setLoading(false);
    }
  };
  (0, import_react.useEffect)(() => {
    void refresh();
  }, []);
  const saveConfig = async (next) => {
    setConfig(next);
    setStatus("Saving...");
    try {
      const res = await getApi()?.executePluginCommand?.("token-cache.setConfig", next);
      if (res?.config) setConfig(res.config);
      if (res?.stats) setStats(res.stats);
      setStatus("Saved");
      setTimeout(() => setStatus(""), 1500);
    } catch {
      setStatus("Failed to save");
    }
  };
  const resetDefaults = async () => {
    setStatus("Resetting...");
    try {
      const res = await getApi()?.executePluginCommand?.("token-cache.resetDefaults");
      if (res?.config) setConfig(res.config);
      setStatus("Reset to defaults");
      setTimeout(() => setStatus(""), 1500);
    } catch {
      setStatus("Reset failed");
    }
  };
  const toggleRow = (key, label, desc) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "label",
    {
      style: {
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 16,
        padding: "10px 0",
        borderBottom: "1px solid var(--ostro-border, #24252e)",
        cursor: "pointer"
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 13, fontWeight: 600, color: "var(--ostro-text, #f1f5f9)" }, children: label }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 11, color: "var(--ostro-muted, #94a3b8)", marginTop: 2 }, children: desc })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "input",
          {
            type: "checkbox",
            checked: config[key],
            disabled: loading,
            onChange: (e) => void saveConfig({ ...config, [key]: e.target.checked }),
            style: { marginTop: 3, width: 16, height: 16, accentColor: "#38bdf8" }
          }
        )
      ]
    },
    key
  );
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: 16 }, "data-testid": "token-cache-settings-panel", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--ostro-border, #2a2b32)", paddingBottom: 12 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { style: { fontSize: 16, fontWeight: 600, color: "var(--ostro-text, #ffffff)", margin: 0 }, children: "Token & Prompt Cache" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { style: { fontSize: 12, color: "var(--ostro-muted, #94a3b8)", margin: "4px 0 0" }, children: [
          "Provided by official plugin ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { style: { color: "#38bdf8" }, children: "token-cache-plugin" }),
          " \u2014 optimize KV caching, SHA-256 file reuse, and multi-turn masking."
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", alignItems: "center", gap: 8 }, children: [
        status && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: 11, color: "#34d399" }, children: status }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            onClick: () => void resetDefaults(),
            style: {
              backgroundColor: "var(--ostro-elevated, #252630)",
              border: "1px solid var(--ostro-border, #353644)",
              borderRadius: 8,
              color: "var(--ostro-muted, #cbd5e1)",
              fontSize: 11,
              padding: "6px 10px",
              cursor: "pointer"
            },
            children: "Reset Defaults"
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: statBoxStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 10, color: "var(--ostro-muted, #94a3b8)", textTransform: "uppercase" }, children: "KV Cache Hints" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 18, fontWeight: 700, color: "#38bdf8", marginTop: 4 }, children: stats.cacheHintsApplied })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: statBoxStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 10, color: "var(--ostro-muted, #94a3b8)", textTransform: "uppercase" }, children: "Unchanged Files Reused" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 18, fontWeight: 700, color: "#34d399", marginTop: 4 }, children: stats.filesVerifiedUnchanged })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: statBoxStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 10, color: "var(--ostro-muted, #94a3b8)", textTransform: "uppercase" }, children: "Stale Outputs Masked" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 18, fontWeight: 700, color: "#a78bfa", marginTop: 4 }, children: stats.observationsMasked })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: statBoxStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 10, color: "var(--ostro-muted, #94a3b8)", textTransform: "uppercase" }, children: "Estimated Chars Saved" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: 18, fontWeight: 700, color: "#fbbf24", marginTop: 4 }, children: stats.charsSaved.toLocaleString() })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
      toggleRow(
        "enablePromptCache",
        "Provider KV Prompt Caching",
        "Attach Anthropic ephemeral cache_control breakpoints and OpenAI / OpenRouter prompt_cache_key hints."
      ),
      toggleRow(
        "enableStickyKeyAffinity",
        "Sticky Multi-Account Key Affinity",
        "Pin each conversation consistently to one enabled provider key (FNV-1a) so remote KV caches stay warm."
      ),
      toggleRow(
        "enableFileHashCache",
        "Workspace SHA-256 File Analysis Reuse",
        "Verify previously analyzed workspace files against disk hashes so unchanged files skip redundant re-reads."
      ),
      toggleRow(
        "enableObservationMasking",
        "Multi-Turn Observation Masking & Fresh Output Cap",
        "Mask stale tool outputs older than 2 turns and cap oversized fresh outputs in RAM while preserving full SQLite logs."
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, paddingTop: 14 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: 6 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: 11, fontWeight: 600, color: "var(--ostro-muted, #cbd5e1)" }, children: "Fresh Tool Output Cap (chars)" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              type: "number",
              min: 1e3,
              max: 5e4,
              step: 500,
              value: config.freshCapChars,
              onChange: (e) => setConfig({ ...config, freshCapChars: Number(e.target.value) || DEFAULTS.freshCapChars }),
              onBlur: () => void saveConfig(config),
              style: {
                backgroundColor: "var(--ostro-surface, #121318)",
                border: "1px solid var(--ostro-border, #303240)",
                borderRadius: 8,
                color: "var(--ostro-text, #ffffff)",
                fontSize: 12,
                padding: "6px 10px"
              }
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: 6 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: 11, fontWeight: 600, color: "var(--ostro-muted, #cbd5e1)" }, children: "Stale Mask Threshold (chars)" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              type: "number",
              min: 500,
              max: 4e4,
              step: 500,
              value: config.staleMaskThresholdChars,
              onChange: (e) => setConfig({ ...config, staleMaskThresholdChars: Number(e.target.value) || DEFAULTS.staleMaskThresholdChars }),
              onBlur: () => void saveConfig(config),
              style: {
                backgroundColor: "var(--ostro-surface, #121318)",
                border: "1px solid var(--ostro-border, #303240)",
                borderRadius: 8,
                color: "var(--ostro-text, #ffffff)",
                fontSize: 12,
                padding: "6px 10px"
              }
            }
          )
        ] })
      ] })
    ] })
  ] });
}
