import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileText,
  BookOpen,
  ExternalLink,
  FolderOpen,
  Search,
  Plus,
  Trash2,
  Bookmark,
  RefreshCw,
  AlertTriangle,
  FileSpreadsheet,
  Presentation,
  Archive,
  File as FileIcon,
  Music,
  X,
} from 'lucide-react';
import { fileApi, WorkbenchLibraryFileItem } from '../../services/fileApi';
import {
  classifyExternalFile,
  extractParentDirectory,
  formatFileSizeArabic,
  getFileDisplayName,
} from '../../utils/externalFileHelpers';
import { normalizeArabicForLink } from '../../utils/crossLinkHelpers';
import { PdfReaderPanel, PdfReaderState } from '../editor/PdfReaderPanel';

interface WorkbenchFilesLibraryProps {
  onOpenMasala: (masalaId: string) => void;
  onPrefetchMasala?: (masalaId: string, immediate?: boolean) => void;
  onCountChange?: (count: number) => void;
}

type FilterKind = 'all' | 'pdf' | 'docs' | 'other';

export const WorkbenchFilesLibrary: React.FC<WorkbenchFilesLibraryProps> = ({
  onOpenMasala,
  onPrefetchMasala,
  onCountChange,
}) => {
  const [files, setFiles] = useState<WorkbenchLibraryFileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [readerState, setReaderState] = useState<PdfReaderState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fileApi.getLibrary();
      setFiles(list);
      onCountChange?.(list.length);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  const handleAddFiles = async () => {
    try {
      const res = await fileApi.browse({
        title: 'إضافة كتاب PDF أو ملف مرجعي إلى طاولة العمل',
        multiple: true,
        filterPreset: 'all',
      });
      if (res.cancelled || res.files.length === 0) return;
      const nonMedia = res.files.filter((f) => {
        const cat = classifyExternalFile(f.name || f.path).category;
        return cat !== 'image' && cat !== 'video';
      });
      if (nonMedia.length === 0) {
        setNotice('تم استبعاد الصور والفيديو — مخصص هذا القسم للكتب والمستندات والملفات.');
        return;
      }
      await fileApi.addStandaloneLibraryFiles(nonMedia);
      await loadLibrary();
    } catch (err: any) {
      setNotice(err?.message || 'تعذر إضافة الملفات');
    }
  };

  const handleDropToLibrary = async (e: React.DragEvent) => {
    const rawFiles = e.dataTransfer?.files;
    if (!rawFiles || rawFiles.length === 0) return;
    e.preventDefault();
    const list = Array.from(rawFiles).filter((f) => {
      const cat = classifyExternalFile(f.name).category;
      return cat !== 'image' && cat !== 'video';
    });
    if (list.length === 0) return;

    const resolvedMetas = [];
    for (const f of list) {
      const directPath = (f as any).path;
      if (typeof directPath === 'string' && directPath.trim()) {
        try {
          resolvedMetas.push(await fileApi.inspect(directPath.trim()));
          continue;
        } catch {
          // fall through
        }
      }
      const res = await fileApi.resolveDropped({
        fileName: f.name,
        fileSize: f.size || 0,
        lastModifiedMs: typeof f.lastModified === 'number' ? f.lastModified : undefined,
      });
      if (res.resolved && res.file) resolvedMetas.push(res.file);
    }

    if (resolvedMetas.length > 0) {
      await fileApi.addStandaloneLibraryFiles(resolvedMetas);
      await loadLibrary();
    } else {
      setNotice('استخدم زر "إضافة ملف" لاختيار الملفات من خارج المجلدات القياسية.');
    }
  };

  const handleRemoveStandalone = async (filePath: string) => {
    try {
      await fileApi.removeStandaloneLibraryFile(filePath);
      await loadLibrary();
    } catch {
      // ignore
    }
  };

  const filtered = useMemo(() => {
    const qNorm = normalizeArabicForLink(query);
    return files.filter((item) => {
      const cat = classifyExternalFile(item.fileName || item.filePath).category;
      if (filterKind === 'pdf' && cat !== 'pdf') return false;
      if (filterKind === 'docs' && !['word', 'ebook', 'text', 'presentation', 'spreadsheet'].includes(cat)) {
        return false;
      }
      if (filterKind === 'other' && ['pdf', 'word', 'ebook', 'text', 'presentation', 'spreadsheet'].includes(cat)) {
        return false;
      }
      if (!qNorm) return true;
      const haystack = normalizeArabicForLink(
        `${item.displayName} ${item.fileName} ${item.note || ''} ${item.masail.map((m) => m.title).join(' ')}`
      );
      return haystack.includes(qNorm) || item.filePath.toLowerCase().includes(query.toLowerCase());
    });
  }, [files, filterKind, query]);

  const renderIcon = (nameOrPath: string) => {
    const cat = classifyExternalFile(nameOrPath).category;
    if (cat === 'pdf' || cat === 'word' || cat === 'text') return <FileText size={16} />;
    if (cat === 'ebook') return <BookOpen size={16} />;
    if (cat === 'spreadsheet') return <FileSpreadsheet size={16} />;
    if (cat === 'presentation') return <Presentation size={16} />;
    if (cat === 'archive') return <Archive size={16} />;
    if (cat === 'audio') return <Music size={16} />;
    return <FileIcon size={16} />;
  };

  return (
    <div
      dir="rtl"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => void handleDropToLibrary(e)}
      className="flex-1 overflow-y-auto custom-scrollbar px-5 sm:px-8 py-5 space-y-4 bg-[#FAF9F6]"
    >
      {/* Calm Search & Add Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[240px] max-w-md bg-white border border-stone-200/80 rounded-xl px-3 py-1.5">
          <Search size={14} className="text-stone-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث في الكتب والملفات المربوطة..."
            className="flex-1 text-xs bg-transparent text-stone-800 placeholder:text-stone-400 focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="text-stone-400 hover:text-stone-700 cursor-pointer">
              <X size={12} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              ['all', 'الكل'],
              ['pdf', 'PDF'],
              ['docs', 'مستندات وكتب'],
              ['other', 'أخرى'],
            ] as Array<[FilterKind, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterKind(id)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                filterKind === id
                  ? 'bg-stone-800 text-white border-stone-800'
                  : 'bg-white hover:bg-stone-100/70 text-stone-600 border-stone-200/80'
              }`}
            >
              {label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => void loadLibrary()}
            title="تحديث القائمة"
            className="p-1.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-200/80 text-stone-500 hover:text-stone-800 cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>

          <button
            type="button"
            onClick={() => void handleAddFiles()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100/80 border border-amber-200/90 text-amber-950 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus size={13} />
            <span>ربط ملف / PDF</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-3.5 py-2 rounded-xl bg-amber-50/75 border border-amber-200/80 text-amber-900 text-xs flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-amber-600 hover:text-amber-900 cursor-pointer">
            <X size={12} />
          </button>
        </div>
      )}

      {/* Grid of Lightweight Cards */}
      {loading ? (
        <div className="py-16 text-center text-xs text-stone-400">جاري فهرسة الملفات والمراجع...</div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center space-y-2 border border-dashed border-stone-300/80 rounded-2xl bg-white/60">
          <div className="text-sm font-semibold text-stone-700">لا توجد ملفات أو كتب PDF مطابقة هنا بعد</div>
          <p className="text-xs text-stone-500">
            أسقط أي ملف داخل أي مسألة أو هنا مباشرة لتجميع كل كتبك ومستنداتك في مكان واحد هادئ.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((item) => {
            const cat = classifyExternalFile(item.fileName || item.filePath);
            const title = getFileDisplayName(item.fileName || item.filePath, item.displayName);
            const sizeStr = formatFileSizeArabic(item.fileSize);
            const dir = extractParentDirectory(item.filePath);

            return (
              <div
                key={item.id}
                className="group rounded-xl bg-white/85 hover:bg-white border border-stone-200/75 hover:border-stone-300/90 p-3.5 space-y-2.5 transition-all"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                        item.isPdf
                          ? 'bg-rose-50/80 border-rose-200/70 text-rose-700'
                          : 'bg-stone-100/80 border-stone-200/80 text-stone-600'
                      }`}
                    >
                      {renderIcon(item.fileName || item.filePath)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-stone-900 truncate" title={item.filePath}>
                        {title}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-stone-500 flex-wrap">
                        <span className="uppercase font-mono text-[10px]">{cat.badgeText}</span>
                        {sizeStr && (
                          <>
                            <span>·</span>
                            <span dir="ltr">{sizeStr}</span>
                          </>
                        )}
                        {item.isPdf && item.pdfPageCount ? (
                          <>
                            <span>·</span>
                            <span>{item.pdfPageCount} صفحة</span>
                          </>
                        ) : null}
                      </div>
                      {dir && (
                        <div dir="ltr" title={item.filePath} className="text-[10px] font-mono text-stone-400 truncate max-w-[230px]">
                          {dir}
                        </div>
                      )}
                    </div>
                  </div>

                  {!item.exists && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] shrink-0">
                      <AlertTriangle size={10} />
                      <span>مفقود</span>
                    </span>
                  )}
                </div>

                {/* Linked Masail Chips */}
                {item.masail.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap pt-1 border-t border-stone-100">
                    {item.masail.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onMouseEnter={() => onPrefetchMasala?.(m.id, false)}
                        onClick={() => onOpenMasala(m.id)}
                        className="px-2 py-0.5 rounded-md bg-stone-100/80 hover:bg-amber-50 border border-stone-200/60 text-[10.5px] text-stone-700 hover:text-amber-900 truncate max-w-[180px] cursor-pointer"
                      >
                        {m.title || 'مسألة'}
                        {m.targetPage ? ` (ص ${m.targetPage})` : ''}
                      </button>
                    ))}
                  </div>
                )}

                {/* Saved Bookmarks */}
                {item.bookmarks.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {item.bookmarks.slice(0, 4).map((bm, i) => (
                      <button
                        key={`${bm.id}_${i}`}
                        type="button"
                        onClick={() => {
                          if (item.isPdf && item.filePath) {
                            setReaderState({
                              filePath: item.filePath,
                              displayName: title,
                              page: bm.page || 1,
                              pdfPageCount: item.pdfPageCount,
                              mode: 'modal',
                              bookmarks: item.bookmarks,
                            });
                          }
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-50/70 hover:bg-amber-100/80 border border-amber-200/60 text-[10px] text-amber-900 cursor-pointer"
                      >
                        <Bookmark size={9} />
                        <span>{bm.page ? `ص ${bm.page}: ` : ''}{bm.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Calm Actions */}
                <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-stone-100">
                  <div className="flex items-center gap-1">
                    {item.isPdf && item.exists && (
                      <button
                        type="button"
                        onClick={() =>
                          setReaderState({
                            filePath: item.filePath,
                            displayName: title,
                            page: item.targetPage || 1,
                            pdfPageCount: item.pdfPageCount,
                            mode: 'modal',
                            bookmarks: item.bookmarks,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50/85 hover:bg-rose-100/85 border border-rose-200/80 text-rose-900 text-[11px] font-semibold cursor-pointer"
                      >
                        <BookOpen size={12} />
                        <span>قراءة</span>
                      </button>
                    )}

                    {item.exists && (
                      <button
                        type="button"
                        onClick={() => void fileApi.openExternal(item.filePath, item.targetPage)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-stone-100/80 hover:bg-stone-200/70 text-stone-700 text-[11px] font-medium cursor-pointer"
                      >
                        <ExternalLink size={11} />
                        <span>فتح</span>
                      </button>
                    )}

                    {item.filePath && (
                      <button
                        type="button"
                        onClick={() => void fileApi.revealInExplorer(item.filePath)}
                        title="إظهار في المجلد"
                        className="p-1.5 rounded-lg text-stone-500 hover:text-stone-800 hover:bg-stone-100 cursor-pointer"
                      >
                        <FolderOpen size={12} />
                      </button>
                    )}
                  </div>

                  {item.isStandalone && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveStandalone(item.filePath)}
                      title="إزالة من مكتبة الطاولة"
                      className="p-1.5 rounded-lg text-stone-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {readerState && (
        <PdfReaderPanel
          reader={readerState}
          onClose={() => setReaderState(null)}
          onChangeMode={(mode) => setReaderState((prev) => (prev ? { ...prev, mode } : null))}
          onChangePage={(page) => setReaderState((prev) => (prev ? { ...prev, page } : null))}
        />
      )}
    </div>
  );
};
