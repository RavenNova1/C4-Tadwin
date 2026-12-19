# Masail Editor Commands, Formatting & Shortcuts Manual

> Quick reference for writing, organizing, linking, and navigating inside **جامع المسائل (AlJami Editor)**.

---

## 1. Rich Blocks & Slash Commands (`/`)

Typing `/` (or `\`) on an empty line opens [`SlashCommandMenu.tsx`](../src/components/editor/SlashCommandMenu.tsx) to insert:
- **مطوية (Toggle Block):** Collapsible heading + indented body (`open: true/false`), supporting nested toggles and cross-matching (**نظير**) across Masail.
- **نص مقتبس (Scholarly Quote):** Framed citation block with optional source attribution bar (`Ctrl+Enter` exits cleanly below).
- **كتل علمية (Callouts):** Benefit (**فائدة نفيسة**), Alert (**تنبيه محقق**), and Quote/Research (**نقل وتحقيق**).
- **آية قرآنية (Quran Verse Card):** Search all 6,236 Ayat or jump by `السورة الآية` (`البقرة 255`), insert compact (`xs`–`lg`) cards with toggleable Tashkeel and adjacent context.
- **جداول (3×3+ Resizable Tables)**, قوائم نقطية/مرقمة/مهام, فواصل مباحث (`Divider`), تاريخ هجري/ميلادي (`DateChip`), ووسائط محلية (`MP3 / MP4 / PDF / صور`).

---

## 2. Hyperlinks, `[[Wikilinks]]`, `![[Transclusions]]` & Markdown

- **Wikilinks `[[...]]`:** Type `[[` to link directly to another Masala (`MasalaLink`), or click/Ctrl+Click chips to peek/open in a new tab.
- **Section Transclusion `![[...]]`:** Embed live sections or toggles from another Masala (`SectionTransclusionNode`).
- **Compact URL Buttons (`زر صغير`):** Press `Ctrl+K` (or use the toolbar Link button) to insert either a text link or a small compact chip (`LinkMention`), or click any inline link and choose **`تصغير كزر`**.
- **Native Chrome Links:** Clicking any external `http(s)://` link opens it in Windows' default browser (Chrome) via `/api/files/open-url`; plain clicks on inline editor links still open the edit card unless you hold `Ctrl+Click` or click its popup URL.
- **Markdown Paste (`tryHandleMarkdownPaste`):** Pasting `# Headings`, `**bold**`, `*italic*`, `- lists`, `> quotes`, `` `code` ``, or `[title](url)` converts automatically into clean TipTap formatting across the main editor, Draft Paper (`المسودة`), and Misc Scratchpad.

---

## 3. Draft Paper (`مسودة المسألة`) & `SuperBold`

- **Draft Paper (`مسودة`):** Side-by-side or floating scratchpad with two scopes: **مسودة المسألة** (saved inside the current Masala) and **عامة** (shared across all Masail). Includes one-click transfer buttons into the main Masala (`إدراج في المسألة`).
- **Quick Ink (`Alt+C`, customizable):** Select text and press `Alt+C` to apply your preferred scholarly ink color immediately (default `#841313`).
- **`SuperBold`:** Connects consecutive paragraphs/spans cleanly with connected scholarly paper borders.

---

## 4. Masail Status (`انتهى`) & Visual Comfort

- **Finished Folder (`انتهى`):** Click the **`انتهى`** button in any Masala header bar to separate completed Masail into the collapsible **`▸ انتهى (N)`** box at the top of that folder in the drawer.
- **Warm Reading Theme:** Default Masail backdrop uses `#F3ECE0` (adjustable `0–100%` in Settings) paired with soft warm cream paper (`#F9F4E8`), soft toolbars, centered Masala title, and the amber accent line.

---

## 5. Essential Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+K` | Global Spotlight Command Palette (outside editor) / Insert Link & Small Button (inside editor) |
| `Ctrl+F` | Find & Replace inside active document |
| `Ctrl+D` | Create quick Draft Masala in `Draft` folder |
| `Ctrl+\` | Toggle Left Sidebar visibility |
| `Ctrl+S` | Force immediate atomic save to `aljami.db` |
| `Ctrl+Alt+F` | Insert / edit Scholarly Footnote (`الحاشية`) |
| `Ctrl+Enter` | Exit current Quote / Callout / Toggle cleanly to a new paragraph below |
| `Ctrl+.` | Toggle collapse/expand state of active Toggle block |
| `Alt+C` | Apply Quick Ink color (`configurable in Settings`) |
| `Ctrl+1..9` / `Ctrl+W` / `Ctrl+Shift+T` | Switch open Masail tabs / Close active tab / Reopen last closed tab |
| `Alt+Left` / `Alt+Right` | Navigate Back / Forward in Masala history |
