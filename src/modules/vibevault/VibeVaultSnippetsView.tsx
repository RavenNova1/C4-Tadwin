import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Folder as FolderIcon,
  MoreHorizontal,
  Pin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  VibeVaultFolder,
  VibeVaultSnippet,
  vibeVaultService,
} from '../../services/vibeVaultService';
import {
  VIBEVAULT_LANGUAGES,
  inferLanguageFromFilename,
} from '../../utils/vibeVaultDiff';
import type { VibeVaultStatusInfo } from './VibeVaultWorkspace';
import {
  VibeVaultSettings,
  getTabIndentString,
  getVibeVaultAccent,
} from './vibeVaultConfig';

interface VibeVaultSnippetsViewProps {
  settings: VibeVaultSettings;
  onToast: (msg: string) => void;
  onCountChange?: (count: number) => void;
  onStatusChange?: (info: VibeVaultStatusInfo) => void;
  shortcutSignal?: { action: 'new' | 'save' | 'search'; seq: number; targetView?: 'files' | 'snippets' } | null;
}

function parseCommaTags(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ).slice(0, 20);
}

export const VibeVaultSnippetsView: React.FC<VibeVaultSnippetsViewProps> = ({
  settings,
  onToast,
  onCountChange,
  onStatusChange,
  shortcutSignal,
}) => {
  const isDark = settings.theme === 'dark';
  const accent = getVibeVaultAccent(settings.accentColor);

  const [folders, setFolders] = useState<VibeVaultFolder[]>([]);
  const [snippets, setSnippets] = useState<VibeVaultSnippet[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [languageFilter, setLanguageFilter] = useState<string>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'title' | 'language'>(
    settings.defaultSnippetSort
  );
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [openSnippetMenuId, setOpenSnippetMenuId] = useState<string | null>(null);

  // Active editor state
  const [selectedSnippetId, setSelectedSnippetId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftLanguage, setDraftLanguage] = useState(settings.defaultSnippetLanguage || 'bash');
  const [draftCode, setDraftCode] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [draftFolderId, setDraftFolderId] = useState<string | null>(null);
  const [tagsText, setTagsText] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const editSeqRef = useRef(0);

  useEffect(() => {
    if (isDirty) {
      editSeqRef.current += 1;
    }
  }, [isDirty, draftTitle, draftLanguage, draftCode, draftNote, draftFolderId, tagsText]);
  const [saving, setSaving] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  useEffect(() => {
    setSortBy(settings.defaultSnippetSort);
  }, [settings.defaultSnippetSort]);

  const [folderModal, setFolderModal] = useState<{
    mode: 'create' | 'rename';
    folderId?: string;
    parentId?: string | null;
    name: string;
  } | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'snippet' | 'folder';
    id: string;
    label: string;
  } | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = () => setOpenSnippetMenuId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const loadSnippetIntoEditor = useCallback(
    (snip: VibeVaultSnippet | null) => {
      if (!snip) {
        setSelectedSnippetId(null);
        setDraftTitle('');
        setDraftLanguage(settings.defaultSnippetLanguage || 'bash');
        setDraftCode('');
        setDraftNote('');
        setDraftFolderId(null);
        setTagsText('');
        setIsDirty(false);
        return;
      }
      setSelectedSnippetId(snip.id);
      setDraftTitle(snip.title);
      setDraftLanguage(snip.language);
      setDraftCode(snip.code);
      setDraftNote(snip.note);
      setDraftFolderId(snip.folderId);
      setTagsText((snip.tags || []).join(', '));
      setIsDirty(false);
    },
    [settings.defaultSnippetLanguage]
  );

  const loadData = useCallback(async () => {
    try {
      const [fList, sList] = await Promise.all([
        vibeVaultService.listFolders('snippets'),
        vibeVaultService.listSnippets({ includeArchived: true }),
      ]);
      setFolders(fList);
      setSnippets(sList);
      onCountChange?.(sList.filter((s) => !s.isArchived).length);
      setSelectedSnippetId((prev) => {
        if (prev && sList.some((s) => s.id === prev)) return prev;
        const first = sList.find((s) => !s.isArchived) || sList[0] || null;
        if (first) {
          setDraftTitle(first.title);
          setDraftLanguage(first.language);
          setDraftCode(first.code);
          setDraftNote(first.note);
          setDraftFolderId(first.folderId);
          setTagsText((first.tags || []).join(', '));
          setIsDirty(false);
          return first.id;
        }
        return null;
      });
    } catch (err: any) {
      onToast(err?.message || 'Failed to load snippets');
    }
  }, [onToast, onCountChange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedSnippet = useMemo(
    () => snippets.find((s) => s.id === selectedSnippetId) || null,
    [snippets, selectedSnippetId]
  );

  const visibleSnippets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = snippets.filter((s) => {
      if (!showArchived && s.isArchived) return false;
      if (pinnedOnly && !s.isPinned) return false;
      if (selectedFolderId && s.folderId !== selectedFolderId) return false;
      if (languageFilter !== 'all' && s.language.toLowerCase() !== languageFilter) return false;
      if (q) {
        const hay = `${s.title} ${s.code} ${s.note} ${s.language} ${s.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'language') return a.language.localeCompare(b.language);
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [snippets, showArchived, pinnedOnly, selectedFolderId, languageFilter, searchQuery, sortBy]);

  const folderCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of snippets) {
      if (!showArchived && s.isArchived) continue;
      if (s.folderId) {
        counts[s.folderId] = (counts[s.folderId] || 0) + 1;
      }
    }
    return counts;
  }, [snippets, showArchived]);

  const totalNonArchivedCount = useMemo(
    () => snippets.filter((s) => (showArchived ? true : !s.isArchived)).length,
    [snippets, showArchived]
  );

  const lineCount = useMemo(
    () => (draftCode ? draftCode.replace(/\r\n/g, '\n').split('\n').length : 1),
    [draftCode]
  );

  // Sync bottom status bar
  useEffect(() => {
    onStatusChange?.({
      label: draftTitle.trim() || 'New Snippet',
      meta: `${lineCount} lines · ${draftCode.length} chars`,
      encoding: 'UTF-8',
    });
  }, [draftTitle, lineCount, draftCode.length, onStatusChange]);

  const handleSaveSnippet = useCallback(async () => {
    const saveSeq = editSeqRef.current;
    const title = draftTitle.trim() || 'Untitled Snippet';
    const tags = parseCommaTags(tagsText);
    setSaving(true);
    try {
      if (selectedSnippetId) {
        await vibeVaultService.patchSnippet(selectedSnippetId, {
          title,
          language: draftLanguage,
          code: draftCode,
          note: draftNote,
          tags,
          folderId: draftFolderId,
        });
        onToast(`Saved "${title}"`);
      } else {
        const created = await vibeVaultService.saveSnippet({
          title,
          language: draftLanguage,
          code: draftCode,
          note: draftNote,
          tags,
          folderId: draftFolderId,
        });
        setSelectedSnippetId(created.id);
        onToast(`Created snippet "${created.title}"`);
      }
      if (editSeqRef.current === saveSeq) {
        setIsDirty(false);
      }
      await loadData();
    } catch (err: any) {
      onToast(err?.message || 'Failed to save snippet');
    } finally {
      setSaving(false);
    }
  }, [
    draftTitle,
    tagsText,
    selectedSnippetId,
    draftLanguage,
    draftCode,
    draftNote,
    draftFolderId,
    loadData,
    onToast,
  ]);

  const handleNewSnippet = useCallback(() => {
    if (isDirty && selectedSnippetId) {
      void handleSaveSnippet();
    }
    loadSnippetIntoEditor(null);
    setDraftFolderId(selectedFolderId);
    setIsDirty(true);
  }, [isDirty, selectedSnippetId, handleSaveSnippet, loadSnippetIntoEditor, selectedFolderId]);

  const lastShortcutSeqRef = useRef<number>(0);

  // Respond to global keyboard shortcuts cleanly (deduplicated by seq & targetView)
  useEffect(() => {
    if (!shortcutSignal || shortcutSignal.seq === lastShortcutSeqRef.current) return;
    if (shortcutSignal.targetView && shortcutSignal.targetView !== 'snippets') return;
    lastShortcutSeqRef.current = shortcutSignal.seq;
    if (shortcutSignal.action === 'new') {
      handleNewSnippet();
    } else if (shortcutSignal.action === 'save') {
      void handleSaveSnippet();
    } else if (shortcutSignal.action === 'search') {
      searchInputRef.current?.focus();
    }
  }, [shortcutSignal, handleNewSnippet, handleSaveSnippet]);

  // Debounced auto-save for existing snippets when enabled in Settings
  useEffect(() => {
    if (!settings.autoSaveSnippets || !isDirty || !selectedSnippetId || saving) return;
    const timer = window.setTimeout(() => {
      void handleSaveSnippet();
    }, settings.autoSaveDelayMs);
    return () => window.clearTimeout(timer);
  }, [
    settings.autoSaveSnippets,
    settings.autoSaveDelayMs,
    isDirty,
    selectedSnippetId,
    saving,
    handleSaveSnippet,
  ]);

  const handleCopySnippet = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 1500);
      onToast('Copied snippet to clipboard');
    } catch {
      onToast('Clipboard access blocked');
    }
  };

  const handleDuplicate = async (snip: VibeVaultSnippet) => {
    try {
      const dup = await vibeVaultService.duplicateSnippet(snip.id);
      await loadData();
      loadSnippetIntoEditor(dup);
      onToast(`Duplicated "${snip.title}"`);
    } catch (err: any) {
      onToast(err?.message || 'Failed to duplicate snippet');
    }
  };

  const handleTogglePin = async (snip: VibeVaultSnippet) => {
    try {
      await vibeVaultService.patchSnippet(snip.id, { isPinned: !snip.isPinned });
      await loadData();
    } catch (err: any) {
      onToast(err?.message || 'Failed to toggle pin');
    }
  };

  const handleToggleArchive = async (snip: VibeVaultSnippet) => {
    try {
      await vibeVaultService.patchSnippet(snip.id, { isArchived: !snip.isArchived });
      await loadData();
      onToast(snip.isArchived ? 'Restored snippet' : 'Archived snippet');
    } catch (err: any) {
      onToast(err?.message || 'Failed to archive snippet');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const lang = inferLanguageFromFilename(file.name);
      const created = await vibeVaultService.saveSnippet({
        title: file.name,
        language: lang,
        code: text,
        note: `Imported from ${file.name}`,
        tags: [lang],
        folderId: selectedFolderId,
      });
      await loadData();
      loadSnippetIntoEditor(created);
      onToast(`Imported "${file.name}"`);
    } catch (err: any) {
      onToast(err?.message || 'Import failed');
    }
  };

  const handleSaveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderModal || !folderModal.name.trim()) return;
    try {
      if (folderModal.mode === 'create') {
        await vibeVaultService.createFolder({
          name: folderModal.name.trim(),
          kind: 'snippets',
          parentId: folderModal.parentId ?? null,
        });
        onToast(`Created folder "${folderModal.name.trim()}"`);
      } else if (folderModal.folderId) {
        await vibeVaultService.updateFolder(folderModal.folderId, {
          name: folderModal.name.trim(),
        });
        onToast('Folder renamed');
      }
      setFolderModal(null);
      await loadData();
    } catch (err: any) {
      onToast(err?.message || 'Folder operation failed');
    }
  };

  const executeDelete = async (target: { kind: 'snippet' | 'folder'; id: string; label: string }) => {
    try {
      if (target.kind === 'folder') {
        const deletedIds = new Set<string>([target.id]);
        let added = true;
        while (added) {
          added = false;
          for (const f of folders) {
            if (f.parentId && deletedIds.has(f.parentId) && !deletedIds.has(f.id)) {
              deletedIds.add(f.id);
              added = true;
            }
          }
        }
        await vibeVaultService.deleteFolder(target.id);
        if (selectedFolderId && deletedIds.has(selectedFolderId)) setSelectedFolderId(null);
        await loadData();
        onToast('Folder deleted');
      } else {
        await vibeVaultService.deleteSnippet(target.id);
        if (selectedSnippetId === target.id) {
          loadSnippetIntoEditor(null);
        }
        await loadData();
        onToast('Snippet deleted');
      }
    } catch (err: any) {
      onToast(err?.message || 'Delete failed');
    } finally {
      setConfirmDelete(null);
    }
  };

  const requestDelete = (target: { kind: 'snippet' | 'folder'; id: string; label: string }) => {
    if (!settings.confirmBeforeDelete) {
      void executeDelete(target);
      return;
    }
    setConfirmDelete(target);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    await executeDelete(confirmDelete);
  };

  const handleCodeTabKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const target = e.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const indent = getTabIndentString(settings.tabIndent);
    const next = draftCode.slice(0, start) + indent + draftCode.slice(end);
    setDraftCode(next);
    setIsDirty(true);
    requestAnimationFrame(() => {
      target.selectionStart = target.selectionEnd = start + indent.length;
    });
  };

  const renderFolderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const children = folders.filter((f) => (f.parentId ?? null) === parentId);
    return children.map((folder) => {
      const hasChildren = folders.some((c) => c.parentId === folder.id);
      const isExpanded = expandedFolders[folder.id] ?? true;
      const isSelected = selectedFolderId === folder.id;
      const count = folderCounts[folder.id] || 0;

      return (
        <div key={folder.id}>
          <div
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className={`group flex items-center justify-between pr-2 py-1 rounded text-[12px] cursor-pointer transition-colors ${
              isSelected
                ? isDark
                  ? 'bg-[#161b22] text-[#f0f6fc]'
                  : 'bg-[#ddf4ff] text-[#0969da]'
                : isDark
                ? 'text-[#c9d1d9] hover:bg-[#161b22]/70'
                : 'text-[#1f2328] hover:bg-[#eaeef2]'
            }`}
            onClick={() => setSelectedFolderId(folder.id)}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedFolders((prev) => ({ ...prev, [folder.id]: !isExpanded }));
                  }}
                  className="text-[#6e7681] hover:text-[#e6edf3] cursor-pointer"
                >
                  {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                </button>
              ) : null}
              <FolderIcon size={13} className="text-[#e3b341] fill-[#e3b341]/25 shrink-0" />
              <span className="truncate">{folder.name}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <div className="hidden group-hover:flex items-center gap-0.5">
                <button
                  type="button"
                  title="New subfolder"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFolderModal({ mode: 'create', parentId: folder.id, name: '' });
                  }}
                  className="p-0.5 text-[#8b949e] hover:text-[#58a6ff] cursor-pointer"
                >
                  <Plus size={11} />
                </button>
                <button
                  type="button"
                  title="Rename folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFolderModal({ mode: 'rename', folderId: folder.id, name: folder.name });
                  }}
                  className={`p-0.5 text-[#8b949e] cursor-pointer ${
                    isDark ? 'hover:text-white' : 'hover:text-[#1f2328]'
                  }`}
                >
                  <Edit3 size={10} />
                </button>
                <button
                  type="button"
                  title="Delete folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestDelete({ kind: 'folder', id: folder.id, label: folder.name });
                  }}
                  className="p-0.5 text-[#8b949e] hover:text-[#f85149] cursor-pointer"
                >
                  <Trash2 size={10} />
                </button>
              </div>
              <span className="vibevault-mono text-[10.5px] text-[#6e7681] group-hover:hidden">
                {count}
              </span>
            </div>
          </div>
          {hasChildren && isExpanded && renderFolderTree(folder.id, depth + 1)}
        </div>
      );
    });
  };

  const panelBg = isDark ? 'bg-[#0d1117]' : 'bg-[#ffffff]';
  const inputBg = isDark
    ? 'bg-[#161b22] border-[#30363d] text-[#e6edf3] placeholder:text-[#6e7681] focus:border-[#58a6ff]'
    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328] placeholder:text-[#656d76] focus:border-[#0969da]';
  const borderCol = isDark ? 'border-[#21262d]' : 'border-[#d0d7de]';
  const codeBg = isDark ? 'bg-[#1e1e1e] border-[#30363d]' : 'bg-[#ffffff] border-[#d0d7de]';
  const codeStyle: React.CSSProperties = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    fontVariantLigatures: settings.fontLigatures ? 'normal' : 'none',
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
      <input
        ref={importInputRef}
        type="file"
        className="hidden"
        accept=".ts,.tsx,.js,.jsx,.py,.php,.java,.kt,.swift,.rs,.go,.cpp,.c,.sql,.css,.html,.json,.yml,.yaml,.sh,.md,.txt"
        onChange={handleImportFile}
      />

      {/* PANEL A: Left Snippets & Folders List (exact match to Screenshot 2) */}
      <aside className={`w-[255px] shrink-0 flex flex-col border-r ${panelBg} ${borderCol}`}>
        {/* Top Row: SNIPPETS (N) | Import + green + NEW */}
        <div className="px-3 pt-2.5 pb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#8b949e]">
            SNIPPETS ({totalNonArchivedCount})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className={`h-7 px-2 rounded-md border text-[11.5px] font-medium transition-colors cursor-pointer ${
                isDark
                  ? 'bg-[#161b22] border-[#30363d] text-[#c9d1d9] hover:bg-[#21262d]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328] hover:bg-[#eaeef2]'
              }`}
            >
              Import
            </button>
            <button
              type="button"
              data-testid="vibevault-new-snippet-btn"
              onClick={handleNewSnippet}
              className="h-7 px-2.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Plus size={13} strokeWidth={2.5} />
              <span>NEW</span>
            </button>
          </div>
        </div>

        {/* Search + Sort Row */}
        <div className="px-3 pb-2 flex items-center gap-1.5">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search snippets / tags..."
            className={`flex-1 min-w-0 h-7 px-2.5 rounded-md border text-[11.5px] focus:outline-none ${inputBg}`}
          />
          <select
            aria-label="Sort snippets"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'updated' | 'title' | 'language')}
            className={`h-7 px-1.5 rounded-md border text-[11px] focus:outline-none cursor-pointer ${inputBg}`}
          >
            <option value="updated">Updated</option>
            <option value="title">Title</option>
            <option value="language">Lang</option>
          </select>
        </div>

        {/* Language Dropdown + Pinned Checkbox Row */}
        <div className="px-3 pb-2.5 flex items-center gap-2">
          <select
            aria-label="Filter by language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className={`flex-1 min-w-0 h-7 px-2 rounded-md border text-[11.5px] focus:outline-none cursor-pointer ${inputBg}`}
          >
            <option value="all">All languages</option>
            {VIBEVAULT_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.id}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#8b949e] cursor-pointer shrink-0 select-none">
            <input
              type="checkbox"
              checked={pinnedOnly}
              onChange={(e) => setPinnedOnly(e.target.checked)}
              className="accent-[#388bfd] cursor-pointer"
            />
            <span>Pinned</span>
          </label>
        </div>

        {/* Folders Tree */}
        <div className={`px-2 py-1.5 border-t ${borderCol} space-y-0.5 max-h-[165px] overflow-y-auto vibevault-scrollbar`}>
          <button
            type="button"
            onClick={() => setSelectedFolderId(null)}
            className={`w-full flex items-center justify-between px-2 py-1 rounded text-[12px] font-medium cursor-pointer transition-colors ${
              selectedFolderId === null
                ? isDark
                  ? 'bg-[#161b22] text-[#f0f6fc]'
                  : 'bg-[#ddf4ff] text-[#0969da]'
                : isDark
                ? 'text-[#c9d1d9] hover:bg-[#161b22]/60'
                : 'text-[#1f2328] hover:bg-[#eaeef2]'
            }`}
          >
            <span>All</span>
            <span className="vibevault-mono text-[10.5px] text-[#6e7681]">
              {totalNonArchivedCount}
            </span>
          </button>

          {renderFolderTree(null, 0)}

          <button
            type="button"
            onClick={() => setFolderModal({ mode: 'create', parentId: null, name: '' })}
            className={`w-full text-left px-2 py-1 text-[11.5px] transition-colors cursor-pointer ${
              isDark ? 'text-[#6e7681] hover:text-[#c9d1d9]' : 'text-[#656d76] hover:text-[#1f2328]'
            }`}
          >
            + New folder
          </button>
        </div>

        {/* Show archived checkbox */}
        <div className={`px-3 py-2 border-y ${borderCol}`}>
          <label className="inline-flex items-center gap-2 text-[11.5px] text-[#8b949e] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="accent-[#388bfd] cursor-pointer"
            />
            <span>Show archived</span>
          </label>
        </div>

        {/* Snippet Cards List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1 vibevault-scrollbar">
          {visibleSnippets.length === 0 ? (
            <div className="text-center py-10 px-3 text-[11.5px] text-[#6e7681]">
              No snippets found. Click <span className="text-[#3fb950] font-semibold">+ NEW</span> to create one.
            </div>
          ) : (
            visibleSnippets.map((snip) => {
              const active = snip.id === selectedSnippetId;
              return (
                <div
                  key={snip.id}
                  onClick={() => {
                    if (snip.id !== selectedSnippetId && isDirty && selectedSnippetId) {
                      void handleSaveSnippet();
                    }
                    loadSnippetIntoEditor(snip);
                  }}
                  className={`relative group px-3 ${
                    settings.density === 'compact' ? 'py-1.5' : 'py-2.5'
                  } rounded-md border cursor-pointer transition-colors ${
                    active
                      ? isDark
                        ? `bg-[#161b22] ${accent.ringClass}`
                        : 'bg-[#f6f8fa] border-[#0969da]/50'
                      : 'border-transparent hover:bg-[#161b22]/55'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {snip.isPinned && <Pin size={10} className="text-[#e3b341] shrink-0" />}
                      <span
                        className={`text-[12.5px] font-medium truncate ${
                          isDark ? 'text-[#e6edf3]' : 'text-[#1f2328]'
                        }`}
                      >
                        {snip.title}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={`Actions for ${snip.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenSnippetMenuId((cur) => (cur === snip.id ? null : snip.id));
                      }}
                      className="p-0.5 rounded text-[#6e7681] hover:text-[#e6edf3] hover:bg-[#21262d] cursor-pointer shrink-0"
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </div>

                  <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`vibevault-mono text-[10.5px] px-2 py-0.5 rounded ${
                        isDark
                          ? 'bg-[#21262d] text-[#8b949e]'
                          : 'bg-[#eaeef2] text-[#57606a]'
                      }`}
                    >
                      {snip.language.toLowerCase()}
                    </span>
                  </div>

                  {openSnippetMenuId === snip.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute right-2 top-8 z-40 w-40 rounded-md border shadow-xl py-1 text-xs ${
                        isDark
                          ? 'bg-[#161b22] border-[#30363d] text-[#c9d1d9]'
                          : 'bg-white border-[#d0d7de] text-[#1f2328]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenSnippetMenuId(null);
                          void handleCopySnippet(snip.code);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Copy size={12} />
                        <span>Copy Snippet</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenSnippetMenuId(null);
                          void handleTogglePin(snip);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Pin size={12} />
                        <span>{snip.isPinned ? 'Unpin' : 'Pin'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenSnippetMenuId(null);
                          void handleDuplicate(snip);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Copy size={12} />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenSnippetMenuId(null);
                          void handleToggleArchive(snip);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Archive size={12} />
                        <span>{snip.isArchived ? 'Unarchive' : 'Archive'}</span>
                      </button>
                      <div className={`my-1 border-t ${borderCol}`} />
                      <button
                        type="button"
                        onClick={() => {
                          setOpenSnippetMenuId(null);
                          requestDelete({ kind: 'snippet', id: snip.id, label: snip.title });
                        }}
                        className="w-full px-3 py-1.5 text-left text-[#f85149] hover:bg-[#f85149]/10 flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 size={12} />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* PANEL B: Right Clean Spacious Snippet Editor (exact match to Screenshot 2) */}
      <section className={`flex-1 min-w-0 min-h-0 flex flex-col p-3.5 gap-2.5 overflow-hidden ${panelBg}`}>
        {/* Row 1: Title Input + Compact Language Select */}
        <div className="flex items-center gap-2 shrink-0">
          <input
            type="text"
            data-testid="vibevault-snippet-title-input"
            value={draftTitle}
            onChange={(e) => {
              setDraftTitle(e.target.value);
              setIsDirty(true);
            }}
            placeholder="Snippet title (e.g. WHM Clashy Server Update Snippet)..."
            className={`flex-1 min-w-0 h-9 px-3 rounded-md border text-[13px] font-medium focus:outline-none ${inputBg}`}
          />
          <select
            aria-label="Snippet language"
            value={draftLanguage}
            onChange={(e) => {
              setDraftLanguage(e.target.value);
              setIsDirty(true);
            }}
            className={`w-[104px] shrink-0 h-9 px-2.5 rounded-md border vibevault-mono text-[12px] focus:outline-none cursor-pointer ${inputBg}`}
          >
            {VIBEVAULT_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.id}
              </option>
            ))}
          </select>
        </div>

        {/* Row 2: Comma-Separated Tags Input */}
        <input
          type="text"
          data-testid="vibevault-snippet-tags-input"
          value={tagsText}
          onChange={(e) => {
            setTagsText(e.target.value);
            setIsDirty(true);
          }}
          placeholder="tags, comma, separated"
          className={`w-full shrink-0 h-8 px-3 rounded-md border text-[12px] focus:outline-none ${inputBg}`}
        />

        {/* Row 3: Markdown Notes Textarea (toggleable in Settings) */}
        {settings.showMarkdownNotes && (
          <textarea
            rows={3}
            value={draftNote}
            onChange={(e) => {
              setDraftNote(e.target.value);
              setIsDirty(true);
            }}
            placeholder="Markdown notes — explanation, links, API key names (not values)..."
            className={`w-full shrink-0 px-3 py-2 rounded-md border vibevault-mono text-[12px] leading-relaxed resize-y min-h-[68px] max-h-[160px] focus:outline-none vibevault-scrollbar ${inputBg}`}
          />
        )}

        {/* Main Code Surface with Line Numbers + Floating Copy Snippet + Bottom-Left Lines/Chars Counter */}
        <div className={`relative flex-1 min-h-0 flex rounded-md border overflow-hidden ${codeBg}`}>
          {/* Synchronized Line Numbers Gutter */}
          {settings.showLineNumbers && (
            <div
              ref={gutterRef}
              style={codeStyle}
              className={`w-11 shrink-0 py-3 pr-3 text-right vibevault-mono select-none overflow-hidden ${
                isDark ? 'text-[#6e7681]' : 'text-[#8c959f]'
              }`}
            >
              {Array.from({ length: Math.max(lineCount, 12) }, (_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
          )}

          {/* Code Textarea */}
          <textarea
            data-testid="vibevault-snippet-code-textarea"
            value={draftCode}
            style={codeStyle}
            wrap={settings.defaultWrapLines ? 'soft' : 'off'}
            onKeyDown={handleCodeTabKey}
            onScroll={(e) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
            onChange={(e) => {
              setDraftCode(e.target.value);
              setIsDirty(true);
            }}
            spellCheck={false}
            placeholder="// Paste or write your reusable snippet here..."
            className={`flex-1 min-w-0 h-full py-3 ${
              settings.showLineNumbers ? 'pl-2' : 'pl-3.5'
            } pr-32 bg-transparent vibevault-mono focus:outline-none resize-none vibevault-scrollbar select-text ${
              settings.defaultWrapLines ? '' : 'whitespace-pre overflow-x-auto '
            }${
              isDark ? 'text-[#d4d4d4] placeholder:text-[#484f58]' : 'text-[#24292f] placeholder:text-[#8c959f]'
            }`}
          />

          {/* Floating Top-Right Copy Snippet Button */}
          <button
            type="button"
            onClick={() => void handleCopySnippet(draftCode)}
            className={`absolute top-2.5 right-3 h-7 px-2.5 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              isDark
                ? 'bg-[#21262d] border-[#30363d] text-[#e6edf3] hover:bg-[#30363d]'
                : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328] hover:bg-[#eaeef2]'
            }`}
          >
            {copiedSnippet && <Check size={12} className="text-[#3fb950]" />}
            <span>{copiedSnippet ? 'Copied!' : 'Copy Snippet'}</span>
          </button>

          {/* Bottom-Left Subtle Lines & Chars Pill */}
          <div
            className={`absolute bottom-2 left-2.5 px-2 py-0.5 rounded text-[10.5px] vibevault-mono pointer-events-none ${
              isDark ? 'bg-[#161b22]/90 text-[#6e7681]' : 'bg-[#f6f8fa]/90 text-[#656d76]'
            }`}
          >
            {lineCount} lines · {draftCode.length} chars
          </div>
        </div>

        {/* Bottom Footer Row: Delete + Export to file... + Folder | Saved / Save */}
        <div className="shrink-0 pt-0.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {selectedSnippet && (
              <button
                type="button"
                onClick={() =>
                  requestDelete({
                    kind: 'snippet',
                    id: selectedSnippet.id,
                    label: selectedSnippet.title,
                  })
                }
                className={`h-8 px-3 rounded-md border text-[12px] font-medium text-[#f85149] transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-[#161b22] border-[#30363d] hover:bg-[#f85149]/10'
                    : 'bg-[#f6f8fa] border-[#d0d7de] hover:bg-[#ffebe9]'
                }`}
              >
                Delete
              </button>
            )}

            {selectedSnippet && (
              <a
                href={vibeVaultService.getSnippetExportUrl(selectedSnippet.id)}
                className={`h-8 px-3 rounded-md border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                  isDark
                    ? 'bg-[#161b22] border-[#30363d] text-[#c9d1d9] hover:bg-[#21262d]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328] hover:bg-[#eaeef2]'
                }`}
              >
                <Download size={12} />
                <span>Export to file...</span>
              </a>
            )}

            <select
              aria-label="Snippet folder"
              value={draftFolderId || ''}
              onChange={(e) => {
                setDraftFolderId(e.target.value || null);
                setIsDirty(true);
              }}
              className={`h-8 px-2.5 rounded-md border text-[11.5px] focus:outline-none cursor-pointer ${inputBg}`}
            >
              <option value="">Folder: None</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  Folder: {f.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            data-testid="vibevault-save-snippet-btn"
            disabled={saving}
            onClick={() => void handleSaveSnippet()}
            className={`h-8 px-4 rounded-md border text-[12px] font-semibold transition-colors cursor-pointer ${
              isDirty || !selectedSnippetId
                ? 'bg-[#238636] hover:bg-[#2ea043] border-[#2ea043] text-white'
                : isDark
                ? 'bg-[#161b22] border-[#30363d] text-[#8b949e] hover:text-[#e6edf3]'
                : 'bg-[#f6f8fa] border-[#d0d7de] text-[#57606a]'
            }`}
          >
            {saving ? 'Saving...' : isDirty || !selectedSnippetId ? 'Save' : 'Saved'}
          </button>
        </div>
      </section>

      {/* Folder Modal */}
      {folderModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setFolderModal(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveFolder}
            className={`w-full max-w-sm rounded-lg border shadow-2xl p-4 space-y-3 ${
              isDark ? 'bg-[#161b22] border-[#30363d]' : 'bg-white border-[#d0d7de]'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {folderModal.mode === 'create' ? 'New Snippet Folder' : 'Rename Folder'}
              </h3>
              <button
                type="button"
                onClick={() => setFolderModal(null)}
                className="text-[#8b949e] hover:text-white cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <input
              autoFocus
              type="text"
              value={folderModal.name}
              onChange={(e) => setFolderModal({ ...folderModal, name: e.target.value })}
              placeholder="Folder name (e.g. IOS Development, Android Development)"
              className={`w-full h-9 px-3 rounded-md border text-xs focus:outline-none ${inputBg}`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFolderModal(null)}
                className="px-3 py-1.5 rounded-md bg-[#21262d] text-xs text-[#c9d1d9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-xs font-bold text-white cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setConfirmDelete(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-lg border shadow-2xl p-4 space-y-3 ${
              isDark ? 'bg-[#161b22] border-[#30363d]' : 'bg-white border-[#d0d7de]'
            }`}
          >
            <h3 className="text-sm font-bold text-[#f85149]">Confirm Delete</h3>
            <p className="text-xs text-[#8b949e]">
              Delete <span className="font-semibold text-[#e6edf3]">{confirmDelete.label}</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-3 py-1.5 rounded-md bg-[#21262d] text-xs text-[#c9d1d9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-1.5 rounded-md bg-[#da3633] hover:bg-[#f85149] text-xs font-bold text-white cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
