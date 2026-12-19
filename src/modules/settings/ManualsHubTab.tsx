import React, { useMemo, useState } from 'react';
import { BookOpenCheck, Check, Copy, Download, FileText, Search } from 'lucide-react';
import { MarkdownViewer } from '../../components/common/MarkdownViewer';
import compressionBlueprintDoc from '../../../Manuals/01_Compression_Blueprint.md?raw';
import hadithDbCompressionDoc from '../../../Manuals/02_Hadith_DB_v3_Compression.md?raw';
import tilawaSyncManualDoc from '../../../Manuals/03_Tilawa_and_QAudio_Phone_Sync.md?raw';
import aiCopilotManualDoc from '../../../Manuals/04_AI_Copilot_and_Shamela_MCP.md?raw';
import editorCommandsManualDoc from '../../../Manuals/05_Masail_Editor_Commands_and_Shortcuts.md?raw';
import backupArchitectureManualDoc from '../../../Manuals/06_Backup_Restore_and_Storage_Architecture.md?raw';
import quranTadabburManualDoc from '../../../Manuals/07_Quran_Tadabbur_and_Book_Pages.md?raw';
import projectReadmeDoc from '../../../README.md?raw';

export interface AppManualEntry {
  id: string;
  title: string;
  subtitle: string;
  filename: string;
  badge: string;
  content: string;
}

/**
 * Central registry of built-in technical blueprints, specs, and app manuals
 * sourced directly from `Manuals/` and `README.md`.
 */
export const APP_MANUALS: readonly AppManualEntry[] = [
  {
    id: 'compression_blueprint',
    title: 'دليل الضغط للذكاء الاصطناعي (AlJami Compression Blueprint)',
    subtitle: 'المخطط الشامل لضغط قاعدة الحديث وaljami.db وحزمة التطبيق التنفيذية دون فقد أي بيانات',
    filename: '01_Compression_Blueprint.md',
    badge: 'هندسة الضغط',
    content: compressionBlueprintDoc,
  },
  {
    id: 'hadith_db_v3',
    title: 'مواصفات قاعدة الحديث v3 (hadith.db Schema & CII-v3)',
    subtitle: 'تفاصيل ضغط الـ 68,560 حديثاً وفهرس CII-v3 ونتائج سرعة البحث الموثقة',
    filename: '02_Hadith_DB_v3_Compression.md',
    badge: 'قاعدة الحديث',
    content: hadithDbCompressionDoc,
  },
  {
    id: 'tilawa_qaudio_sync',
    title: 'دليل تلاوة ومزامنة الهاتف (Tilawa & QAudio Sync)',
    subtitle: 'المسارات الثلاثية، ضغط Opus (12–32k)، التحميل عبر yt-dlp، إعداد PHP ودقة المزامنة مع الأندرويد',
    filename: '03_Tilawa_and_QAudio_Phone_Sync.md',
    badge: 'تلاوة والسيرفر',
    content: tilawaSyncManualDoc,
  },
  {
    id: 'quran_tadabbur_pages',
    title: 'دليل التدبر وصفحات «القرآن تدبر وعمل»',
    subtitle: 'شرح قسم التدبر، بطاقات الآيات المصغّرة، مسار تخزين Tadabbur_Pages/ وطريقة إضافة سور إضافية',
    filename: '07_Quran_Tadabbur_and_Book_Pages.md',
    badge: 'التدبر والكتاب',
    content: quranTadabburManualDoc,
  },
  {
    id: 'masail_editor_shortcuts',
    title: 'دليل المحرر والأوامر والاختصارات (Masail Editor)',
    subtitle: 'أوامر /، المطويات، روابط Wiki وTransclusion، لصق Markdown، المسودة، وجميع الاختصارات',
    filename: '05_Masail_Editor_Commands_and_Shortcuts.md',
    badge: 'المحرر والاختصارات',
    content: editorCommandsManualDoc,
  },
  {
    id: 'backup_storage_architecture',
    title: 'دليل التخزين والنسخ الاحتياطي والنقل (Vault & Backups)',
    subtitle: 'الوضع المحمول portable.flag، لقطات دلتا، النسخ اليومي المضغوط، المرفقات والنقل لجهاز آخر',
    filename: '06_Backup_Restore_and_Storage_Architecture.md',
    badge: 'الحفظ والنقل',
    content: backupArchitectureManualDoc,
  },
  {
    id: 'ai_copilot_shamela',
    title: 'دليل المساعد الذكي وShamela MCP (مرجع اختياري)',
    subtitle: 'إعداد LM Studio وOllama وGemini، معالجة <think> ومهل WinHTTP، وملاحظات MCP الاحتياطية',
    filename: '04_AI_Copilot_and_Shamela_MCP.md',
    badge: 'AI / MCP',
    content: aiCopilotManualDoc,
  },
  {
    id: 'project_readme',
    title: 'الدليل المعماري الكامل والاختصارات (README.md)',
    subtitle: 'شرح معمارية النظام، الذاكرة المنخفضة، جميع الأقسام، اختصارات لوحة المفاتيح، وبناء الإصدارات',
    filename: 'README.md',
    badge: 'الدليل العام',
    content: projectReadmeDoc,
  },
];

