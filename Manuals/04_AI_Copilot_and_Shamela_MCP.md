# AI Copilot & Shamela MCP Reference (Optional / Experimental)

> Technical reference for configuring local or cloud AI providers inside **AlJami**, handling `<think>` reasoning stalls cleanly, and notes on the optional **Shamela MCP** integration.

---

## 1. AI Copilot Architecture (`src-tauri/src/routes/ai.rs`)

- **Disabled by Default:** AI features stay completely inactive unless enabled inside Settings -> **المساعد الذكي (AI)**.
- **Zero-Data-Loss Guard (`AiSafetyBar.tsx`):** Before any AI edit or insertion modifies a Masala, an automatic disk backup snapshot is taken so the user can always accept or revert with one click.
- **Zero Hardcoded Model Names:** Models are fetched dynamically from your running provider (`/v1/models`, Ollama `/api/tags`, or Gemini models API). Embedding models are filtered out automatically.

---

## 2. Supported Providers

1. **LM Studio (Local OpenAI-compatible Server):** Default `http://127.0.0.1:1234`.
2. **Ollama:** Local daemon (`http://127.0.0.1:11434`).
3. **Google Gemini API:** Requires user-provided API key stored locally inside `aljami.db`.

---

## 3. Timeouts & Reasoning (`<think>`) Blocks

Large local GGUF models or reasoning models often spend 20–90+ seconds generating internal reasoning tokens before emitting visible Arabic output:
- **WinHTTP Streaming Timeouts ([`src-tauri/src/routes/ai.rs`](../src-tauri/src/routes/ai.rs)):**
  - Model probe / connection checks: `6s` connect / `15s` request.
  - Chat / streaming generation: `15s` connect / up to `600s` overall stream timeout, with `15s` keepalive heartbeats so the UI does not falsely drop long generations.
- **`<think>` Filter (`think_splitter`):** Automatically separates streamed `<think>...</think>` reasoning chunks (even when tags split across SSE chunks) from the clean final output.
- **Common Error Diagnostics (`classifyAiErrorArabic`):** Surface clear Arabic hints for `ECONNREFUSED` (server not started), empty model selection, CUDA OOM, and WinHTTP timeout `12002`.

---

## 4. Shamela MCP Integration Status & Notes

> [!NOTE]
> **Status:** External **Shamela MCP** connectivity is optional and currently considered **experimental / environment-dependent** across external IDEs (such as Android Studio vs standalone Antigravity MCP config). The main desktop app still operates 100% independently offline without MCP.

- Routes live at `/api/ai/shamela/search` inside [`src-tauri/src/routes/ai.rs`](../src-tauri/src/routes/ai.rs).
- If MCP schema errors occur in external clients (e.g., strict JSON Schema `$ref` resolution on parameters such as `within_pages.items`), they originate in the MCP client schema validator rather than `aljami.db`. Use AlJami's offline **أحاديث** (`hadith.db`) and **تدبر القرآن** (`quran.qpk`) tabs for guaranteed zero-dependency local lookups.
