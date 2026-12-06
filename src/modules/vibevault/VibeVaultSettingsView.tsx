import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Database,
  Download,
  FileDiff,
  Folder,
  Keyboard,
  Moon,
  Palette,
  Plus,
  RotateCcw,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { vibeVaultService } from '../../services/vibeVaultService';
import { VIBEVAULT_LANGUAGES } from '../../utils/vibeVaultDiff';
import {
  VIBEVAULT_ACCENTS,
  VibeVaultAccentColor,
  VibeVaultSettings,
  getVibeVaultAccent,
} from './vibeVaultConfig';

type SettingsSection = 'appearance' | 'timeline' | 'snippets' | 'storage' | 'shortcuts';

interface VibeVaultSettingsViewProps {
  settings: VibeVaultSettings;
  onUpdateSettings: (patch: Partial<VibeVaultSettings>) => void;
  onResetSettings: () => void;
  onToast: (msg: string) => void;
  onDataImported: () => void;
}

const ToggleRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  isDark: boolean;
  testId?: string;
}> = ({ title, description, checked, onChange, isDark, testId }) => (
  <div
    className={`flex items-center justify-between gap-4 py-3 border-b last:border-b-0 ${
      isDark ? 'border-[#21262d]' : 'border-[#d0d7de]'
    }`}
  >
    <div className="min-w-0">
      <div className={`text-[12.5px] font-semibold ${isDark ? 'text-[#e6edf3]' : 'text-[#1f2328]'}`}>
        {title}
      </div>
      <div className={`text-[11px] mt-0.5 ${isDark ? 'text-[#8b949e]' : 'text-[#57606a]'}`}>
        {description}
      </div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={title}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors cursor-pointer ${
        checked
          ? 'bg-[#238636] border-[#2ea043]'
          : isDark
          ? 'bg-[#21262d] border-[#30363d]'
          : 'bg-[#d0d7de] border-[#afb8c1]'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-[1px] ${
          checked ? 'translate-x-[17px]' : 'translate-x-[1px]'
        }`}
      />
    </button>
  </div>
);

export const VibeVaultSettingsView: React.FC<VibeVaultSettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onResetSettings,
  onToast,
  onDataImported,
}) => {
  const isDark = settings.theme === 'dark';
  const accent = getVibeVaultAccent(settings.accentColor);
  const [activeTab, setActiveTab] = useState<SettingsSection>('appearance');
  const [newModelInput, setNewModelInput] = useState('');
  const [stats, setStats] = useState<{
    foldersCount: number;
    filesCount: number;
    activeFilesCount: number;
    versionsCount: number;
    snippetsCount: number;
    activeSnippetsCount: number;
    activeVaultPath: string;
    dbFile: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const importJsonRef = useRef<HTMLInputElement>(null);

  const loadStats = useCallback(async () => {
    try {
      const s = await vibeVaultService.getStats();
      setStats(s);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleAddModel = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newModelInput.trim();
    if (!cleaned) return;
    if (settings.customModels.some((m) => m.toLowerCase() === cleaned.toLowerCase())) {
      onToast(`Model "${cleaned}" already exists`);
      return;
    }
    onUpdateSettings({
      customModels: [...settings.customModels, cleaned].slice(0, 24),
    });
    setNewModelInput('');
    onToast(`Added model preset "${cleaned}"`);
  };

  const handleRemoveModel = (model: string) => {
    const remaining = settings.customModels.filter((m) => m !== model);
    if (remaining.length === 0) {
      onToast('Keep at least one model preset');
      return;
    }
    onUpdateSettings({
      customModels: remaining,
      defaultModel: settings.defaultModel === model ? remaining[0] : settings.defaultModel,
    });
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await vibeVaultService.importJson(parsed, 'merge');
      await loadStats();
      onDataImported();
      onToast(
        `Imported VibeVault JSON (${res.summary?.files ?? 0} files, ${res.summary?.snippets ?? 0} snippets)`
      );
    } catch (err: any) {
      onToast(err?.message || 'Invalid VibeVault JSON file');
    } finally {
      setImporting(false);
    }
  };

  const cardClass = isDark
    ? 'bg-[#161b22] border-[#30363d]'
    : 'bg-[#f6f8fa] border-[#d0d7de]';
  const inputClass = isDark
    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3] placeholder:text-[#6e7681] focus:border-[#58a6ff]'
    : 'bg-white border-[#d0d7de] text-[#1f2328] placeholder:text-[#656d76] focus:border-[#0969da]';
  const borderCol = isDark ? 'border-[#21262d]' : 'border-[#d0d7de]';
  const mutedText = isDark ? 'text-[#8b949e]' : 'text-[#57606a]';

  const tabs: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    { id: 'appearance', label: 'Appearance & Editor', icon: <Palette size={13} /> },
    { id: 'timeline', label: 'Timeline & Diffs', icon: <FileDiff size={13} /> },
    { id: 'snippets', label: 'Snippet Vault', icon: <Code2 size={13} /> },
    { id: 'storage', label: 'Storage & Backup', icon: <Database size={13} /> },
    { id: 'shortcuts', label: 'Shortcuts', icon: <Keyboard size={13} /> },
  ];

  return (
    <div
      data-testid="vibevault-settings-view"
      className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden ${
        isDark ? 'bg-[#0d1117]' : 'bg-white'
      }`}
    >
      <input
        ref={importJsonRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportJsonFile}
      />

      {/* Top Settings Header + Section Tabs */}
      <div className={`px-6 pt-4 pb-0 border-b ${borderCol} shrink-0`}>
        <div className="flex items-center justify-between gap-4 mb-3">
          <div>
            <h2 className="text-[15px] font-bold tracking-tight">Storage &amp; Settings</h2>
            <p className={`text-[11.5px] mt-0.5 ${mutedText}`}>
              Customize VibeVault appearance, diff engine, snippet editor, and SQLite portability. All preferences save automatically to{' '}
              <span className="vibevault-mono">aljami.db</span>.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] vibevault-mono shrink-0 bg-[#238636]/15 border-[#238636]/35 text-[#3fb950]">
            <CheckCircle2 size={12} />
            <span>Auto-Synced</span>
          </span>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`vv-settings-tab-${t.id}`}
                onClick={() => setActiveTab(t.id)}
                style={
                  active && isDark ? { borderBottomColor: accent.swatchHex } : undefined
                }
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? isDark
                      ? accent.badgeDark
                      : 'border-[#0969da] text-[#0969da]'
                    : `border-transparent ${mutedText} hover:text-[#e6edf3]`
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Settings Content Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 vibevault-scrollbar">
        <div className="max-w-3xl space-y-5">
          {/* ===================== 1. APPEARANCE & EDITOR ===================== */}
          {activeTab === 'appearance' && (
            <>
              {/* Theme & Accent Card */}
              <div className={`rounded-lg border p-4 space-y-4 ${cardClass}`}>
                <div className="text-[12px] font-bold uppercase tracking-wider text-[#8b949e]">
                  Theme &amp; Accent
                </div>

                {/* Theme selector */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="vv-setting-theme-dark"
                    onClick={() => onUpdateSettings({ theme: 'dark' })}
                    className={`p-3 rounded-md border flex items-center justify-between cursor-pointer transition-colors ${
                      isDark
                        ? 'bg-[#0d1117] border-[#388bfd] text-[#f0f6fc]'
                        : 'bg-[#0d1117] border-[#30363d] text-[#c9d1d9] opacity-80 hover:opacity-100'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 text-xs font-semibold">
                      <Moon size={14} className="text-[#58a6ff]" />
                      <span>Dark Mode (GitHub)</span>
                    </span>
                    <span className="vibevault-mono text-[10px] text-[#8b949e]">#0d1117</span>
                  </button>

                  <button
                    type="button"
                    data-testid="vv-setting-theme-light"
                    onClick={() => onUpdateSettings({ theme: 'light' })}
                    className={`p-3 rounded-md border flex items-center justify-between cursor-pointer transition-colors ${
                      !isDark
                        ? 'bg-white border-[#0969da] text-[#1f2328]'
                        : 'bg-[#f6f8fa] border-[#30363d] text-[#1f2328] opacity-85 hover:opacity-100'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 text-xs font-semibold">
                      <Sun size={14} className="text-amber-500" />
                      <span>Light Mode</span>
                    </span>
                    <span className="vibevault-mono text-[10px] text-[#57606a]">#f6f8fa</span>
                  </button>
                </div>

                {/* Accent Swatches */}
                <div className="space-y-1.5">
                  <div className="text-[12px] font-semibold">Workspace Accent Color</div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(Object.keys(VIBEVAULT_ACCENTS) as VibeVaultAccentColor[]).map((key) => {
                      const item = VIBEVAULT_ACCENTS[key];
                      const selected = settings.accentColor === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          data-testid={`vv-setting-accent-${key}`}
                          onClick={() => onUpdateSettings({ accentColor: key })}
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md border text-[11.5px] font-medium cursor-pointer transition-colors ${
                            selected
                              ? isDark
                                ? 'bg-[#0d1117] border-[#e6edf3] text-[#f0f6fc]'
                                : 'bg-white border-[#1f2328] text-[#1f2328]'
                              : isDark
                              ? 'bg-[#0d1117]/60 border-[#30363d] text-[#8b949e] hover:text-[#e6edf3]'
                              : 'bg-white border-[#d0d7de] text-[#57606a]'
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: item.swatchHex }}
                          />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Typography & Live Code Preview */}
              <div className={`rounded-lg border p-4 space-y-4 ${cardClass}`}>
                <div className="text-[12px] font-bold uppercase tracking-wider text-[#8b949e]">
                  Code Typography &amp; Live Preview
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Font size */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-semibold">Font Size</span>
                      <span
                        className={`vibevault-mono text-[11px] ${
                          isDark ? accent.badgeDark : 'text-[#0969da]'
                        }`}
                      >
                        {settings.fontSize}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={11}
                      max={18}
                      step={1}
                      aria-label="Code font size"
                      data-testid="vv-setting-font-size"
                      value={settings.fontSize}
                      onChange={(e) => onUpdateSettings({ fontSize: Number(e.target.value) })}
                      style={{ accentColor: accent.swatchHex }}
                      className="w-full cursor-pointer"
                    />
                  </div>

                  {/* Line Height */}
                  <div className="space-y-1.5">
                    <div className="text-[12px] font-semibold">Line Height</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          [1.4, 'Tight'],
                          [1.6, 'Normal'],
                          [1.8, 'Relaxed'],
                        ] as const
                      ).map(([lh, label]) => (
                        <button
                          key={lh}
                          type="button"
                          onClick={() => onUpdateSettings({ lineHeight: lh })}
                          className={`py-1 rounded border text-[11px] font-medium cursor-pointer ${
                            settings.lineHeight === lh
                              ? 'bg-[#238636] border-[#2ea043] text-white'
                              : isDark
                              ? 'bg-[#0d1117] border-[#30363d] text-[#8b949e]'
                              : 'bg-white border-[#d0d7de] text-[#57606a]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* UI Density */}
                  <div className="space-y-1.5">
                    <div className="text-[12px] font-semibold">Sidebar Density</div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['compact', 'comfortable'] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => onUpdateSettings({ density: d })}
                          className={`py-1 rounded border text-[11px] font-medium capitalize cursor-pointer ${
                            settings.density === d
                              ? 'bg-[#238636] border-[#2ea043] text-white'
                              : isDark
                              ? 'bg-[#0d1117] border-[#30363d] text-[#8b949e]'
                              : 'bg-white border-[#d0d7de] text-[#57606a]'
                          }`}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Live Preview Box */}
                <div
                  className={`rounded-md border overflow-hidden vibevault-mono ${
                    isDark ? 'bg-[#1e1e1e] border-[#30363d]' : 'bg-white border-[#d0d7de]'
                  }`}
                  style={{
                    fontSize: `${settings.fontSize}px`,
                    lineHeight: settings.lineHeight,
                    fontVariantLigatures: settings.fontLigatures ? 'normal' : 'none',
                  }}
                >
                  <div className="flex bg-[#f85149]/15">
                    {settings.showLineNumbers && (
                      <span className="w-9 shrink-0 text-right pr-2.5 text-[#6e7681] select-none">1</span>
                    )}
                    <span className="w-4 text-center text-[#f85149]">-</span>
                    <span className={isDark ? 'text-[#ffdcd7]' : 'text-[#82071e]'}>
                      {'const ready = status !== "idle" && count >= 1;'}
                    </span>
                  </div>
                  <div className="flex bg-[#2ea043]/15">
                    {settings.showLineNumbers && (
                      <span className="w-9 shrink-0 text-right pr-2.5 text-[#6e7681] select-none">2</span>
                    )}
                    <span className="w-4 text-center text-[#3fb950]">+</span>
                    <span className={isDark ? 'text-[#aff5b4]' : 'text-[#116329]'}>
                      {'const ready = (a, b) => a === b && count >= 1;'}
                    </span>
                  </div>
                </div>

                {/* Toggles */}
                <div className="pt-1">
                  <ToggleRow
                    title="JetBrains Mono Font Ligatures"
                    description="Render programming arrows and operators (=>, ===, !==, >=) as clean ligatures."
                    checked={settings.fontLigatures}
                    onChange={(v) => onUpdateSettings({ fontLigatures: v })}
                    isDark={isDark}
                  />
                  <ToggleRow
                    title="Show Line Numbers"
                    description="Display line number gutters in Split Diff, Unified Diff, Clean Code, and Snippet Editor."
                    checked={settings.showLineNumbers}
                    onChange={(v) => onUpdateSettings({ showLineNumbers: v })}
                    isDark={isDark}
                  />
                  <ToggleRow
                    title="Show Bottom IDE Status Bar"
                    description="Display active file info, line count, Sync status, and keyboard shortcuts along the bottom edge."
                    checked={settings.showStatusBar}
                    onChange={(v) => onUpdateSettings({ showStatusBar: v })}
                    isDark={isDark}
                    testId="vv-setting-status-bar"
                  />
                </div>
              </div>
            </>
          )}

          {/* ===================== 2. TIMELINE & DIFFS ===================== */}
          {activeTab === 'timeline' && (
            <>
              <div className={`rounded-lg border p-4 space-y-4 ${cardClass}`}>
                <div className="text-[12px] font-bold uppercase tracking-wider text-[#8b949e]">
                  Diff Engine &amp; Timeline Defaults
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold block">Default Diff View Mode</label>
                    <select
                      value={settings.defaultDiffMode}
                      onChange={(e) =>
                        onUpdateSettings({
                          defaultDiffMode: e.target.value as VibeVaultSettings['defaultDiffMode'],
                        })
                      }
                      className={`w-full h-8 px-2.5 rounded-md border text-xs cursor-pointer focus:outline-none ${inputClass}`}
                    >
                      <option value="split">Split Diff (Side-by-Side)</option>
                      <option value="unified">Unified Diff</option>
                      <option value="code">Clean Code</option>
                      <option value="patch">Raw Patch</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold block">Default File Sort Order</label>
                    <select
                      value={settings.defaultFileSort}
                      onChange={(e) =>
                        onUpdateSettings({
                          defaultFileSort: e.target.value as VibeVaultSettings['defaultFileSort'],
                        })
                      }
                      className={`w-full h-8 px-2.5 rounded-md border text-xs cursor-pointer focus:outline-none ${inputClass}`}
                    >
                      <option value="recent">Most Recently Updated</option>
                      <option value="name">Filename (A-Z)</option>
                      <option value="versions">Version Count (Highest First)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold block">Diff Highlight Contrast</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ['soft', 'Soft Tint'],
                          ['high', 'High Contrast'],
                        ] as const
                      ).map(([cKey, label]) => (
                        <button
                          key={cKey}
                          type="button"
                          onClick={() => onUpdateSettings({ diffContrast: cKey })}
                          className={`h-8 rounded-md border text-xs font-medium cursor-pointer ${
                            settings.diffContrast === cKey
                              ? 'bg-[#238636] border-[#2ea043] text-white'
                              : isDark
                              ? 'bg-[#0d1117] border-[#30363d] text-[#8b949e]'
                              : 'bg-white border-[#d0d7de] text-[#57606a]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold block">Timestamp Format</label>
                    <select
                      value={settings.dateFormat}
                      onChange={(e) =>
                        onUpdateSettings({
                          dateFormat: e.target.value as VibeVaultSettings['dateFormat'],
                        })
                      }
                      className={`w-full h-8 px-2.5 rounded-md border text-xs cursor-pointer focus:outline-none ${inputClass}`}
                    >
                      <option value="eu">DD/MM/YYYY HH:mm (26/11/2026 20:11)</option>
                      <option value="iso">ISO YYYY-MM-DD HH:mm (2026-11-26 20:11)</option>
                      <option value="relative">Relative (5m ago, 2h ago)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <ToggleRow
                    title="Word Wrap Enabled by Default"
                    description="Wrap long lines cleanly inside the diff and code viewer without horizontal scrolling."
                    checked={settings.defaultWrapLines}
                    onChange={(v) => onUpdateSettings({ defaultWrapLines: v })}
                    isDark={isDark}
                  />
                  <ToggleRow
                    title="Ignore Whitespace Changes by Default"
                    description="Treat indentation and extra-space differences as unchanged when computing diffs."
                    checked={settings.defaultIgnoreWhitespace}
                    onChange={(v) => onUpdateSettings({ defaultIgnoreWhitespace: v })}
                    isDark={isDark}
                  />
                  <ToggleRow
                    title="Diagonal Hatched Padding in Split Diff"
                    description="Render classic Monaco-style diagonal stripes for empty opposite-side lines."
                    checked={settings.showDiffHatching}
                    onChange={(v) => onUpdateSettings({ showDiffHatching: v })}
                    isDark={isDark}
                  />
                </div>
              </div>

              {/* AI Model Tag Presets Manager */}
              <div className={`rounded-lg border p-4 space-y-3 ${cardClass}`}>
                <div className="text-[12px] font-bold uppercase tracking-wider text-[#8b949e]">
                  AI Model Presets &amp; Default Tag
                </div>

                <div className="space-y-1.5">
                  <label className="text-[12px] font-semibold block">Default Model Tag for New Files/Versions</label>
                  <select
                    value={settings.defaultModel}
                    onChange={(e) => onUpdateSettings({ defaultModel: e.target.value })}
                    className={`w-full sm:w-64 h-8 px-2.5 rounded-md border text-xs cursor-pointer focus:outline-none ${inputClass}`}
                  >
                    {settings.customModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {settings.customModels.map((model) => (
                    <span
                      key={model}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium border ${
                        isDark
                          ? 'bg-[#0d1117] border-[#30363d] text-[#c9d1d9]'
                          : 'bg-white border-[#d0d7de] text-[#1f2328]'
                      }`}
                    >
                      <span>{model}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${model}`}
                        onClick={() => handleRemoveModel(model)}
                        className="text-[#6e7681] hover:text-[#f85149] cursor-pointer"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>

                <form onSubmit={handleAddModel} className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newModelInput}
                    onChange={(e) => setNewModelInput(e.target.value)}
                    placeholder="Add custom AI model tag (e.g. Gemini 3 Pro, Qwen 2.5 Coder)..."
                    className={`flex-1 h-8 px-2.5 rounded-md border text-xs focus:outline-none ${inputClass}`}
                  />
                  <button
                    type="submit"
                    className="h-8 px-3 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Add</span>
                  </button>
                </form>
              </div>
            </>
          )}

          {/* ===================== 3. SNIPPET VAULT ===================== */}
          {activeTab === 'snippets' && (
            <div className={`rounded-lg border p-4 space-y-4 ${cardClass}`}>
              <div className="text-[12px] font-bold uppercase tracking-wider text-[#8b949e]">
                Snippet Vault Editor Preferences
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[12px] font-semibold block">Default Language</label>
                  <select
                    value={settings.defaultSnippetLanguage}
                    onChange={(e) => onUpdateSettings({ defaultSnippetLanguage: e.target.value })}
                    className={`w-full h-8 px-2.5 rounded-md border vibevault-mono text-xs cursor-pointer focus:outline-none ${inputClass}`}
                  >
                    {VIBEVAULT_LANGUAGES.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.id} ({l.label})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[12px] font-semibold block">Default Snippet Sort</label>
                  <select
                    value={settings.defaultSnippetSort}
                    onChange={(e) =>
                      onUpdateSettings({
                        defaultSnippetSort: e.target.value as VibeVaultSettings['defaultSnippetSort'],
                      })
                    }
                    className={`w-full h-8 px-2.5 rounded-md border text-xs cursor-pointer focus:outline-none ${inputClass}`}
                  >
                    <option value="updated">Last Updated</option>
                    <option value="title">Title (A-Z)</option>
                    <option value="language">Language</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[12px] font-semibold block">Tab Key Indentation</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['2', '2 sp'],
                        ['4', '4 sp'],
                        ['tab', 'Tab'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onUpdateSettings({ tabIndent: key })}
                        className={`h-8 rounded-md border vibevault-mono text-[11px] font-medium cursor-pointer ${
                          settings.tabIndent === key
                            ? 'bg-[#238636] border-[#2ea043] text-white'
                            : isDark
                            ? 'bg-[#0d1117] border-[#30363d] text-[#8b949e]'
                            : 'bg-white border-[#d0d7de] text-[#57606a]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <ToggleRow
                  title="Auto-Save Snippets While Typing"
                  description="Automatically commit snippet edits to aljami.db after a short pause without needing Ctrl+S."
                  checked={settings.autoSaveSnippets}
                  onChange={(v) => onUpdateSettings({ autoSaveSnippets: v })}
                  isDark={isDark}
                  testId="vv-setting-autosave"
                />
                {settings.autoSaveSnippets && (
                  <div
                    className={`py-2.5 border-b flex items-center justify-between gap-4 ${borderCol}`}
                  >
                    <span className={`text-[11.5px] ${mutedText}`}>Auto-save debounce delay</span>
                    <select
                      value={settings.autoSaveDelayMs}
                      onChange={(e) =>
                        onUpdateSettings({ autoSaveDelayMs: Number(e.target.value) })
                      }
                      className={`h-7 px-2 rounded border vibevault-mono text-[11.5px] cursor-pointer focus:outline-none ${inputClass}`}
                    >
                      <option value={800}>0.8s (Fast)</option>
                      <option value={1200}>1.2s (Balanced)</option>
                      <option value={2500}>2.5s (Calm)</option>
                    </select>
                  </div>
                )}
                <ToggleRow
                  title="Show Markdown Notes Box"
                  description="Display the explanation/links notes field above the snippet code editor."
                  checked={settings.showMarkdownNotes}
                  onChange={(v) => onUpdateSettings({ showMarkdownNotes: v })}
                  isDark={isDark}
                />
                <ToggleRow
                  title="Confirm Before Deleting Items"
                  description="Show a confirmation dialog before deleting files, versions, folders, or snippets."
                  checked={settings.confirmBeforeDelete}
                  onChange={(v) => onUpdateSettings({ confirmBeforeDelete: v })}
                  isDark={isDark}
                />
              </div>
            </div>
          )}

          {/* ===================== 4. STORAGE & BACKUP ===================== */}
          {activeTab === 'storage' && (
            <>
              <div className={`rounded-lg border p-4 space-y-4 ${cardClass}`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#8b949e]">
                    <Database size={14} className="text-[#3fb950]" />
                    <span>Unified SQLite Storage</span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#3fb950] vibevault-mono">
                    <CheckCircle2 size={12} />
                    WAL Journal Active
                  </span>
                </div>

                {/* Live Path Display */}
                <div
                  className={`px-3 py-2 rounded-md border flex items-center gap-2 text-xs vibevault-mono ${
                    isDark ? 'bg-[#0d1117] border-[#21262d]' : 'bg-white border-[#d0d7de]'
                  }`}
                >
                  <Folder size={13} className="text-[#e3b341] shrink-0" />
                  <span className="truncate">
                    {stats ? `${stats.activeVaultPath} / ${stats.dbFile}` : 'aljami.db (SQLite)'}
                  </span>
                </div>

                {/* 4 Stat Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    ['Tracked Files', stats?.filesCount ?? '—'],
                    ['File Versions', stats?.versionsCount ?? '—'],
                    ['Saved Snippets', stats?.snippetsCount ?? '—'],
                    ['Folders', stats?.foldersCount ?? '—'],
                  ].map(([label, value]) => (
                    <div
                      key={String(label)}
                      className={`p-3 rounded-md border ${
                        isDark ? 'bg-[#0d1117] border-[#21262d]' : 'bg-white border-[#d0d7de]'
                      }`}
                    >
                      <div className={`text-[10.5px] uppercase ${mutedText}`}>{label}</div>
                      <div className="text-lg font-bold vibevault-mono mt-0.5">{value}</div>
                    </div>
                  ))}
                </div>

                {/* Backup / Portability Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={vibeVaultService.getExportJsonUrl()}
                    className="h-8 px-3 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Download size={13} />
                    <span>Export VibeVault JSON</span>
                  </a>

                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => importJsonRef.current?.click()}
                    className={`h-8 px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      isDark
                        ? 'bg-[#21262d] border-[#30363d] text-[#c9d1d9] hover:bg-[#30363d]'
                        : 'bg-white border-[#d0d7de] text-[#1f2328] hover:bg-[#eaeef2]'
                    }`}
                  >
                    <Upload size={13} />
                    <span>{importing ? 'Importing...' : 'Import / Merge VibeVault JSON'}</span>
                  </button>

                  <a
                    href="/api/backup/universal"
                    className={`h-8 px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                      isDark
                        ? 'bg-[#0d1117] border-[#30363d] text-[#c9d1d9] hover:bg-[#21262d]'
                        : 'bg-white border-[#d0d7de] text-[#1f2328] hover:bg-[#eaeef2]'
                    }`}
                  >
                    <Download size={13} />
                    <span>Full Vault Backup (.zip)</span>
                  </a>
                </div>
              </div>

              {/* Reset Preferences */}
              <div className={`rounded-lg border p-4 flex items-center justify-between gap-4 ${cardClass}`}>
                <div>
                  <div className="text-[12.5px] font-semibold">Reset VibeVault Preferences</div>
                  <div className={`text-[11px] mt-0.5 ${mutedText}`}>
                    Restore appearance, diff defaults, and editor preferences to factory defaults. Your files and snippets are never deleted.
                  </div>
                </div>
                {confirmReset ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="h-8 px-2.5 rounded-md bg-[#21262d] text-xs text-[#c9d1d9] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetSettings();
                        setConfirmReset(false);
                      }}
                      className="h-8 px-3 rounded-md bg-[#da3633] hover:bg-[#f85149] text-white text-xs font-semibold cursor-pointer"
                    >
                      Confirm Reset
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className={`h-8 px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                      isDark
                        ? 'bg-[#0d1117] border-[#30363d] text-[#f85149] hover:bg-[#f85149]/10'
                        : 'bg-white border-[#d0d7de] text-[#cf222e] hover:bg-[#ffebe9]'
                    }`}
                  >
                    <RotateCcw size={12} />
                    <span>Reset Defaults</span>
                  </button>
                )}
              </div>
            </>
          )}

          {/* ===================== 5. SHORTCUTS ===================== */}
          {activeTab === 'shortcuts' && (
            <div className={`rounded-lg border p-4 space-y-3 ${cardClass}`}>
              <div className="text-[12px] font-bold uppercase tracking-wider text-[#8b949e]">
                Keyboard Shortcuts
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {[
                  ['Ctrl + N', 'Create new Tracked File or Snippet'],
                  ['Ctrl + S', 'Add new File Version or Save Snippet'],
                  ['Ctrl + F', 'Focus Search / Filter box'],
                  ['Ctrl + D', 'Toggle Dark / Light Theme'],
                  ['Tab', 'Insert configured indentation inside code editor'],
                  ['Esc', 'Close active modal or menu'],
                ].map(([keys, desc]) => (
                  <div
                    key={keys}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-md border ${
                      isDark ? 'bg-[#0d1117] border-[#21262d]' : 'bg-white border-[#d0d7de]'
                    }`}
                  >
                    <span className={mutedText}>{desc}</span>
                    <kbd
                      className={`vibevault-mono text-[10.5px] px-2 py-0.5 rounded shrink-0 ${
                        isDark ? 'bg-[#21262d] text-[#e6edf3]' : 'bg-[#eaeef2] text-[#1f2328]'
                      }`}
                    >
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