export const ManualsHubTab: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>(APP_MANUALS[0].id);
  const [filterQuery, setFilterQuery] = useState('');
  const [contentDir, setContentDir] = useState<'ltr' | 'rtl'>('ltr');
  const [showRaw, setShowRaw] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredManuals = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return APP_MANUALS;
    return APP_MANUALS.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.subtitle.toLowerCase().includes(q) ||
        m.badge.toLowerCase().includes(q) ||
        m.content.toLowerCase().includes(q)
    );
  }, [filterQuery]);

  const activeManual = useMemo(
    () =>
      filteredManuals.find((m) => m.id === selectedId) ||
      filteredManuals[0] ||
      APP_MANUALS[0],
    [filteredManuals, selectedId]
  );

  const handleCopy = async () => {
    if (!activeManual) return;
    try {
      await navigator.clipboard.writeText(activeManual.content);
      setCopiedId(activeManual.id);
      setTimeout(() => setCopiedId((cur) => (cur === activeManual.id ? null : cur)), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownload = () => {
    if (!activeManual) return;
    const blob = new Blob([activeManual.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeManual.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="w-4 h-4 text-emerald-700" />
            <div>
              <h3 className="text-sm font-extrabold text-stone-900">
                الأدلة والمخططات الفنية المدمجة ({APP_MANUALS.length})
              </h3>
              <p className="text-[11px] text-stone-600">
                مستودع موحّد لكل الأدلة والمواصفات التقنية في التطبيق — جاهز لإضافة المزيد لاحقاً.
              </p>
            </div>
          </div>

          <div className="relative min-w-[190px]">
            <Search className="w-3.5 h-3.5 text-stone-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="بحث في الأدلة والمخططات..."
              className="w-full h-8 pr-8 pl-2.5 rounded-lg bg-[#F5F2EB] border border-[#CFC8BB] text-xs text-stone-900 focus:outline-none focus:border-stone-500"
            />
          </div>
        </div>

        {/* Manual Selector Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {filteredManuals.map((manual) => {
            const isSelected = activeManual?.id === manual.id;
            return (
              <button
                key={manual.id}
                type="button"
                onClick={() => setSelectedId(manual.id)}
                className={`text-right p-3 rounded-xl border transition cursor-pointer flex flex-col justify-between gap-1.5 ${
                  isSelected
                    ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                    : 'bg-[#F5F2EB] hover:bg-white text-stone-900 border-[#CFC8BB]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-extrabold leading-snug">{manual.title}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                      isSelected
                        ? 'bg-amber-400/20 text-amber-200 border border-amber-300/30'
                        : 'bg-[#E6DFD1] text-stone-700 border border-[#D4CCB8]'
                    }`}
                  >
                    {manual.badge}
                  </span>
                </div>
                <p
                  className={`text-[10.5px] leading-relaxed line-clamp-2 ${
                    isSelected ? 'text-stone-300' : 'text-stone-600'
                  }`}
                >
                  {manual.subtitle}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Manual Viewer */}
      {activeManual && (
        <div className="rounded-xl border border-[#D5CEC2] bg-[#FAF8F4] overflow-hidden shadow-xs">
          <div className="px-4 py-2.5 bg-[#ECE6DA] border-b border-[#D5CEC2] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-amber-800 shrink-0" />
              <span className="text-xs font-extrabold text-stone-900 truncate">
                {activeManual.title}
              </span>
              <span
                dir="ltr"
                className="text-[10.5px] font-mono text-stone-500 hidden sm:inline"
              >
                ({activeManual.filename})
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowRaw((v) => !v)}
                className="h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-bold text-stone-700 cursor-pointer"
                title="التبديل بين العرض المنسّق والنص الخام"
              >
                {showRaw ? 'عرض منسّق' : 'Markdown خام'}
              </button>
              <button
                type="button"
                onClick={() => setContentDir((d) => (d === 'ltr' ? 'rtl' : 'ltr'))}
                className="h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-bold text-stone-700 cursor-pointer"
                title="تبديل اتجاه العرض"
              >
                {contentDir === 'ltr' ? 'LTR' : 'RTL'}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-bold text-stone-800 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId === activeManual.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    <span className="text-emerald-800">تم النسخ</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>نسخ الكل</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="h-7 px-2.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تحميل .md</span>
              </button>
            </div>
          </div>

          {showRaw ? (
            <pre
              dir={contentDir}
              className="p-4 text-[12px] leading-relaxed font-mono text-stone-800 whitespace-pre-wrap break-words max-h-[62vh] overflow-y-auto select-text"
            >
              {activeManual.content}
            </pre>
          ) : (
            <div className="p-5 max-h-[62vh] overflow-y-auto">
              <MarkdownViewer content={activeManual.content} dir={contentDir} />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
