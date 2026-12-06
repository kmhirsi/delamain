# Listing the models of `agy`

Checked on Windows, `agy` run with `AGY_CLI_DISABLE_AUTO_UPDATE=true`.

## Command

`agy models` lists the available models. It has no flags besides `-h`/`--help`; `--json` is refused (`flags provided but not defined: -json`), so there is no machine-readable output.

The output is a `Fetching available models...` line, then one line per model: the ID, a tab, a display name. The ID carries the effort as its last part. A parser skips lines without a tab.

```text
Fetching available models...
gemini-4-neon-high	Gemini 4 Neon (High)
gemini-4-neon-xhigh	Gemini 4 Neon (XHigh)
gemini-4-neon-medium	Gemini 4 Neon (Medium)
gemini-4-neon-low	Gemini 4 Neon (Low)
gemini-4-carbon-medium	Gemini 4 Carbon (Medium)
gemini-4-carbon-high	Gemini 4 Carbon (High)
gemini-4-carbon-low	Gemini 4 Carbon (Low)
gemini-4-hydrogen-high	Gemini 4 Hydrogen (High)
gemini-4-hydrogen-xhigh	Gemini 4 Hydrogen (XHigh)
gemini-4-hydrogen-medium	Gemini 4 Hydrogen (Medium)
gemini-4-hydrogen-low	Gemini 4 Hydrogen (Low)
gemini-pro-orchestrator-neon	Orchestrator (Neon)
gemini-pro-orchestrator	Orchestrator (Carbon)
gemini-pro-orchestrator-argon	Orchestrator (Argon)
claude-opus-5-5-low	Claude Opus 5.5 (Low)
claude-opus-5-5-medium	Claude Opus 5.5 (Medium)
claude-opus-5-5-high	Claude Opus 5.5 (High)
claude-sonnet-5-5-low	Claude Sonnet 5.5 (Low)
claude-sonnet-5-5-medium	Claude Sonnet 5.5 (Medium)
claude-sonnet-5-5-high	Claude Sonnet 5.5 (High)
```

## Cost and time

- It took about 8 s, because it fetches the list from the service.
- It starts no model turn, so it costs no tokens.
- It ran while signed in. Whether it works signed out was not tried.

## Against `MODEL_MAP`

`MODEL_MAP` in `providers/antigravity.mjs` holds `gemini-4-hydrogen`, `gemini-4-neon` and `gemini-4-carbon`. None of these is a listed ID: the list has only the effort forms (`gemini-4-neon-high`, ...). `MAX_EFFORT` there says `xhigh` for hydrogen and neon, and `high` for carbon. The list agrees for hydrogen and neon (`xhigh` listed) and for carbon (`high` is its highest). So a mapped ID matches the list once its base is compared with the listed IDs minus the effort suffix.

The list also holds Claude models (`claude-opus-5-5-*`, `claude-sonnet-5-5-*`) and the orchestrator models (`gemini-pro-orchestrator*`), which `MODEL_MAP` does not map.
