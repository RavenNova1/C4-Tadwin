export interface InteractiveHtmlShellParams {
  title: string;
  subtitle?: string;
  fontFamily: string;
  bodyHtml: string;
  headerHtml: string;
  sidebarTocHtml: string;
  folderFilters?: Array<{ id: string; name: string; count: number }>;
  stats?: {
    words?: number;
    readingMinutes?: number;
    masailCount?: number;
    foldersCount?: number;
    dateLabel?: string;
  };
  isCompendium?: boolean;
}

function escAttr(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function buildInteractiveHtmlDocument(params: InteractiveHtmlShellParams): string {
  const {
    title,
    fontFamily,
    bodyHtml,
    headerHtml,
    sidebarTocHtml,
    folderFilters = [],
    stats,
    isCompendium = false,
  } = params;

  const safeTitle = escAttr(title || 'جامع المسائل');
  const safeFont = escAttr(fontFamily || 'Amiri');
  const storageKeyTheme = 'aljami_html_reader_theme_v1';
  const storageKeyDoc =
    'aljami_html_reader_doc_' +
    Array.from(title || 'doc')
      .reduce((h, c) => ((h * 31 + c.charCodeAt(0)) >>> 0), 7)
      .toString(36);

  const statsItems: string[] = [];
  if (stats?.masailCount && stats.masailCount > 1) {
    statsItems.push(`<span>📚 ${stats.masailCount} مسألة</span>`);
  }
  if (stats?.foldersCount) {
    statsItems.push(`<span>🗂️ ${stats.foldersCount} باب</span>`);
  }
  if (stats?.words) {
    statsItems.push(`<span>✍️ ${stats.words.toLocaleString('ar-EG')} كلمة</span>`);
  }
  if (stats?.readingMinutes) {
    statsItems.push(`<span>⏱️ ${stats.readingMinutes} د قراءة</span>`);
  }
  if (stats?.dateLabel) {
    statsItems.push(`<span>📅 ${escAttr(stats.dateLabel)}</span>`);
  }

  const folderFilterPillsHtml =
    isCompendium && folderFilters.length > 1
      ? `<div class="reader-folder-filters no-print" role="group" aria-label="تصفية حسب الباب">
           <button type="button" class="filter-pill is-active" data-folder-filter="ALL">الكل (${stats?.masailCount || 0})</button>
           ${folderFilters
             .map(
               (f) =>
                 `<button type="button" class="filter-pill" data-folder-filter="${escAttr(f.id)}">${escAttr(f.name)} (${f.count})</button>`
             )
             .join('')}
         </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <script>
    (function(){
      try {
        var saved = localStorage.getItem('${storageKeyTheme}');
        if (saved === 'light' || saved === 'dark' || saved === 'sepia') {
          document.documentElement.setAttribute('data-reader-theme', saved);
          var meta = document.querySelector('meta[name="color-scheme"]');
          if (meta) meta.setAttribute('content', saved === 'dark' ? 'dark' : 'light');
        }
      } catch (e) {}
    })();
  </script>
  <title>${safeTitle} — جامع المسائل</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg-app: #f6f4ef;
      --bg-paper: #ffffff;
      --bg-card: #fffdf9;
      --bg-muted: #f3f1ec;
      --bg-toolbar: rgba(255, 255, 255, 0.92);
      --text-main: #18181b;
      --text-soft: #475569;
      --text-muted: #64748b;
      --border-soft: #e2dfd7;
      --accent: #9a3412;
      --accent-gold: #b45309;
      --accent-bg: #fef3c7;
      --accent-border: #fde68a;
      --quote-bg: #faf8f5;
      --verse-bg: #faf7f0;
      --code-bg: #f3f4f6;
      --link-color: #92400e;
      --hit-bg: #fef08a;
      --hit-active-bg: #f59e0b;
      --hit-active-text: #111827;
      --shadow-paper: 0 10px 35px -10px rgba(24, 24, 27, 0.08), 0 1px 4px rgba(24, 24, 27, 0.04);
      --reader-font-size: 16pt;
      --reader-line-height: 1.9;
      --reader-max-width: 820px;
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-reader-theme="light"]):not([data-reader-theme="sepia"]) {
        --bg-app: #0f1115;
        --bg-paper: #171a21;
        --bg-card: #1d212b;
        --bg-muted: #242936;
        --bg-toolbar: rgba(23, 26, 33, 0.92);
        --text-main: #edeae2;
        --text-soft: #cbd5e1;
        --text-muted: #94a3b8;
        --border-soft: #2e3444;
        --accent: #f59e0b;
        --accent-gold: #fbbf24;
        --accent-bg: rgba(180, 83, 9, 0.24);
        --accent-border: rgba(245, 158, 11, 0.35);
        --quote-bg: #1e222c;
        --verse-bg: #1f1d17;
        --code-bg: #262b38;
        --link-color: #fbbf24;
        --hit-bg: rgba(250, 204, 21, 0.32);
        --hit-active-bg: #f59e0b;
        --hit-active-text: #111827;
        --shadow-paper: 0 12px 40px -12px rgba(0, 0, 0, 0.55);
      }
    }

    :root[data-reader-theme="sepia"] {
      color-scheme: light;
      --bg-app: #efe6d5;
      --bg-paper: #fbf7ed;
      --bg-card: #f7f0e1;
      --bg-muted: #ede2cd;
      --bg-toolbar: rgba(251, 247, 237, 0.94);
      --text-main: #292118;
      --text-soft: #574837;
      --text-muted: #786552;
      --border-soft: #dfd1b8;
      --accent: #854d0e;
      --accent-gold: #a16207;
      --accent-bg: #fef3c7;
      --accent-border: #e7c982;
      --quote-bg: #f6eedc;
      --verse-bg: #f5ebd5;
      --code-bg: #ede1c9;
      --link-color: #854d0e;
      --shadow-paper: 0 10px 32px -10px rgba(68, 48, 22, 0.14);
    }

    :root[data-reader-theme="dark"] {
      color-scheme: dark;
      --bg-app: #0f1115;
      --bg-paper: #171a21;
      --bg-card: #1d212b;
      --bg-muted: #242936;
      --bg-toolbar: rgba(23, 26, 33, 0.92);
      --text-main: #edeae2;
      --text-soft: #cbd5e1;
      --text-muted: #94a3b8;
      --border-soft: #2e3444;
      --accent: #f59e0b;
      --accent-gold: #fbbf24;
      --accent-bg: rgba(180, 83, 9, 0.24);
      --accent-border: rgba(245, 158, 11, 0.35);
      --quote-bg: #1e222c;
      --verse-bg: #1f1d17;
      --code-bg: #262b38;
      --link-color: #fbbf24;
      --hit-bg: rgba(250, 204, 21, 0.32);
      --hit-active-bg: #f59e0b;
      --hit-active-text: #111827;
      --shadow-paper: 0 12px 40px -12px rgba(0, 0, 0, 0.55);
    }

    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      padding: 0;
      direction: rtl;
      font-family: '${safeFont}', 'Amiri', 'Scheherazade New', 'Traditional Arabic', serif;
      background-color: var(--bg-app);
      color: var(--text-main);
      font-size: var(--reader-font-size);
      line-height: var(--reader-line-height);
      transition: background-color 180ms ease, color 180ms ease;
    }

    /* Fixed Reading Progress Indicator */
    #aljami-progress {
      position: fixed;
      inset-block-start: 0;
      inset-inline: 0;
      height: 3.5px;
      background: linear-gradient(90deg, #b45309, #f59e0b);
      transform-origin: 100% 50%;
      transform: scaleX(0);
      z-index: 900;
      pointer-events: none;
    }
    @media (prefers-reduced-motion: no-preference) {
      @supports (animation-timeline: scroll()) {
        @keyframes aljami-grow-progress {
          from { transform: scaleX(0); }
          to { transform: scaleX(1); }
        }
        #aljami-progress {
          animation: aljami-grow-progress auto linear;
          animation-timeline: scroll(root block);
        }
      }
    }

    /* Sticky Interactive Reader Toolbar */
    .reader-toolbar {
      position: sticky;
      top: 0;
      z-index: 500;
      background: var(--bg-toolbar);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border-soft);
      padding: 8px 16px;
      font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif;
      font-size: 13px;
    }
    .reader-toolbar-inner {
      max-width: 1320px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .toolbar-group {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .tb-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 10px;
      border-radius: 8px;
      border: 1px solid var(--border-soft);
      background: var(--bg-card);
      color: var(--text-main);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 140ms ease, border-color 140ms ease;
      font-family: inherit;
    }
    .tb-btn:hover { background: var(--bg-muted); border-color: var(--accent-gold); }
    .tb-btn.is-active {
      background: var(--accent-bg);
      border-color: var(--accent-gold);
      color: var(--accent);
    }
    .tb-search-box {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: var(--bg-card);
      border: 1px solid var(--border-soft);
      border-radius: 8px;
      padding: 2px 6px;
    }
    .tb-search-box:focus-within { border-color: var(--accent-gold); }
    .tb-search-input {
      border: 0;
      outline: none;
      background: transparent;
      color: var(--text-main);
      font-size: 12px;
      width: 150px;
      padding: 3px 4px;
      font-family: inherit;
    }
    .tb-search-count {
      font-size: 11px;
      color: var(--text-muted);
      font-family: monospace;
      min-width: 36px;
      text-align: center;
    }
    .tb-mini-btn {
      border: 0;
      background: transparent;
      color: var(--text-soft);
      cursor: pointer;
      padding: 2px 5px;
      border-radius: 5px;
      font-size: 12px;
      font-weight: bold;
    }
    .tb-mini-btn:hover { background: var(--bg-muted); color: var(--text-main); }

    /* Layout Shell with Sticky TOC Rail */
    .reader-layout {
      max-width: 1320px;
      margin: 22px auto 64px;
      padding: 0 18px;
      display: grid;
      grid-template-columns: 280px minmax(0, 1fr);
      gap: 24px;
      align-items: start;
    }
    body.toc-collapsed .reader-layout {
      grid-template-columns: minmax(0, 1fr);
    }
    body.toc-collapsed .reader-sidebar {
      display: none;
    }

    .reader-sidebar {
      position: sticky;
      top: 66px;
      max-height: calc(100vh - 86px);
      display: flex;
      flex-direction: column;
      background: var(--bg-paper);
      border: 1px solid var(--border-soft);
      border-radius: 14px;
      padding: 14px;
      box-shadow: var(--shadow-paper);
      font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif;
      font-size: 12.5px;
    }
    .sidebar-title {
      font-weight: 800;
      color: var(--accent);
      margin-bottom: 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .toc-filter-input {
      width: 100%;
      padding: 6px 10px;
      margin-bottom: 10px;
      border-radius: 8px;
      border: 1px solid var(--border-soft);
      background: var(--bg-card);
      color: var(--text-main);
      font-size: 12px;
      font-family: inherit;
    }
    .toc-nav-list {
      overflow-y: auto;
      padding-inline-end: 4px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      scroll-target-group: auto;
    }
    .toc-nav-list a {
      display: block;
      padding: 5px 9px;
      border-radius: 7px;
      text-decoration: none;
      color: var(--text-soft);
      line-height: 1.45;
      border-right: 2px solid transparent;
      transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
    }
    .toc-nav-list a:hover {
      background: var(--bg-muted);
      color: var(--text-main);
    }
    .toc-nav-list a:is(:target-current, .target-current) {
      background: var(--accent-bg);
      color: var(--accent);
      border-right-color: var(--accent-gold);
      font-weight: 700;
    }
    .toc-nav-list .toc-sub {
      padding-right: 20px;
      font-size: 11.5px;
      color: var(--text-muted);
    }

    /* Paper Card */
    .reader-main {
      min-width: 0;
      display: flex;
      justify-content: center;
    }
    .paper-sheet {
      width: 100%;
      max-width: var(--reader-max-width);
      background: var(--bg-paper);
      border: 1px solid var(--border-soft);
      border-radius: 18px;
      padding: 46px 50px;
      box-shadow: var(--shadow-paper);
    }

    .doc-stats-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 16px;
      font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif;
      font-size: 12px;
      color: var(--text-muted);
      margin-top: 10px;
    }

    .reader-folder-filters {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 16px 0 20px;
      font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif;
    }
    .filter-pill {
      padding: 4px 11px;
      border-radius: 999px;
      border: 1px solid var(--border-soft);
      background: var(--bg-card);
      color: var(--text-soft);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .filter-pill:hover { border-color: var(--accent-gold); color: var(--text-main); }
    .filter-pill.is-active {
      background: var(--accent-gold);
      border-color: var(--accent-gold);
      color: #ffffff;
    }

    /* Typography & Theme Adaptation */
    .content, .container { max-width: 100%; margin: 0 auto; padding: 0; }
    .header {
      border-bottom: 2px solid var(--border-soft);
      padding-bottom: 20px;
      margin-bottom: 26px;
    }
    .header h1 {
      margin: 0 0 10px 0;
      font-size: 1.65em;
      color: var(--text-main);
      line-height: 1.35;
    }
    .cover {
      text-align: center;
      padding: 44px 24px 36px;
      border: 2px solid var(--border-soft);
      border-top: 5px solid var(--accent-gold);
      border-bottom: 4px double var(--accent-gold);
      border-radius: 16px;
      background: var(--bg-card);
      margin-bottom: 34px;
    }
    .cover h1 { font-size: 2.05em; color: var(--accent); margin: 0 0 8px 0; }
    .cover .subtitle { font-size: 1.05em; color: var(--text-soft); margin-bottom: 14px; }
    .cover .stats { font-size: 0.78em; color: var(--text-muted); }

    h1, h2, h3, h4, h5, h6 {
      color: var(--text-main) !important;
      scroll-margin-top: 76px;
    }
    p { line-height: inherit; }
    .masala-entry {
      border-top: 2px solid var(--border-soft) !important;
      padding-top: 28px !important;
      margin-bottom: 46px !important;
      scroll-margin-top: 76px;
    }
    .chapters-roadmap-box, .toc {
      background: var(--bg-card) !important;
      border-color: var(--accent-border) !important;
      border-right: 5px solid var(--accent-gold) !important;
      border-radius: 12px;
      padding: 18px 22px;
    }

    /* Tables & TaskLists inside exported HTML */
    .table-scroll-wrap {
      overflow-x: auto;
      max-width: 100%;
      margin: 1.25em 0;
      border: 1px solid var(--border-soft);
      border-radius: 10px;
    }
    .table-scroll-wrap table {
      width: 100%;
      border-collapse: collapse;
      margin: 0 !important;
      border: 0 !important;
      font-size: 0.9em;
    }
    .table-scroll-wrap th,
    .table-scroll-wrap td {
      border: 1px solid var(--border-soft) !important;
      padding: 9px 12px !important;
      text-align: right;
      vertical-align: top;
    }
    .table-scroll-wrap th {
      background: var(--bg-muted) !important;
      color: var(--text-main) !important;
      font-weight: 700;
    }
    .table-scroll-wrap tr:nth-child(even) td {
      background: rgba(148, 163, 184, 0.05);
    }

    .export-task-list {
      list-style: none !important;
      padding-right: 6px !important;
      margin: 0.9em 0;
    }
    .export-task-item {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      margin-bottom: 6px;
    }
    .export-task-item input[type="checkbox"] {
      accent-color: var(--accent-gold);
      width: 17px;
      height: 17px;
      margin-top: 6px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .export-task-item[data-checked="true"] > .task-text {
      text-decoration: line-through;
      opacity: 0.65;
    }

    /* Interactive Copy Action on Quotes & Quran Verses */
    .copyable-block { position: relative; }
    .block-copy-btn {
      position: absolute;
      top: 8px;
      left: 10px;
      padding: 2px 9px;
      border-radius: 6px;
      border: 1px solid var(--border-soft);
      background: var(--bg-paper);
      color: var(--text-soft);
      font-family: system-ui, sans-serif;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      opacity: 0;
      transition: opacity 140ms ease;
    }
    .copyable-block:hover .block-copy-btn,
    .block-copy-btn:focus-visible { opacity: 1; }
    .block-copy-btn:hover { border-color: var(--accent-gold); color: var(--accent); }

    /* Sleek Notion-style minimal toggles matching the Masala editor */
    details.scholarly-toggle-export {
      margin: 0.32em 0 !important;
      background: transparent !important;
      border: 0 !important;
      border-radius: 0 !important;
      overflow: visible !important;
      scroll-margin-top: 76px;
    }
    details.scholarly-toggle-export > summary.scholarly-toggle-summary {
      list-style: none !important;
      display: flex !important;
      align-items: baseline !important;
      gap: 7px !important;
      padding: 3px 6px !important;
      border-radius: 6px !important;
      background: transparent !important;
      color: var(--text-main) !important;
      font-weight: 700 !important;
      cursor: pointer;
      transition: background-color 120ms ease;
    }
    details.scholarly-toggle-export > summary.scholarly-toggle-summary::-webkit-details-marker {
      display: none !important;
    }
    details.scholarly-toggle-export > summary.scholarly-toggle-summary:hover {
      background: var(--bg-muted) !important;
    }
    details.scholarly-toggle-export:not([open]) > summary > .toggle-arrow {
      transform: rotate(90deg);
    }
    details.scholarly-toggle-export > .scholarly-toggle-body {
      margin: 2px 10px 6px 0 !important;
      padding: 2px 14px 2px 0 !important;
      border-right: 1.5px solid var(--border-soft) !important;
      border-top: 0 !important;
      background: transparent !important;
    }
    details.scholarly-toggle-export > .scholarly-toggle-body > p {
      margin-top: 0.25em;
      margin-bottom: 0.5em;
    }
    @keyframes aljami-jump-flash {
      0% { background-color: var(--accent-bg); }
      100% { background-color: transparent; }
    }
    .jump-flash {
      animation: aljami-jump-flash 1200ms ease-out;
      border-radius: 6px;
    }
    @keyframes aljami-fn-origin-pulse {
      0% {
        background-color: #f59e0b !important;
        color: #1c1917 !important;
        box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.72);
        transform: scale(1.18);
      }
      45% {
        background-color: #fbbf24 !important;
        color: #1c1917 !important;
        box-shadow: 0 0 0 10px rgba(245, 158, 11, 0);
        transform: scale(1.12);
      }
      100% {
        transform: scale(1);
      }
    }
    .fn-origin-flash {
      animation: aljami-fn-origin-pulse 1800ms ease-out 2 !important;
      position: relative;
      z-index: 5;
      outline: 2px solid #d97706 !important;
      outline-offset: 2px !important;
    }
    a.footnote-ref {
      scroll-margin-top: 120px !important;
      transition: transform 140ms ease, background-color 180ms ease;
    }

    :root[data-reader-theme="dark"] .quran-verse-export {
      background: var(--verse-bg) !important;
      border-color: var(--accent-border) !important;
    }
    :root[data-reader-theme="dark"] .quran-verse-export p { color: #faf5eb !important; }
    :root[data-reader-theme="dark"] .callout-export {
      background: var(--bg-card) !important;
    }
    :root[data-reader-theme="dark"] .scholarly-quote-export {
      background: var(--quote-bg) !important;
      color: var(--text-main) !important;
    }
    :root[data-reader-theme="dark"] .scholarly-quote-export > div {
      color: var(--text-main) !important;
    }

    /* Interactive Search Highlight & Footnote Popover */
    mark.search-hit {
      background: var(--hit-bg);
      color: inherit;
      padding: 0 2px;
      border-radius: 3px;
    }
    mark.search-hit.is-current {
      background: var(--hit-active-bg);
      color: var(--hit-active-text);
      outline: 2px solid var(--accent);
    }

    .fn-popover {
      position: fixed;
      z-index: 950;
      max-width: min(400px, calc(100vw - 24px));
      background: var(--bg-paper);
      color: var(--text-main);
      border: 1px solid var(--accent-border);
      border-right: 4px solid var(--accent-gold);
      border-radius: 12px;
      padding: 12px 14px;
      box-shadow: 0 18px 40px -10px rgba(0,0,0,0.28);
      font-size: 0.85em;
      line-height: 1.75;
    }
    .fn-popover-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
      font-family: system-ui, sans-serif;
      font-size: 12px;
      font-weight: 700;
      color: var(--accent);
    }
    .fn-popover-foot {
      margin-top: 8px;
      padding-top: 6px;
      border-top: 1px solid var(--border-soft);
      display: flex;
      justify-content: flex-end;
      font-family: system-ui, sans-serif;
      font-size: 11.5px;
    }

    /* Built-in Image Lightbox */
    .reader-lightbox {
      position: fixed;
      inset: 0;
      z-index: 1000;
      background: rgba(0, 0, 0, 0.84);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .reader-lightbox.is-open { display: flex; }
    .reader-lightbox img {
      max-width: 94vw;
      max-height: 90vh;
      border-radius: 10px;
      box-shadow: 0 20px 60px rgba(0,0,0,0.5);
    }
    .reader-lightbox-close {
      position: fixed;
      top: 16px;
      left: 16px;
      width: 38px;
      height: 38px;
      border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.25);
      background: rgba(15, 23, 42, 0.8);
      color: #fff;
      font-size: 20px;
      cursor: pointer;
    }

    figure img { cursor: zoom-in; }

    :target { animation: highlightPulse 2s ease-out; }
    @keyframes highlightPulse {
      0% { background-color: #fef08a; }
      100% { background-color: transparent; }
    }

    @media (max-width: 1020px) {
      .reader-layout { grid-template-columns: minmax(0, 1fr); }
      .reader-sidebar {
        position: fixed;
        top: 56px;
        right: 12px;
        width: min(300px, calc(100vw - 24px));
        z-index: 650;
        display: none;
      }
      body.toc-mobile-open .reader-sidebar { display: flex; }
      .paper-sheet { padding: 26px 20px; }
    }

    @media print {
      body {
        background: #ffffff !important;
        color: #111827 !important;
        font-size: 13.5pt !important;
        padding: 0 !important;
      }
      .no-print { display: none !important; }
      .reader-layout { display: block !important; margin: 0 !important; padding: 0 !important; }
      .paper-sheet {
        max-width: 100% !important;
        border: 0 !important;
        box-shadow: none !important;
        padding: 0 !important;
      }
      details { display: block !important; }
      .scholarly-quote-export, .callout-export, .quran-verse-export { page-break-inside: avoid; }
      @page { size: A4; margin: 15mm; }
    }
  </style>
</head>
<body>
  <div id="aljami-progress" class="no-print" aria-hidden="true"></div>

  <header class="reader-toolbar no-print" aria-label="أدوات القراءة التفاعلية">
    <div class="reader-toolbar-inner">
      <div class="toolbar-group">
        ${
          sidebarTocHtml
            ? `<button type="button" id="btn-toggle-toc" class="tb-btn is-active" title="إظهار أو إخفاء الفهرس الجانبي">☰ الفهرس</button>`
            : ''
        }
        <div class="tb-search-box" role="search">
          <input type="search" id="reader-search-input" class="tb-search-input" placeholder="بحث داخل النص (Ctrl+F)..." aria-label="بحث داخل المستند" />
          <span id="reader-search-count" class="tb-search-count" aria-live="polite"></span>
          <button type="button" id="reader-search-prev" class="tb-mini-btn" title="النتيجة السابقة">↑</button>
          <button type="button" id="reader-search-next" class="tb-mini-btn" title="النتيجة التالية">↓</button>
        </div>
      </div>

      <div class="toolbar-group">
        <button type="button" id="btn-font-dec" class="tb-btn" title="تصغير الخط">أ−</button>
        <button type="button" id="btn-font-inc" class="tb-btn" title="تكبير الخط">أ+</button>
        <button type="button" id="btn-width-toggle" class="tb-btn" title="تبديل عرض القراءة">↔ العرض</button>
        <button type="button" id="btn-toggle-all-details" class="tb-btn" title="فتح أو طي جميع القوائم المطوية">▾ طي/فتح الكل</button>

        <div class="toolbar-group" role="group" aria-label="سمة القراءة">
          <button type="button" class="tb-btn theme-btn" data-set-theme="light" title="وضع أبيض فاتح">☀️ فاتح</button>
          <button type="button" class="tb-btn theme-btn" data-set-theme="sepia" title="ورق مخطوط دافئ">📜 ورقي</button>
          <button type="button" class="tb-btn theme-btn" data-set-theme="dark" title="وضع ليلي مريح">🌙 ليلي</button>
        </div>

        <button type="button" id="btn-copy-article-text" class="tb-btn" title="نسخ نص البحث كاملاً">📋 نسخ النص</button>
        <button type="button" id="btn-print-doc" class="tb-btn" title="طباعة أو حفظ PDF">🖨️ طباعة</button>
        <span id="reader-pct-badge" class="tb-btn" style="cursor:pointer" title="العودة إلى أعلى الصفحة">٠٪ ↑</span>
      </div>
    </div>
  </header>

  <button type="button" id="reader-resume-pill" class="tb-btn no-print" style="display:none; position:fixed; bottom:18px; left:18px; z-index:700; box-shadow:0 8px 24px rgba(0,0,0,0.18); background:var(--accent); color:#fff; border-color:transparent;" title="الانتقال لآخر موضع توقفت عنده">↩ استئناف القراءة</button>

  <div class="reader-layout">
    ${
      sidebarTocHtml
        ? `<aside class="reader-sidebar no-print" aria-label="فهرس التنقل السريع">
             <div class="sidebar-title">
               <span>🧭 الفهرس المنهجي</span>
             </div>
             <input type="search" id="toc-filter-input" class="toc-filter-input" placeholder="تصفية العناوين..." aria-label="تصفية عناوين الفهرس" />
             <nav id="aljami-toc-nav" class="toc-nav-list">${sidebarTocHtml}</nav>
           </aside>`
        : ''
    }

    <main class="reader-main">
      <article class="paper-sheet" tabindex="-1">
        ${headerHtml}
        ${statsItems.length > 0 ? `<div class="doc-stats-bar">${statsItems.join('')}</div>` : ''}
        ${folderFilterPillsHtml}
        ${bodyHtml}
      </article>
    </main>
  </div>

  <div id="reader-fn-popover" class="fn-popover no-print" role="dialog" aria-label="معاينة الحاشية" style="display:none;">
    <div class="fn-popover-head">
      <span id="fn-popover-title">حاشية</span>
      <button type="button" id="fn-popover-close" class="tb-mini-btn" aria-label="إغلاق">×</button>
    </div>
    <div id="fn-popover-body"></div>
    <div class="fn-popover-foot">
      <a id="fn-popover-jump" href="#" style="color:var(--link-color);font-weight:700;text-decoration:none;">الانتقال لقائمة الحواشي ↓</a>
    </div>
  </div>

  <div id="reader-lightbox" class="reader-lightbox no-print" role="dialog" aria-label="معاينة الصورة">
    <button type="button" id="lightbox-close" class="reader-lightbox-close" aria-label="إغلاق المعاينة">×</button>
    <img id="lightbox-img" src="" alt="صورة مكبرة" />
  </div>

  <script>
    (function(){
      var STORAGE_THEME = '${storageKeyTheme}';
      var root = document.documentElement;
      var metaScheme = document.querySelector('meta[name="color-scheme"]');

      // 1. Reading progress fallback for browsers without CSS scroll-timeline
      var progressBar = document.getElementById('aljami-progress');
      var pctBadge = document.getElementById('reader-pct-badge');
      var toArabicNums = function(n) {
        return String(n).replace(/\\d/g, function(d){ return '٠١٢٣٤٥٦٧٨٩'[Number(d)] || d; });
      };
      var updateScrollProgress = function() {
        var docH = document.documentElement.scrollHeight - window.innerHeight;
        var ratio = docH > 0 ? Math.min(1, Math.max(0, window.scrollY / docH)) : 1;
        if (progressBar && !(window.CSS && CSS.supports && CSS.supports('animation-timeline', 'scroll()'))) {
          progressBar.style.transform = 'scaleX(' + ratio + ')';
        }
        if (pctBadge) {
          pctBadge.textContent = toArabicNums(Math.round(ratio * 100)) + '٪ ↑';
        }
      };
      window.addEventListener('scroll', updateScrollProgress, { passive: true });
      updateScrollProgress();
      if (pctBadge) {
        pctBadge.addEventListener('click', function(){ window.scrollTo({ top: 0, behavior: 'smooth' }); });
      }

      // 2. Theme Toggle (light / sepia / dark)
      var applyTheme = function(theme, persist) {
        if (theme) {
          root.setAttribute('data-reader-theme', theme);
          if (metaScheme) metaScheme.setAttribute('content', theme === 'dark' ? 'dark' : 'light');
        } else {
          root.removeAttribute('data-reader-theme');
          if (metaScheme) metaScheme.setAttribute('content', 'light dark');
        }
        document.querySelectorAll('.theme-btn').forEach(function(btn){
          btn.classList.toggle('is-active', btn.getAttribute('data-set-theme') === theme);
        });
        if (persist) {
          try {
            if (theme) localStorage.setItem(STORAGE_THEME, theme);
            else localStorage.removeItem(STORAGE_THEME);
          } catch (e) {}
        }
      };
      var savedTheme = '';
      try {
        savedTheme = localStorage.getItem(STORAGE_THEME) || '';
      } catch (e) {}
      applyTheme(root.getAttribute('data-reader-theme') || savedTheme, false);
      document.querySelectorAll('.theme-btn').forEach(function(btn){
        btn.addEventListener('click', function(){
          var target = btn.getAttribute('data-set-theme');
          applyTheme(target, true);
        });
      });

      // 3. Typography & Layout Controls
      var fontPt = 16;
      var btnInc = document.getElementById('btn-font-inc');
      var btnDec = document.getElementById('btn-font-dec');
      var btnWidth = document.getElementById('btn-width-toggle');
      var wideMode = false;
      if (btnInc) btnInc.addEventListener('click', function(){
        fontPt = Math.min(24, fontPt + 1.5);
        root.style.setProperty('--reader-font-size', fontPt + 'pt');
      });
      if (btnDec) btnDec.addEventListener('click', function(){
        fontPt = Math.max(12.5, fontPt - 1.5);
        root.style.setProperty('--reader-font-size', fontPt + 'pt');
      });
      if (btnWidth) btnWidth.addEventListener('click', function(){
        wideMode = !wideMode;
        root.style.setProperty('--reader-max-width', wideMode ? '1080px' : '820px');
        btnWidth.classList.toggle('is-active', wideMode);
      });

      // 4. TOC Toggle + TOC Search Filter + Scrollspy aria-current sync
      var tocBtn = document.getElementById('btn-toggle-toc');
      if (tocBtn) {
        tocBtn.addEventListener('click', function(){
          if (window.innerWidth <= 1020) {
            document.body.classList.toggle('toc-mobile-open');
          } else {
            var collapsed = document.body.classList.toggle('toc-collapsed');
            tocBtn.classList.toggle('is-active', !collapsed);
          }
        });
      }
      var tocFilter = document.getElementById('toc-filter-input');
      if (tocFilter) {
        tocFilter.addEventListener('input', function(){
          var q = (tocFilter.value || '').trim().toLowerCase();
          document.querySelectorAll('#aljami-toc-nav a').forEach(function(a){
            var match = !q || (a.textContent || '').toLowerCase().indexOf(q) !== -1;
            a.style.display = match ? '' : 'none';
          });
        });
      }

      var tocNav = document.getElementById('aljami-toc-nav');
      if (tocNav) {
        var tocLinks = Array.prototype.slice.call(tocNav.querySelectorAll('a[href^="#"]'));
        var supportsTargetCurrent = false;
        try {
          supportsTargetCurrent = Boolean(
            window.CSS &&
            CSS.supports &&
            CSS.supports('scroll-target-group', 'auto') &&
            CSS.supports('selector(:target-current)')
          );
        } catch (e) {
          supportsTargetCurrent = false;
        }
        if (supportsTargetCurrent) {
          var syncAria = function() {
            var cur = null;
            try { cur = tocNav.querySelector('a:target-current'); } catch (e) {}
            tocLinks.forEach(function(l){ l.setAttribute('aria-current', l === cur ? 'true' : 'false'); });
          };
          syncAria();
          document.addEventListener('scrollend', syncAria, { passive: true });
        } else if ('IntersectionObserver' in window) {
          var idToLink = new Map();
          tocLinks.forEach(function(l){
            var h = l.getAttribute('href').slice(1);
            if (!idToLink.has(h)) idToLink.set(h, l);
          });
          var observer = new IntersectionObserver(function(entries){
            entries.forEach(function(en){
              if (en.isIntersecting) {
                var active = idToLink.get(en.target.id);
                if (active) {
                  tocLinks.forEach(function(l){
                    var on = l === active;
                    l.classList.toggle('target-current', on);
                    l.setAttribute('aria-current', on ? 'true' : 'false');
                  });
                }
              }
            });
          }, { rootMargin: '-15% 0px -70% 0px', threshold: 0 });
          idToLink.forEach(function(_l, id){
            var target = document.getElementById(id);
            if (target) observer.observe(target);
          });
        }
      }

      // 5. Expand / Collapse All <details> toggles
      var btnToggleAll = document.getElementById('btn-toggle-all-details');
      var allExpanded = true;
      if (btnToggleAll) {
        btnToggleAll.addEventListener('click', function(){
          allExpanded = !allExpanded;
          document.querySelectorAll('article.paper-sheet details').forEach(function(d){
            if (allExpanded) d.setAttribute('open', 'true');
            else d.removeAttribute('open');
          });
          btnToggleAll.textContent = allExpanded ? '▾ طي الكل' : '▸ فتح الكل';
        });
      }

      // 6. Folder Filter Pills (Compendium Mode)
      document.querySelectorAll('.filter-pill').forEach(function(pill){
        pill.addEventListener('click', function(){
          var fid = pill.getAttribute('data-folder-filter');
          document.querySelectorAll('.filter-pill').forEach(function(p){
            p.classList.toggle('is-active', p === pill);
          });
          document.querySelectorAll('section.masala-entry').forEach(function(sec){
            var sf = sec.getAttribute('data-folder-id') || 'NONE';
            sec.style.display = (fid === 'ALL' || sf === fid) ? '' : 'none';
          });
        });
      });

      // 7. Interactive Task List Checkboxes + Offline Reader Memory (font, width, tasks, scroll spot)
      var STORAGE_DOC = '${storageKeyDoc}';
      var docPrefs = {};
      try {
        docPrefs = JSON.parse(localStorage.getItem(STORAGE_DOC) || '{}') || {};
      } catch (e) { docPrefs = {}; }
      var saveDocPrefs = function() {
        try { localStorage.setItem(STORAGE_DOC, JSON.stringify(docPrefs)); } catch (e) {}
      };

      if (typeof docPrefs.fontPt === 'number' && docPrefs.fontPt >= 12.5 && docPrefs.fontPt <= 24) {
        fontPt = docPrefs.fontPt;
        root.style.setProperty('--reader-font-size', fontPt + 'pt');
      }
      if (docPrefs.wideMode) {
        wideMode = true;
        root.style.setProperty('--reader-max-width', '1080px');
        if (btnWidth) btnWidth.classList.add('is-active');
      }
      if (btnInc) btnInc.addEventListener('click', function(){ docPrefs.fontPt = fontPt; saveDocPrefs(); });
      if (btnDec) btnDec.addEventListener('click', function(){ docPrefs.fontPt = fontPt; saveDocPrefs(); });
      if (btnWidth) btnWidth.addEventListener('click', function(){ docPrefs.wideMode = wideMode; saveDocPrefs(); });

      var savedChecks = (docPrefs.checks && typeof docPrefs.checks === 'object') ? docPrefs.checks : {};
      document.querySelectorAll('.export-task-item input[type="checkbox"]').forEach(function(cb, idx){
        var li = cb.closest('.export-task-item');
        var k = 't_' + idx;
        if (typeof savedChecks[k] === 'boolean') {
          cb.checked = savedChecks[k];
          if (li) li.setAttribute('data-checked', cb.checked ? 'true' : 'false');
        }
        cb.addEventListener('change', function(){
          if (li) li.setAttribute('data-checked', cb.checked ? 'true' : 'false');
          savedChecks[k] = cb.checked;
          docPrefs.checks = savedChecks;
          saveDocPrefs();
        });
      });

      var resumePill = document.getElementById('reader-resume-pill');
      if (resumePill && typeof docPrefs.scrollY === 'number' && docPrefs.scrollY > 280 && window.scrollY < 100) {
        resumePill.style.display = 'inline-flex';
        resumePill.addEventListener('click', function(){
          window.scrollTo({ top: docPrefs.scrollY, behavior: 'smooth' });
          resumePill.style.display = 'none';
        });
        setTimeout(function(){ if (resumePill) resumePill.style.display = 'none'; }, 12000);
      }
      var scrollSaveTimer = null;
      window.addEventListener('scroll', function(){
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = setTimeout(function(){
          docPrefs.scrollY = Math.round(window.scrollY);
          saveDocPrefs();
        }, 350);
      }, { passive: true });

      var copyArticleBtn = document.getElementById('btn-copy-article-text');
      if (copyArticleBtn) {
        copyArticleBtn.addEventListener('click', function(){
          var sheet = document.querySelector('article.paper-sheet');
          if (!sheet || !navigator.clipboard) return;
          var clone = sheet.cloneNode(true);
          clone.querySelectorAll('.no-print, .block-copy-btn').forEach(function(el){ el.remove(); });
          var txt = (clone.innerText || clone.textContent || '').trim();
          navigator.clipboard.writeText(txt).then(function(){
            copyArticleBtn.textContent = '✓ تم النسخ';
            setTimeout(function(){ copyArticleBtn.textContent = '📋 نسخ النص'; }, 1800);
          });
        });
      }

      // 8. Safe In-Document Anchor Navigation (prevents sandboxed srcDoc iframe errors on TOC/fsool clicks!)
      document.addEventListener('click', function(ev){
        var anchor = ev.target && ev.target.closest ? ev.target.closest('a[href^="#"]') : null;
        if (!anchor || anchor.classList.contains('footnote-ref')) return;
        var href = anchor.getAttribute('href') || '';
        if (href.length < 2) return;
        var rawId = href.slice(1);
        var id = rawId;
        try { id = decodeURIComponent(rawId); } catch (e) {}
        var target = document.getElementById(id) || document.getElementById(rawId);
        ev.preventDefault();
        if (!target) return;
        var cur = target;
        while (cur) {
          if (cur.tagName === 'DETAILS') cur.setAttribute('open', 'true');
          cur = cur.parentElement;
        }
        var isFootnoteReturn = id.indexOf('fnref-') !== -1;
        try {
          target.scrollIntoView({ behavior: 'smooth', block: isFootnoteReturn ? 'center' : 'start' });
        } catch (e) {
          target.scrollIntoView();
        }
        if (isFootnoteReturn) {
          target.classList.remove('fn-origin-flash');
          void target.offsetWidth;
          target.classList.add('fn-origin-flash');
          var hostLine = target.closest('p, li, h1, h2, h3, h4, blockquote');
          if (hostLine) {
            hostLine.classList.remove('jump-flash');
            void hostLine.offsetWidth;
            hostLine.classList.add('jump-flash');
          }
          setTimeout(function(){ target.classList.remove('fn-origin-flash'); }, 3800);
        } else {
          target.classList.remove('jump-flash');
          void target.offsetWidth;
          target.classList.add('jump-flash');
        }
        document.body.classList.remove('toc-mobile-open');
      });

      // 8b. Interactive Footnote Popover Preview
      var fnPop = document.getElementById('reader-fn-popover');
      var fnTitle = document.getElementById('fn-popover-title');
      var fnBody = document.getElementById('fn-popover-body');
      var fnJump = document.getElementById('fn-popover-jump');
      var fnClose = document.getElementById('fn-popover-close');
      var hideFnPop = function(){ if (fnPop) fnPop.style.display = 'none'; };
      if (fnClose) fnClose.addEventListener('click', hideFnPop);
      document.querySelectorAll('a.footnote-ref').forEach(function(ref){
        ref.addEventListener('click', function(ev){
          var href = ref.getAttribute('href') || '';
          var targetId = href.charAt(0) === '#' ? href.slice(1) : '';
          var fnEl = targetId ? document.getElementById(targetId) : null;
          if (!fnEl || !fnPop) return;
          ev.preventDefault();
          var textClone = fnEl.cloneNode(true);
          var ret = textClone.querySelector('a[href*="fnref-"]');
          if (ret) ret.remove();
          if (fnTitle) fnTitle.textContent = 'حاشية ' + (ref.textContent || '');
          if (fnBody) fnBody.textContent = (textClone.textContent || '').trim() || '(بدون نص)';
          if (fnJump) fnJump.setAttribute('href', href);
          var rect = ref.getBoundingClientRect();
          fnPop.style.display = 'block';
          var top = Math.min(window.innerHeight - fnPop.offsetHeight - 14, rect.bottom + 8);
          var left = Math.max(12, Math.min(window.innerWidth - fnPop.offsetWidth - 12, rect.left - 80));
          fnPop.style.top = Math.max(12, top) + 'px';
          fnPop.style.left = left + 'px';
        });
      });
      if (fnJump) fnJump.addEventListener('click', hideFnPop);
      document.addEventListener('click', function(ev){
        if (fnPop && fnPop.style.display === 'block') {
          if (!fnPop.contains(ev.target) && !ev.target.closest('a.footnote-ref')) hideFnPop();
        }
      });

      // 9. One-click Copy Buttons on Quotes / Quran Verses
      document.querySelectorAll('.quran-verse-export, .scholarly-quote-export').forEach(function(box){
        box.classList.add('copyable-block');
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'block-copy-btn no-print';
        btn.textContent = 'نسخ';
        btn.addEventListener('click', function(e){
          e.stopPropagation();
          var clone = box.cloneNode(true);
          var cb = clone.querySelector('.block-copy-btn');
          if (cb) cb.remove();
          var txt = (clone.innerText || clone.textContent || '').trim();
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function(){
              btn.textContent = '✓ تم النسخ';
              setTimeout(function(){ btn.textContent = 'نسخ'; }, 1600);
            });
          }
        });
        box.appendChild(btn);
      });

      // 10. Image Lightbox
      var lb = document.getElementById('reader-lightbox');
      var lbImg = document.getElementById('lightbox-img');
      var lbClose = document.getElementById('lightbox-close');
      var closeLb = function(){ if (lb) lb.classList.remove('is-open'); };
      if (lbClose) lbClose.addEventListener('click', closeLb);
      if (lb) lb.addEventListener('click', function(e){ if (e.target === lb) closeLb(); });
      document.querySelectorAll('article.paper-sheet figure img').forEach(function(img){
        img.addEventListener('click', function(){
          if (!lb || !lbImg) return;
          lbImg.setAttribute('src', img.getAttribute('src') || '');
          lb.classList.add('is-open');
        });
      });

      // 11. Print Button
      var printBtn = document.getElementById('btn-print-doc');
      if (printBtn) {
        printBtn.addEventListener('click', function(){ window.print(); });
      }

      // 12. Live In-Document Search & Highlighting
      var searchInput = document.getElementById('reader-search-input');
      var searchCount = document.getElementById('reader-search-count');
      var btnPrev = document.getElementById('reader-search-prev');
      var btnNext = document.getElementById('reader-search-next');
      var paper = document.querySelector('article.paper-sheet');
      var hitEls = [];
      var activeHitIdx = -1;

      var clearHighlights = function() {
        document.querySelectorAll('mark.search-hit').forEach(function(m){
          var parent = m.parentNode;
          if (!parent) return;
          parent.replaceChild(document.createTextNode(m.textContent || ''), m);
          parent.normalize();
        });
        hitEls = [];
        activeHitIdx = -1;
        if (searchCount) searchCount.textContent = '';
      };

      var focusHit = function(idx) {
        if (!hitEls.length) return;
        if (activeHitIdx >= 0 && hitEls[activeHitIdx]) {
          hitEls[activeHitIdx].classList.remove('is-current');
        }
        activeHitIdx = (idx + hitEls.length) % hitEls.length;
        var el = hitEls[activeHitIdx];
        var det = el.closest('details');
        if (det) det.setAttribute('open', 'true');
        el.classList.add('is-current');
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (searchCount) {
          searchCount.textContent = toArabicNums(activeHitIdx + 1) + '/' + toArabicNums(hitEls.length);
        }
      };

      var runSearch = function(query) {
        clearHighlights();
        var q = (query || '').trim();
        if (q.length < 2 || !paper) return;
        var lowerQ = q.toLowerCase();
        var walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT, {
          acceptNode: function(node) {
            if (!node.nodeValue || node.nodeValue.trim().length === 0) return NodeFilter.FILTER_REJECT;
            var p = node.parentElement;
            if (!p || p.closest('.no-print') || p.tagName === 'SCRIPT' || p.tagName === 'STYLE') {
              return NodeFilter.FILTER_REJECT;
            }
            return node.nodeValue.toLowerCase().indexOf(lowerQ) !== -1
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_REJECT;
          }
        });
        var textNodes = [];
        var cur;
        while ((cur = walker.nextNode())) textNodes.push(cur);

        textNodes.forEach(function(tNode){
          var txt = tNode.nodeValue || '';
          var low = txt.toLowerCase();
          var frag = document.createDocumentFragment();
          var lastIdx = 0;
          var pos;
          while ((pos = low.indexOf(lowerQ, lastIdx)) !== -1) {
            if (pos > lastIdx) frag.appendChild(document.createTextNode(txt.slice(lastIdx, pos)));
            var mark = document.createElement('mark');
            mark.className = 'search-hit';
            mark.textContent = txt.slice(pos, pos + q.length);
            frag.appendChild(mark);
            hitEls.push(mark);
            lastIdx = pos + q.length;
          }
          if (lastIdx < txt.length) frag.appendChild(document.createTextNode(txt.slice(lastIdx)));
          if (tNode.parentNode) tNode.parentNode.replaceChild(frag, tNode);
        });

        if (hitEls.length > 0) focusHit(0);
        else if (searchCount) searchCount.textContent = '٠';
      };

      if (searchInput) {
        var timer = null;
        searchInput.addEventListener('input', function(){
          clearTimeout(timer);
          timer = setTimeout(function(){ runSearch(searchInput.value); }, 180);
        });
        searchInput.addEventListener('keydown', function(e){
          if (e.key === 'Enter') {
            e.preventDefault();
            focusHit(activeHitIdx + (e.shiftKey ? -1 : 1));
          } else if (e.key === 'Escape') {
            searchInput.value = '';
            clearHighlights();
          }
        });
      }
      if (btnNext) btnNext.addEventListener('click', function(){ focusHit(activeHitIdx + 1); });
      if (btnPrev) btnPrev.addEventListener('click', function(){ focusHit(activeHitIdx - 1); });

      document.addEventListener('keydown', function(e){
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && searchInput) {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
        } else if (e.key === 'Escape') {
          closeLb();
          hideFnPop();
          document.body.classList.remove('toc-mobile-open');
        }
      });
    })();
  </script>
</body>
</html>`;
}
