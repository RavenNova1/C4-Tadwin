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
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  VibeVaultFile,
  VibeVaultFileVersion,
  VibeVaultFolder,
  vibeVaultService,
} from '../../services/vibeVaultService';
import {
  VIBEVAULT_LANGUAGES,
  buildUnifiedPatch,
  computeSplitAndUnifiedDiff,
  getFileExtBadge,
  inferLanguageFromFilename,
} from '../../utils/vibeVaultDiff';
import type { VibeVaultStatusInfo } from './VibeVaultWorkspace';
import {
  VibeVaultSettings,
  formatVibeVaultDate,
  getTabIndentString,
  getVibeVaultAccent,
} from './vibeVaultConfig';

function renderHighlightedLine(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text || ' ';
  const q = query.trim();
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let start = 0;
  let idx = lower.indexOf(qLower, start);
  let key = 0;
  while (idx !== -1) {
    if (idx > start) parts.push(text.slice(start, idx));
    parts.push(
      <mark key={key++} className="bg-[#e3b341]/35 text-[#f0f6fc] rounded-[2px] px-0.5">
        {text.slice(idx, idx + q.length)}
      </mark>
    );
    start = idx + q.length;
    idx = lower.indexOf(qLower, start);
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts.length > 0 ? parts : text || ' ';
}

interface VibeVaultFilesViewProps {
  settings: VibeVaultSettings;
  onToast: (msg: string) => void;
  onCountChange?: (count: number) => void;
  onStatusChange?: (info: VibeVaultStatusInfo) => void;
  shortcutSignal?: { action: 'new' | 'save' | 'search'; seq: number; targetView?: 'files' | 'snippets' } | null;
}

export const VibeVaultFilesView: React.FC<VibeVaultFilesViewProps> = ({
  settings,
  onToast,
  onCountChange,
  onStatusChange,
  shortcutSignal,
}) => {
  const isDark = settings.theme === 'dark';
  const accent = getVibeVaultAccent(settings.accentColor);

  const [folders, setFolders] = useState<VibeVaultFolder[]>([]);
  const [files, setFiles] = useState<VibeVaultFile[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'versions'>(settings.defaultFileSort);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});

  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [versions, setVersions] = useState<VibeVaultFileVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  // Diff & viewer options matching reference screenshot
  const [viewMode, setViewMode] = useState<'split' | 'unified' | 'code' | 'patch'>(
    settings.defaultDiffMode
  );
  const [wrapLines, setWrapLines] = useState(settings.defaultWrapLines);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(settings.defaultIgnoreWhitespace);
  const [findInDiff, setFindInDiff] = useState('');
  const [oldVersionId, setOldVersionId] = useState<string>('');
  const [newVersionId, setNewVersionId] = useState<string>('');
  const [copiedState, setCopiedState] = useState<'code' | 'patch' | null>(null);

  useEffect(() => {
    setSortBy(settings.defaultFileSort);
  }, [settings.defaultFileSort]);

  useEffect(() => {
    setViewMode(settings.defaultDiffMode);
  }, [settings.defaultDiffMode]);

  useEffect(() => {
    setWrapLines(settings.defaultWrapLines);
  }, [settings.defaultWrapLines]);

  useEffect(() => {
    setIgnoreWhitespace(settings.defaultIgnoreWhitespace);
  }, [settings.defaultIgnoreWhitespace]);

  // Popover menus (row '...' & header '...')
  const [openFileMenuId, setOpenFileMenuId] = useState<string | null>(null);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Modals
  const [folderModal, setFolderModal] = useState<{
    mode: 'create' | 'rename';
    folderId?: string;
    parentId?: string | null;
    name: string;
  } | null>(null);

  const [newFileModal, setNewFileModal] = useState<{
    name: string;
    language: string;
    folderId: string | null;
    content: string;
    note: string;
    model: string;
  } | null>(null);

  const [renameFileModal, setRenameFileModal] = useState<{
    id: string;
    name: string;
    language: string;
    folderId: string | null;
  } | null>(null);

  const [addVersionModal, setAddVersionModal] = useState<{
    content: string;
    note: string;
    model: string;
  } | null>(null);

  const [editVersionModal, setEditVersionModal] = useState<{
    id: string;
    versionNumber: number;
    note: string;
    model: string;
  } | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'file' | 'folder' | 'version';
    id: string;
    label: string;
  } | null>(null);

  // Close menus on outside click
  useEffect(() => {
    const closeMenus = () => {
      setOpenFileMenuId(null);
      setHeaderMenuOpen(false);
    };
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [fList, fileList] = await Promise.all([
        vibeVaultService.listFolders('files'),
        vibeVaultService.listFiles({ includeArchived: true }),
      ]);
      setFolders(fList);
      setFiles(fileList);
      onCountChange?.(fileList.filter((f) => !f.isArchived).length);
      setSelectedFileId((prev) => {
        if (prev && fileList.some((f) => f.id === prev)) return prev;
        const firstActive = fileList.find((f) => !f.isArchived) || fileList[0];
        return firstActive ? firstActive.id : null;
      });
    } catch (err: any) {
      onToast(err?.message || 'Failed to load files');
    }
  }, [onToast, onCountChange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const versionsReqSeqRef = useRef(0);

  const loadVersions = useCallback(
    async (fileId: string) => {
      const reqSeq = ++versionsReqSeqRef.current;
      setLoadingVersions(true);
      try {
        const res = await vibeVaultService.listVersions(fileId);
        if (versionsReqSeqRef.current !== reqSeq) return;
        const list = res.versions || [];
        setVersions(list);
        if (list.length >= 2) {
          setNewVersionId(list[0].id);
          setOldVersionId(list[1].id);
        } else if (list.length === 1) {
          setNewVersionId(list[0].id);
          setOldVersionId(list[0].id);
        } else {
          setNewVersionId('');
          setOldVersionId('');
        }
      } catch (err: any) {
        if (versionsReqSeqRef.current !== reqSeq) return;
        onToast(err?.message || 'Failed to load version history');
      } finally {
        if (versionsReqSeqRef.current === reqSeq) {
          setLoadingVersions(false);
        }
      }
    },
    [onToast]
  );

  useEffect(() => {
    if (selectedFileId) {
      void loadVersions(selectedFileId);
    } else {
      setVersions([]);
      setOldVersionId('');
      setNewVersionId('');
    }
  }, [selectedFileId, loadVersions]);

  const selectedFile = useMemo(
    () => files.find((f) => f.id === selectedFileId) || null,
    [files, selectedFileId]
  );

  const lastShortcutSeqRef = useRef<number>(0);

  // Respond to global keyboard shortcuts from VibeVaultWorkspace (deduplicated by seq & targetView)
  useEffect(() => {
    if (!shortcutSignal || shortcutSignal.seq === lastShortcutSeqRef.current) return;
    if (shortcutSignal.targetView && shortcutSignal.targetView !== 'files') return;
    lastShortcutSeqRef.current = shortcutSignal.seq;
    if (shortcutSignal.action === 'new') {
      setNewFileModal({
        name: '',
        language: 'typescript',
        folderId: selectedFolderId,
        content: '',
        note: 'Initial version',
        model: settings.defaultModel || 'Custom',
      });
    } else if (shortcutSignal.action === 'save' && selectedFile) {
      setAddVersionModal({
        content: versions[0]?.content || '',
        note: '',
        model: versions[0]?.model || settings.defaultModel || 'Custom',
      });
    } else if (shortcutSignal.action === 'search') {
      searchInputRef.current?.focus();
    }
  }, [shortcutSignal, selectedFile, selectedFolderId, versions, settings.defaultModel]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = files.filter((f) => {
      if (!showArchived && f.isArchived) return false;
      if (selectedFolderId && f.folderId !== selectedFolderId) return false;
      if (q) {
        const hay = `${f.name} ${f.language} ${f.latestNote || ''} ${f.latestModel || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'versions') return (b.versionCount || 0) - (a.versionCount || 0);
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [files, showArchived, selectedFolderId, searchQuery, sortBy]);

  const oldVersion = useMemo(
    () => versions.find((v) => v.id === oldVersionId) || versions[versions.length - 1] || null,
    [versions, oldVersionId]
  );
  const newVersion = useMemo(
    () => versions.find((v) => v.id === newVersionId) || versions[0] || null,
    [versions, newVersionId]
  );

  // Compute live diff
  const diffResult = useMemo(() => {
    return computeSplitAndUnifiedDiff(oldVersion?.content || '', newVersion?.content || '', {
      ignoreWhitespace,
    });
  }, [oldVersion, newVersion, ignoreWhitespace]);

  const rawPatchText = useMemo(() => {
    if (!selectedFile || !oldVersion || !newVersion) return '';
    return buildUnifiedPatch(
      selectedFile.name,
      `v${oldVersion.versionNumber}`,
      `v${newVersion.versionNumber}`,
      oldVersion.content,
      newVersion.content
    );
  }, [selectedFile, oldVersion, newVersion]);

  const diffStatsCacheRef = useRef<Map<string, { additions: number; deletions: number }>>(new Map());

  // Per-version delta stats (vs previous version, cached by version pair & length)
  const versionStatsMap = useMemo(() => {
    const cache = diffStatsCacheRef.current;
    const map: Record<string, { additions: number; deletions: number }> = {};
    for (let i = 0; i < versions.length; i++) {
      const cur = versions[i];
      const prev = versions[i + 1];
      if (!prev) {
        const lineCount = cur.content ? cur.content.replace(/\r\n/g, '\n').split('\n').length : 0;
        map[cur.id] = { additions: lineCount, deletions: 0 };
      } else {
        const cacheKey = `${prev.id}:${cur.id}:${prev.content.length}:${cur.content.length}`;
        let cached = cache.get(cacheKey);
        if (!cached) {
          const d = computeSplitAndUnifiedDiff(prev.content, cur.content);
          cached = { additions: d.stats.additions, deletions: d.stats.deletions };
          if (cache.size > 300) cache.clear();
          cache.set(cacheKey, cached);
        }
        map[cur.id] = cached;
      }
    }
    return map;
  }, [versions]);

  // Report active file status to bottom IDE status bar
  useEffect(() => {
    if (!selectedFile) {
      onStatusChange?.({ label: 'No file selected', meta: '0 lines', encoding: 'UTF-8' });
      return;
    }
    const content = newVersion?.content || '';
    const lineCount = content ? content.replace(/\r\n/g, '\n').split('\n').length : 0;
    const activeNum = newVersion?.versionNumber || selectedFile.latestVersionNumber || 1;
    const totalNum = versions.length || selectedFile.versionCount || 1;
    onStatusChange?.({
      label: `${selectedFile.name} (v${activeNum}/${totalNum})`,
      meta: `${lineCount} lines`,
      encoding: 'UTF-8',
    });
  }, [selectedFile, newVersion, versions.length, onStatusChange]);

  const folderCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of files) {
      if (!showArchived && f.isArchived) continue;
      if (f.folderId) {
        counts[f.folderId] = (counts[f.folderId] || 0) + 1;
      }
    }
    return counts;
  }, [files, showArchived]);

  const totalNonArchivedCount = useMemo(
    () => files.filter((f) => (showArchived ? true : !f.isArchived)).length,
    [files, showArchived]
  );

  // Handlers
  const handleSaveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderModal || !folderModal.name.trim()) return;
    try {
      if (folderModal.mode === 'create') {
        await vibeVaultService.createFolder({
          name: folderModal.name.trim(),
          kind: 'files',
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

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileModal || !newFileModal.name.trim()) return;
    try {
      const res = await vibeVaultService.createFile({
        name: newFileModal.name.trim(),
        language: newFileModal.language,
        folderId: newFileModal.folderId,
        content: newFileModal.content,
        note: newFileModal.note.trim() || 'Initial version',
        model: newFileModal.model.trim() || 'Custom',
      });
      setNewFileModal(null);
      await loadData();
      setSelectedFileId(res.file.id);
      onToast(`Created "${res.file.name}" (v1)`);
    } catch (err: any) {
      onToast(err?.message || 'Failed to create file');
    }
  };

  const handleRenameFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameFileModal || !renameFileModal.name.trim()) return;
    try {
      await vibeVaultService.updateFile(renameFileModal.id, {
        name: renameFileModal.name.trim(),
        language: renameFileModal.language,
        folderId: renameFileModal.folderId,
      });
      setRenameFileModal(null);
      await loadData();
      onToast('Updated file metadata');
    } catch (err: any) {
      onToast(err?.message || 'Failed to update file');
    }
  };

  const handleAddVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addVersionModal || !selectedFile) return;
    try {
      const createdVer = await vibeVaultService.addVersion(selectedFile.id, {
        content: addVersionModal.content,
        note: addVersionModal.note.trim() || 'Updated version',
        model: addVersionModal.model.trim() || 'Custom',
      });
      setAddVersionModal(null);
      await Promise.all([loadData(), loadVersions(selectedFile.id)]);
      onToast(`Saved v${createdVer.versionNumber} for ${selectedFile.name}`);
    } catch (err: any) {
      onToast(err?.message || 'Failed to add version');
    }
  };

  const handleUpdateVersionMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editVersionModal || !selectedFile) return;
    try {
      await vibeVaultService.updateVersion(editVersionModal.id, {
        note: editVersionModal.note.trim(),
        model: editVersionModal.model.trim(),
      });
      setEditVersionModal(null);
      await Promise.all([loadData(), loadVersions(selectedFile.id)]);
      onToast(`Updated v${editVersionModal.versionNumber} details`);
    } catch (err: any) {
      onToast(err?.message || 'Failed to update version');
    }
  };

  const handleTogglePin = async (file: VibeVaultFile) => {
    try {
      await vibeVaultService.updateFile(file.id, { isPinned: !file.isPinned });
      await loadData();
    } catch (err: any) {
      onToast(err?.message || 'Failed to toggle pin');
    }
  };

  const handleToggleArchive = async (file: VibeVaultFile) => {
    try {
      await vibeVaultService.updateFile(file.id, { isArchived: !file.isArchived });
      await loadData();
      onToast(file.isArchived ? 'Restored from archive' : 'Archived file');
    } catch (err: any) {
      onToast(err?.message || 'Failed to toggle archive');
    }
  };

  const handleDuplicateFile = async (file: VibeVaultFile) => {
    try {
      const res = await vibeVaultService.duplicateFile(file.id);
      await loadData();
      setSelectedFileId(res.file.id);
      onToast(`Duplicated as "${res.file.name}"`);
    } catch (err: any) {
      onToast(err?.message || 'Failed to duplicate file');
    }
  };

  const executeDelete = async (target: { kind: 'file' | 'folder' | 'version'; id: string; label: string }) => {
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
      } else if (target.kind === 'file') {
        await vibeVaultService.deleteFile(target.id);
        if (selectedFileId === target.id) setSelectedFileId(null);
        await loadData();
        onToast('File deleted');
      } else if (target.kind === 'version' && selectedFile) {
        await vibeVaultService.deleteVersion(target.id);
        await Promise.all([loadData(), loadVersions(selectedFile.id)]);
        onToast('Version deleted');
      }
    } catch (err: any) {
      onToast(err?.message || 'Delete failed');
    } finally {
      setConfirmDelete(null);
    }
  };

  const requestDelete = (target: { kind: 'file' | 'folder' | 'version'; id: string; label: string }) => {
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

  const handleCodeTabKey = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    value: string,
    onChangeValue: (next: string) => void
  ) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const target = e.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const indent = getTabIndentString(settings.tabIndent);
    const next = value.slice(0, start) + indent + value.slice(end);
    onChangeValue(next);
    requestAnimationFrame(() => {
      target.selectionStart = target.selectionEnd = start + indent.length;
    });
  };

  const handleCopyText = async (text: string, which: 'code' | 'patch') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedState(which);
      setTimeout(() => setCopiedState(null), 1500);
      onToast(which === 'patch' ? 'Copied raw diff patch' : 'Copied code to clipboard');
    } catch {
      onToast('Clipboard access blocked');
    }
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

  // Top header delta display: if comparing same version (e.g. v1 vs v1), show version's own +lines/-0 stats like screenshot 1
  const headerStats = useMemo(() => {
    if (oldVersion && newVersion && oldVersion.id === newVersion.id) {
      return versionStatsMap[newVersion.id] || { additions: 0, deletions: 0 };
    }
    return { additions: diffResult.stats.additions, deletions: diffResult.stats.deletions };
  }, [oldVersion, newVersion, versionStatsMap, diffResult.stats]);

  const panelBg = isDark ? 'bg-[#0d1117]' : 'bg-[#ffffff]';
  const subtleBg = isDark ? 'bg-[#161b22]' : 'bg-[#f6f8fa]';
  const borderCol = isDark ? 'border-[#21262d]' : 'border-[#d0d7de]';
  const strongBorder = isDark ? 'border-[#30363d]' : 'border-[#d0d7de]';
  const codeBg = isDark ? 'bg-[#1e1e1e]' : 'bg-[#ffffff]';
  const hatchClass = settings.showDiffHatching
    ? isDark
      ? 'vibevault-diff-hatch'
      : 'vibevault-diff-hatch-light'
    : '';
  const delBgClass = settings.diffContrast === 'high' ? 'bg-[#f85149]/28' : 'bg-[#f85149]/15';
  const addBgClass = settings.diffContrast === 'high' ? 'bg-[#2ea043]/28' : 'bg-[#2ea043]/15';
  const codeStyle: React.CSSProperties = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    fontVariantLigatures: settings.fontLigatures ? 'normal' : 'none',
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
      {/* PANEL A: Left Files & Folders Column */}
      <aside className={`w-[255px] shrink-0 flex flex-col border-r ${panelBg} ${borderCol}`}>
        {/* Top Row: FILES (N) + Folder icon + green + FILE */}
        <div className="px-3 pt-2.5 pb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#8b949e]">
            FILES ({totalNonArchivedCount})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="vibevault-new-folder-btn"
              title="New Folder"
              onClick={() => setFolderModal({ mode: 'create', parentId: null, name: '' })}
              className={`h-7 w-7 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'bg-[#161b22] border-[#30363d] text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#21262d]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#57606a] hover:bg-[#eaeef2]'
              }`}
            >
              <FolderPlus size={13} />
            </button>
            <button
              type="button"
              data-testid="vibevault-new-file-btn"
              onClick={() =>
                setNewFileModal({
                  name: '',
                  language: 'typescript',
                  folderId: selectedFolderId,
                  content: '',
                  note: 'Initial version',
                  model: settings.defaultModel || 'Custom',
                })
              }
              className="h-7 px-2.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Plus size={13} strokeWidth={2.5} />
              <span>FILE</span>
            </button>
          </div>
        </div>

        {/* Search + Sort Row */}
        <div className="px-3 pb-2.5 flex items-center gap-1.5">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files / folders..."
            className={`flex-1 min-w-0 h-7 px-2.5 rounded-md border text-[11.5px] focus:outline-none ${
              isDark
                ? 'bg-[#161b22] border-[#30363d] focus:border-[#58a6ff] text-[#e6edf3] placeholder:text-[#6e7681]'
                : 'bg-[#f6f8fa] border-[#d0d7de] focus:border-[#0969da] text-[#1f2328] placeholder:text-[#656d76]'
            }`}
          />
          <select
            aria-label="Sort files"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'name' | 'versions')}
            className={`h-7 px-1.5 rounded-md border text-[11px] focus:outline-none cursor-pointer ${
              isDark
                ? 'bg-[#161b22] border-[#30363d] text-[#c9d1d9]'
                : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
            }`}
          >
            <option value="recent">Recent</option>
            <option value="name">Name</option>
            <option value="versions">Versions</option>
          </select>
        </div>

        {/* Folders Section */}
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
            <span className="vibevault-mono text-[10.5px] text-[#6e7681]">{totalNonArchivedCount}</span>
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

        {/* Show archived checkbox row */}
        <div className={`px-3 py-2 border-y ${borderCol}`}>
          <label className="inline-flex items-center gap-2 text-[11.5px] text-[#8b949e] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="rounded border-[#30363d] accent-[#388bfd] cursor-pointer"
            />
            <span>Show archived</span>
          </label>
        </div>

        {/* Scrollable Tracked Files List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5 vibevault-scrollbar">
          {visibleFiles.length === 0 ? (
            <div className="text-center py-10 px-3 text-[11.5px] text-[#6e7681]">
              No tracked files yet. Click <span className="text-[#3fb950] font-semibold">+ FILE</span> to start.
            </div>
          ) : (
            visibleFiles.map((file) => {
              const active = file.id === selectedFileId;
              const extBadge = getFileExtBadge(file.name, file.language);
              return (
                <div
                  key={file.id}
                  onClick={() => setSelectedFileId(file.id)}
                  className={`relative group flex items-start gap-2.5 px-2.5 ${
                    settings.density === 'compact' ? 'py-1.5' : 'py-2'
                  } rounded-md border cursor-pointer transition-colors ${
                    active
                      ? isDark
                        ? `bg-[#161b22] ${accent.ringClass}`
                        : 'bg-[#f6f8fa] border-[#0969da]/50'
                      : 'border-transparent hover:bg-[#161b22]/55'
                  }`}
                >
                  <span
                    className={`mt-0.5 vibevault-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded shrink-0 min-w-[34px] text-center ${
                      isDark
                        ? 'bg-[#21262d] text-[#c9d1d9]'
                        : 'bg-[#eaeef2] text-[#24292f]'
                    }`}
                  >
                    {extBadge}
                  </span>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1 min-w-0">
                      {file.isPinned && <Pin size={10} className="text-[#e3b341] shrink-0" />}
                      <span
                        className={`text-[12.5px] font-medium truncate ${
                          isDark ? 'text-[#e6edf3]' : 'text-[#1f2328]'
                        }`}
                      >
                        {file.name}
                      </span>
                    </div>
                    <div className="vibevault-mono text-[10.5px] text-[#6e7681] mt-0.5 truncate">
                      v{file.latestVersionNumber || file.versionCount || 1} ·{' '}
                      {formatVibeVaultDate(file.updatedAt, settings.dateFormat)}
                    </div>
                  </div>

                  {/* Row '...' Action Menu */}
                  <button
                    type="button"
                    aria-label={`Actions for ${file.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenFileMenuId((cur) => (cur === file.id ? null : file.id));
                    }}
                    className="p-1 rounded text-[#6e7681] hover:text-[#e6edf3] hover:bg-[#21262d] cursor-pointer shrink-0"
                  >
                    <MoreHorizontal size={13} />
                  </button>

                  {openFileMenuId === file.id && (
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
                          setOpenFileMenuId(null);
                          setRenameFileModal({
                            id: file.id,
                            name: file.name,
                            language: file.language,
                            folderId: file.folderId,
                          });
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Pencil size={12} />
                        <span>Rename / Move</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenFileMenuId(null);
                          void handleTogglePin(file);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Pin size={12} />
                        <span>{file.isPinned ? 'Unpin' : 'Pin to top'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenFileMenuId(null);
                          void handleDuplicateFile(file);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Copy size={12} />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenFileMenuId(null);
                          void handleToggleArchive(file);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                      >
                        <Archive size={12} />
                        <span>{file.isArchived ? 'Unarchive' : 'Archive'}</span>
                      </button>
                      <div className={`my-1 border-t ${borderCol}`} />
                      <button
                        type="button"
                        onClick={() => {
                          setOpenFileMenuId(null);
                          requestDelete({ kind: 'file', id: file.id, label: file.name });
                        }}
                        className="w-full px-3 py-1.5 text-left text-[#f85149] hover:bg-[#f85149]/10 flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 size={12} />
                        <span>Delete file</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* PANEL B: Center Diff & Code Workspace */}
      <section className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden ${panelBg}`}>
        {!selectedFile ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-12 h-12 rounded-xl bg-[#4338ca]/20 border border-[#6366f1]/40 text-[#a5b4fc] flex items-center justify-center vibevault-mono font-bold text-sm mb-3">
              VV
            </div>
            <h3 className="text-sm font-bold mb-1">Timeline &amp; Diffs</h3>
            <p className="text-xs text-[#8b949e] max-w-sm mb-4">
              Track prompt iterations across models with numbered snapshots, split/unified diffs, clean code view, and raw patches.
            </p>
            <button
              type="button"
              onClick={() =>
                setNewFileModal({
                  name: '',
                  language: 'typescript',
                  folderId: null,
                  content: '',
                  note: 'Initial version',
                  model: settings.defaultModel || 'Custom',
                })
              }
              className="px-4 py-2 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>Create First Tracked File</span>
            </button>
          </div>
        ) : (
          <>
            {/* Top Bar: Filename (vN) + edit icon + +N -M + Goal > note | Copy + ... */}
            <div className={`h-11 shrink-0 px-3.5 border-b ${borderCol} flex items-center justify-between gap-3`}>
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[13.5px] font-bold truncate">{selectedFile.name}</span>
                <span className="vibevault-mono text-xs text-[#8b949e] shrink-0">
                  (v{newVersion?.versionNumber || 1})
                </span>
                <button
                  type="button"
                  title="Rename or move file"
                  onClick={() =>
                    setRenameFileModal({
                      id: selectedFile.id,
                      name: selectedFile.name,
                      language: selectedFile.language,
                      folderId: selectedFile.folderId,
                    })
                  }
                  className="p-1 rounded text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#21262d] cursor-pointer shrink-0"
                >
                  <Pencil size={12} />
                </button>
                <span className="vibevault-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#238636]/20 text-[#3fb950] shrink-0">
                  +{headerStats.additions}
                </span>
                <span className="vibevault-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#da3633]/20 text-[#f85149] shrink-0">
                  -{headerStats.deletions}
                </span>
                {newVersion?.note && (
                  <span
                    className={`hidden sm:inline-flex items-center px-2 py-0.5 rounded text-[11px] border truncate max-w-[300px] ${
                      isDark
                        ? 'bg-[#161b22] border-[#30363d] text-[#c9d1d9]'
                        : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                    }`}
                    title={newVersion.note}
                  >
                    Goal &gt; {newVersion.note}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0 relative">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(
                      viewMode === 'patch' ? rawPatchText : newVersion?.content || '',
                      viewMode === 'patch' ? 'patch' : 'code'
                    )
                  }
                  className={`h-7 px-2.5 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isDark
                      ? 'bg-[#161b22] border-[#30363d] text-[#e6edf3] hover:bg-[#21262d]'
                      : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328] hover:bg-[#eaeef2]'
                  }`}
                >
                  {copiedState ? <Check size={12} className="text-[#3fb950]" /> : <Copy size={12} />}
                  <span>{copiedState ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  aria-label="More file options"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHeaderMenuOpen((v) => !v);
                  }}
                  className={`h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer transition-colors ${
                    isDark
                      ? 'bg-[#161b22] border-[#30363d] text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#21262d]'
                      : 'bg-[#f6f8fa] border-[#d0d7de] text-[#57606a] hover:bg-[#eaeef2]'
                  }`}
                >
                  <MoreHorizontal size={14} />
                </button>

                {headerMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute right-0 top-9 z-40 w-44 rounded-md border shadow-xl py-1 text-xs ${
                      isDark
                        ? 'bg-[#161b22] border-[#30363d] text-[#c9d1d9]'
                        : 'bg-white border-[#d0d7de] text-[#1f2328]'
                    }`}
                  >
                    {newVersion && (
                      <a
                        href={vibeVaultService.getVersionExportUrl(newVersion.id)}
                        onClick={() => setHeaderMenuOpen(false)}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2"
                      >
                        <Download size={12} />
                        <span>Export v{newVersion.versionNumber} to file</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        void handleCopyText(rawPatchText, 'patch');
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                    >
                      <Copy size={12} />
                      <span>Copy Unified Patch</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        void handleDuplicateFile(selectedFile);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                    >
                      <Copy size={12} />
                      <span>Duplicate File</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        void handleTogglePin(selectedFile);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                    >
                      <Pin size={12} />
                      <span>{selectedFile.isPinned ? 'Unpin File' : 'Pin File'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        void handleToggleArchive(selectedFile);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#21262d] flex items-center gap-2 cursor-pointer"
                    >
                      <Archive size={12} />
                      <span>{selectedFile.isArchived ? 'Unarchive File' : 'Archive File'}</span>
                    </button>
                    <div className={`my-1 border-t ${borderCol}`} />
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        requestDelete({ kind: 'file', id: selectedFile.id, label: selectedFile.name });
                      }}
                      className="w-full px-3 py-1.5 text-left text-[#f85149] hover:bg-[#f85149]/10 flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 size={12} />
                      <span>Delete File</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Sub-Toolbar: Split Diff | Unified | Clean Code | Raw Patch  ---  [x] Wrap  [ ] Ignore Whitespace  [Find in diff...] */}
            <div className={`h-10 shrink-0 px-3.5 border-b ${borderCol} flex flex-wrap items-center justify-between gap-2`}>
              <div
                className={`inline-flex rounded-md border overflow-hidden ${subtleBg} ${strongBorder}`}
              >
                {(
                  [
                    ['split', 'Split Diff'],
                    ['unified', 'Unified'],
                    ['code', 'Clean Code'],
                    ['patch', 'Raw Patch'],
                  ] as const
                ).map(([modeKey, label]) => (
                  <button
                    key={modeKey}
                    type="button"
                    onClick={() => setViewMode(modeKey)}
                    className={`px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer border-r last:border-r-0 ${borderCol} ${
                      viewMode === modeKey
                        ? isDark
                          ? 'bg-[#21262d] text-[#f0f6fc]'
                          : 'bg-white text-[#1f2328] shadow-xs'
                        : isDark
                        ? 'text-[#8b949e] hover:text-[#e6edf3]'
                        : 'text-[#57606a] hover:text-[#1f2328]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-[11.5px] text-[#8b949e]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={wrapLines}
                    onChange={(e) => setWrapLines(e.target.checked)}
                    className="accent-[#388bfd] cursor-pointer"
                  />
                  <span>Wrap</span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={ignoreWhitespace}
                    onChange={(e) => setIgnoreWhitespace(e.target.checked)}
                    className="accent-[#388bfd] cursor-pointer"
                  />
                  <span>Ignore Whitespace</span>
                </label>

                <input
                  type="text"
                  value={findInDiff}
                  onChange={(e) => setFindInDiff(e.target.value)}
                  placeholder="Find in diff..."
                  className={`w-36 h-6 px-2 rounded border text-[11px] focus:outline-none ${
                    isDark
                      ? 'bg-[#161b22] border-[#30363d] focus:border-[#58a6ff] text-[#e6edf3] placeholder:text-[#6e7681]'
                      : 'bg-[#f6f8fa] border-[#d0d7de] focus:border-[#0969da] text-[#1f2328]'
                  }`}
                />
              </div>
            </div>

            {/* Diff / Code Viewer Surface */}
            <div className={`flex-1 min-h-0 overflow-auto vibevault-scrollbar select-text ${codeBg}`}>
              {loadingVersions ? (
                <div className="p-8 text-center text-xs text-[#8b949e]">Loading version history...</div>
              ) : viewMode === 'split' ? (
                <div className="min-w-full vibevault-mono" style={codeStyle}>
                  {/* Exact Screenshot 1 Split Headers */}
                  <div
                    className={`sticky top-0 z-10 grid grid-cols-2 border-b text-[11px] font-medium leading-normal ${
                      isDark ? 'bg-[#161b22] border-[#21262d]' : 'bg-[#f6f8fa] border-[#d0d7de]'
                    }`}
                  >
                    <div className={`px-3 py-1.5 border-r ${borderCol} text-[#e3b341] truncate`}>
                      v{oldVersion?.versionNumber || 1} (Previous Base){' '}
                      {formatVibeVaultDate(oldVersion?.createdAt, settings.dateFormat)}
                    </div>
                    <div className="px-3 py-1.5 text-[#3fb950] truncate">
                      v{newVersion?.versionNumber || 1} (Current Active){' '}
                      {formatVibeVaultDate(newVersion?.createdAt, settings.dateFormat)}
                    </div>
                  </div>

                  {diffResult.split.map((row, i) => {
                    const leftEmpty = row.leftLine === null;
                    const rightEmpty = row.rightLine === null;
                    const leftBg =
                      row.type === 'del' || row.type === 'change'
                        ? delBgClass
                        : leftEmpty
                        ? hatchClass
                        : '';
                    const rightBg =
                      row.type === 'add' || row.type === 'change'
                        ? addBgClass
                        : rightEmpty
                        ? hatchClass
                        : '';

                    return (
                      <div key={i} className="grid grid-cols-2">
                        {/* Left (Base) */}
                        <div className={`flex border-r ${borderCol} ${leftBg}`}>
                          {settings.showLineNumbers && (
                            <span className="w-10 shrink-0 text-right pr-2.5 text-[#6e7681] select-none">
                              {row.leftLine ?? ''}
                            </span>
                          )}
                          <span
                            className={`w-4 shrink-0 text-center select-none ${
                              row.type === 'del' || row.type === 'change' ? 'text-[#f85149]' : 'text-transparent'
                            }`}
                          >
                            {row.type === 'del' || row.type === 'change' ? '-' : ' '}
                          </span>
                          <span
                            className={`flex-1 min-w-0 pr-3 ${
                              wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                            } ${
                              row.type === 'del' || row.type === 'change'
                                ? isDark
                                  ? 'text-[#ffdcd7]'
                                  : 'text-[#82071e]'
                                : isDark
                                ? 'text-[#d4d4d4]'
                                : 'text-[#24292f]'
                            }`}
                          >
                            {leftEmpty ? ' ' : renderHighlightedLine(row.leftText, findInDiff)}
                          </span>
                        </div>

                        {/* Right (Active) */}
                        <div className={`flex ${rightBg}`}>
                          {settings.showLineNumbers && (
                            <span className="w-10 shrink-0 text-right pr-2.5 text-[#6e7681] select-none">
                              {row.rightLine ?? ''}
                            </span>
                          )}
                          <span
                            className={`w-4 shrink-0 text-center select-none ${
                              row.type === 'add' || row.type === 'change' ? 'text-[#3fb950]' : 'text-transparent'
                            }`}
                          >
                            {row.type === 'add' || row.type === 'change' ? '+' : ' '}
                          </span>
                          <span
                            className={`flex-1 min-w-0 pr-3 ${
                              wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                            } ${
                              row.type === 'add' || row.type === 'change'
                                ? isDark
                                  ? 'text-[#aff5b4]'
                                  : 'text-[#116329]'
                                : isDark
                                ? 'text-[#d4d4d4]'
                                : 'text-[#24292f]'
                            }`}
                          >
                            {rightEmpty ? ' ' : renderHighlightedLine(row.rightText, findInDiff)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : viewMode === 'unified' ? (
                <div className="min-w-full vibevault-mono py-1" style={codeStyle}>
                  {diffResult.unified.map((line, i) => (
                    <div
                      key={i}
                      className={`flex ${
                        line.type === 'add'
                          ? addBgClass
                          : line.type === 'del'
                          ? delBgClass
                          : ''
                      }`}
                    >
                      {settings.showLineNumbers && (
                        <>
                          <span className="w-10 shrink-0 text-right pr-2 text-[#6e7681] select-none">
                            {line.oldLine ?? ''}
                          </span>
                          <span className="w-10 shrink-0 text-right pr-2.5 text-[#6e7681] select-none border-r border-[#21262d]">
                            {line.newLine ?? ''}
                          </span>
                        </>
                      )}
                      <span
                        className={`w-5 shrink-0 text-center select-none ${
                          line.type === 'add'
                            ? 'text-[#3fb950]'
                            : line.type === 'del'
                            ? 'text-[#f85149]'
                            : 'text-transparent'
                        }`}
                      >
                        {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                      </span>
                      <span
                        className={`flex-1 min-w-0 pr-4 ${
                          wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                        } ${
                          line.type === 'add'
                            ? isDark
                              ? 'text-[#aff5b4]'
                              : 'text-[#116329]'
                            : line.type === 'del'
                            ? isDark
                              ? 'text-[#ffdcd7]'
                              : 'text-[#82071e]'
                            : isDark
                            ? 'text-[#d4d4d4]'
                            : 'text-[#24292f]'
                        }`}
                      >
                        {renderHighlightedLine(line.text, findInDiff)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : viewMode === 'code' ? (
                <div className="min-w-full vibevault-mono py-1.5" style={codeStyle}>
                  {(newVersion?.content || '').replace(/\r\n/g, '\n').split('\n').map((line, idx) => (
                    <div key={idx} className="flex">
                      {settings.showLineNumbers && (
                        <span className="w-12 shrink-0 text-right pr-3 text-[#6e7681] select-none">
                          {idx + 1}
                        </span>
                      )}
                      <span
                        className={`flex-1 min-w-0 pr-4 ${settings.showLineNumbers ? '' : 'pl-3'} ${
                          wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                        } ${isDark ? 'text-[#d4d4d4]' : 'text-[#24292f]'}`}
                      >
                        {renderHighlightedLine(line, findInDiff)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <pre
                  style={codeStyle}
                  className={`p-4 vibevault-mono ${
                    wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                  }`}
                >
                  {rawPatchText.split('\n').map((line, i) => (
                    <div
                      key={i}
                      className={
                        line.startsWith('+') && !line.startsWith('+++')
                          ? isDark
                            ? 'text-[#3fb950]'
                            : 'text-[#116329]'
                          : line.startsWith('-') && !line.startsWith('---')
                          ? isDark
                            ? 'text-[#f85149]'
                            : 'text-[#cf222e]'
                          : line.startsWith('@@')
                          ? isDark
                            ? 'text-[#58a6ff]'
                            : 'text-[#0969da]'
                          : isDark
                          ? 'text-[#8b949e]'
                          : 'text-[#57606a]'
                      }
                    >
                      {line || ' '}
                    </div>
                  ))}
                </pre>
              )}
            </div>
          </>
        )}
      </section>

      {/* PANEL C: Right Version History Sidebar (exact match to Screenshot 1) */}
      {selectedFile && (
        <aside className={`w-[244px] shrink-0 flex flex-col border-l ${panelBg} ${borderCol}`}>
          {/* Top Header: HISTORY (N) + filename | green + VERSION */}
          <div className={`px-3 py-2.5 border-b ${borderCol} flex items-center justify-between gap-2`}>
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#8b949e]">
                HISTORY ({versions.length})
              </div>
              <div className="text-[11px] text-[#6e7681] truncate mt-0.5">{selectedFile.name}</div>
            </div>
            <button
              type="button"
              data-testid="vibevault-add-version-btn"
              onClick={() =>
                setAddVersionModal({
                  content: versions[0]?.content || '',
                  note: '',
                  model: versions[0]?.model || settings.defaultModel || 'Custom',
                })
              }
              className="h-7 px-2.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
            >
              <Plus size={12} strokeWidth={2.5} />
              <span>VERSION</span>
            </button>
          </div>

          {/* Comparing: v1 -> v2 selector */}
          <div className={`px-3 py-2 border-b ${borderCol} space-y-1.5`}>
            <div className="vibevault-mono text-[11px] text-[#8b949e]">
              Comparing: v{oldVersion?.versionNumber || 1} -&gt; v{newVersion?.versionNumber || 1}
            </div>
            <select
              aria-label="Base version"
              value={oldVersionId}
              onChange={(e) => setOldVersionId(e.target.value)}
              className={`w-full h-7 px-2 rounded-md border text-[11.5px] vibevault-mono focus:outline-none cursor-pointer ${
                isDark
                  ? 'bg-[#161b22] border-[#30363d] text-[#c9d1d9]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
              }`}
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  Base: v{v.versionNumber} {v.model ? `(${v.model})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Version Cards List */}
          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2 vibevault-scrollbar">
            {versions.map((v, idx) => {
              const isHead = idx === 0;
              const isActiveTarget = v.id === newVersionId;
              const isBase = v.id === oldVersionId && !isActiveTarget;
              const stats = versionStatsMap[v.id] || { additions: 0, deletions: 0 };

              return (
                <div
                  key={v.id}
                  onClick={() => setNewVersionId(v.id)}
                  className={`p-2.5 rounded-md border cursor-pointer transition-colors ${
                    isActiveTarget
                      ? isDark
                        ? `bg-[#161b22] ${accent.ringClass}`
                        : 'bg-[#f6f8fa] border-[#0969da]/50'
                      : isBase
                      ? isDark
                        ? 'bg-[#161b22]/70 border-[#e3b341]/45'
                        : 'bg-[#fff8c5]/50 border-[#d4a72c]'
                      : isDark
                      ? 'bg-[#161b22]/40 border-[#21262d] hover:border-[#30363d]'
                      : 'bg-white border-[#d0d7de] hover:bg-[#f6f8fa]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="vibevault-mono text-[12px] font-bold">v{v.versionNumber}</span>
                      {isHead && (
                        <span className="vibevault-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-[#238636] text-white leading-none">
                          HEAD
                        </span>
                      )}
                      {isBase && (
                        <span className="vibevault-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-[#9e6a03]/40 text-[#e3b341] leading-none">
                          BASE
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Edit version note / model"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditVersionModal({
                            id: v.id,
                            versionNumber: v.versionNumber,
                            note: v.note,
                            model: v.model,
                          });
                        }}
                        className="p-0.5 text-[#8b949e] hover:text-[#e6edf3] cursor-pointer"
                      >
                        <Pencil size={11} />
                      </button>
                      <button
                        type="button"
                        title={`Copy v${v.versionNumber}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyText(v.content, 'code');
                        }}
                        className="p-0.5 text-[#8b949e] hover:text-[#e6edf3] cursor-pointer"
                      >
                        <Copy size={11} />
                      </button>
                      {versions.length > 1 && (
                        <button
                          type="button"
                          title={`Delete v${v.versionNumber}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            requestDelete({
                              kind: 'version',
                              id: v.id,
                              label: `${selectedFile.name} v${v.versionNumber}`,
                            });
                          }}
                          className="p-0.5 text-[#8b949e] hover:text-[#f85149] cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  </div>

                  {v.note && (
                    <div className="mt-1.5 pl-2 border-l-2 border-[#30363d] text-[11px] italic text-[#8b949e] line-clamp-2">
                      &ldquo;{v.note}&rdquo;
                    </div>
                  )}

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span
                      className={`text-[10.5px] font-medium px-2 py-0.5 rounded truncate max-w-[130px] ${
                        isDark ? accent.pillDark : accent.navActiveLight
                      }`}
                    >
                      {v.model || 'Custom'}
                    </span>
                    <span className="vibevault-mono text-[10.5px] shrink-0">
                      <span className="text-[#3fb950]">+{stats.additions}</span>{' '}
                      <span className="text-[#f85149]">-{stats.deletions}</span>
                    </span>
                  </div>

                  <div className="mt-1.5 vibevault-mono text-[10px] text-[#6e7681]">
                    {formatVibeVaultDate(v.createdAt, settings.dateFormat)}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* ===================== MODALS ===================== */}
      {/* Folder Create / Rename Modal */}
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
                {folderModal.mode === 'create' ? 'New Folder' : 'Rename Folder'}
              </h3>
              <button
                type="button"
                onClick={() => setFolderModal(null)}
                className={`text-[#8b949e] cursor-pointer ${
                  isDark ? 'hover:text-white' : 'hover:text-[#1f2328]'
                }`}
              >
                <X size={15} />
              </button>
            </div>
            <input
              autoFocus
              type="text"
              value={folderModal.name}
              onChange={(e) => setFolderModal({ ...folderModal, name: e.target.value })}
              placeholder="Folder name (e.g. Android Development, Core Engine)"
              className={`w-full h-9 px-3 rounded-md border text-xs focus:outline-none ${
                isDark
                  ? 'bg-[#0d1117] border-[#30363d] focus:border-[#58a6ff] text-[#e6edf3]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] focus:border-[#0969da] text-[#1f2328]'
              }`}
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

      {/* New File Modal */}
      {newFileModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setNewFileModal(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateFile}
            className={`w-full max-w-2xl rounded-lg border shadow-2xl p-5 space-y-3 ${
              isDark ? 'bg-[#161b22] border-[#30363d]' : 'bg-white border-[#d0d7de]'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">New Tracked File (v1)</h3>
              <button
                type="button"
                onClick={() => setNewFileModal(null)}
                className={`text-[#8b949e] cursor-pointer ${
                  isDark ? 'hover:text-white' : 'hover:text-[#1f2328]'
                }`}
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                autoFocus
                type="text"
                required
                value={newFileModal.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setNewFileModal({
                    ...newFileModal,
                    name,
                    language: inferLanguageFromFilename(name),
                  });
                }}
                placeholder="Filename (e.g. CronScan.php, engine.ts)"
                className={`h-9 px-3 rounded-md border vibevault-mono text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] focus:border-[#58a6ff] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              />
              <select
                value={newFileModal.language}
                onChange={(e) => setNewFileModal({ ...newFileModal, language: e.target.value })}
                className={`h-9 px-2.5 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              >
                {VIBEVAULT_LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
              <select
                value={newFileModal.folderId || ''}
                onChange={(e) =>
                  setNewFileModal({ ...newFileModal, folderId: e.target.value || null })
                }
                className={`h-9 px-2.5 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              >
                <option value="">No Folder</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={newFileModal.note}
                onChange={(e) => setNewFileModal({ ...newFileModal, note: e.target.value })}
                placeholder="Version note (e.g. Initial version)"
                className={`h-9 px-3 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              />
              <input
                type="text"
                list="vv-model-presets"
                value={newFileModal.model}
                onChange={(e) => setNewFileModal({ ...newFileModal, model: e.target.value })}
                placeholder="Model tag (e.g. Custom, Gemini 2.5 Pro, Claude 3.7)"
                className={`h-9 px-3 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              />
            </div>

            <textarea
              rows={11}
              value={newFileModal.content}
              onKeyDown={(e) =>
                handleCodeTabKey(e, newFileModal.content, (next) =>
                  setNewFileModal({ ...newFileModal, content: next })
                )
              }
              onChange={(e) => setNewFileModal({ ...newFileModal, content: e.target.value })}
              placeholder="// Paste or write v1 code here..."
              className={`w-full p-3 rounded-md border vibevault-mono text-xs focus:outline-none vibevault-scrollbar ${
                isDark
                  ? 'bg-[#1e1e1e] border-[#30363d] text-[#e6edf3]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
              }`}
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFileModal(null)}
                className="px-3.5 py-1.5 rounded-md bg-[#21262d] text-xs text-[#c9d1d9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-xs font-bold text-white cursor-pointer"
              >
                Create File
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename / Move File Modal */}
      {renameFileModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setRenameFileModal(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleRenameFile}
            className={`w-full max-w-md rounded-lg border shadow-2xl p-4 space-y-3 ${
              isDark ? 'bg-[#161b22] border-[#30363d]' : 'bg-white border-[#d0d7de]'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Edit File Metadata</h3>
              <button
                type="button"
                onClick={() => setRenameFileModal(null)}
                className="text-[#8b949e] hover:text-white cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <input
              autoFocus
              type="text"
              required
              value={renameFileModal.name}
              onChange={(e) => setRenameFileModal({ ...renameFileModal, name: e.target.value })}
              className={`w-full h-9 px-3 rounded-md border vibevault-mono text-xs focus:outline-none ${
                isDark
                  ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
              }`}
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={renameFileModal.language}
                onChange={(e) =>
                  setRenameFileModal({ ...renameFileModal, language: e.target.value })
                }
                className={`h-9 px-2.5 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              >
                {VIBEVAULT_LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
              <select
                value={renameFileModal.folderId || ''}
                onChange={(e) =>
                  setRenameFileModal({ ...renameFileModal, folderId: e.target.value || null })
                }
                className={`h-9 px-2.5 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              >
                <option value="">No Folder</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameFileModal(null)}
                className="px-3 py-1.5 rounded-md bg-[#21262d] text-xs text-[#c9d1d9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-xs font-bold text-white cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add New Version Modal */}
      {addVersionModal && selectedFile && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setAddVersionModal(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddVersion}
            className={`w-full max-w-3xl rounded-lg border shadow-2xl p-5 space-y-3 ${
              isDark ? 'bg-[#161b22] border-[#30363d]' : 'bg-white border-[#d0d7de]'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold vibevault-mono">
                Add v{(versions[0]?.versionNumber || 0) + 1} — {selectedFile.name}
              </h3>
              <button
                type="button"
                onClick={() => setAddVersionModal(null)}
                className="text-[#8b949e] hover:text-white cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                autoFocus
                type="text"
                value={addVersionModal.note}
                onChange={(e) => setAddVersionModal({ ...addVersionModal, note: e.target.value })}
                placeholder="What changed in this iteration?"
                className={`h-9 px-3 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              />
              <input
                type="text"
                list="vv-model-presets"
                value={addVersionModal.model}
                onChange={(e) => setAddVersionModal({ ...addVersionModal, model: e.target.value })}
                placeholder="AI Model (Custom / Gemini / Claude / GPT)"
                className={`h-9 px-3 rounded-md border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                    : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
                }`}
              />
            </div>
            <textarea
              rows={13}
              value={addVersionModal.content}
              onKeyDown={(e) =>
                handleCodeTabKey(e, addVersionModal.content, (next) =>
                  setAddVersionModal({ ...addVersionModal, content: next })
                )
              }
              onChange={(e) =>
                setAddVersionModal({ ...addVersionModal, content: e.target.value })
              }
              className={`w-full p-3 rounded-md border vibevault-mono text-xs focus:outline-none vibevault-scrollbar ${
                isDark
                  ? 'bg-[#1e1e1e] border-[#30363d] text-[#e6edf3]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
              }`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddVersionModal(null)}
                className="px-3.5 py-1.5 rounded-md bg-[#21262d] text-xs text-[#c9d1d9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-xs font-bold text-white cursor-pointer"
              >
                Commit Version
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Version Metadata Modal */}
      {editVersionModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setEditVersionModal(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleUpdateVersionMeta}
            className={`w-full max-w-md rounded-lg border shadow-2xl p-4 space-y-3 ${
              isDark ? 'bg-[#161b22] border-[#30363d]' : 'bg-white border-[#d0d7de]'
            }`}
          >
            <h3 className="text-sm font-bold vibevault-mono">
              Edit v{editVersionModal.versionNumber} Metadata
            </h3>
            <input
              autoFocus
              type="text"
              value={editVersionModal.note}
              onChange={(e) => setEditVersionModal({ ...editVersionModal, note: e.target.value })}
              placeholder="Version note"
              className={`w-full h-9 px-3 rounded-md border text-xs focus:outline-none ${
                isDark
                  ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
              }`}
            />
            <input
              type="text"
              list="vv-model-presets"
              value={editVersionModal.model}
              onChange={(e) => setEditVersionModal({ ...editVersionModal, model: e.target.value })}
              placeholder="Model tag"
              className={`w-full h-9 px-3 rounded-md border text-xs focus:outline-none ${
                isDark
                  ? 'bg-[#0d1117] border-[#30363d] text-[#e6edf3]'
                  : 'bg-[#f6f8fa] border-[#d0d7de] text-[#1f2328]'
              }`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditVersionModal(null)}
                className="px-3 py-1.5 rounded-md bg-[#21262d] text-xs text-[#c9d1d9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-md bg-[#238636] hover:bg-[#2ea043] text-xs font-bold text-white cursor-pointer"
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
              Are you sure you want to delete{' '}
              <span className="font-semibold text-[#e6edf3]">{confirmDelete.label}</span>? This
              cannot be undone.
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

      <datalist id="vv-model-presets">
        {settings.customModels.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </div>
  );
};
