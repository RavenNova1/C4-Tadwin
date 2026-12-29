import React, { useState, useRef } from 'react';
import {
  Upload,
  FileText,
  Archive,
  CheckCircle2,
  AlertTriangle,
  X,
  Layers,
  RefreshCw,
  FileJson,
  ShieldAlert,
} from 'lucide-react';
import { parseImportFile, ParsedImportData } from '../../utils/importer';
import { vaultService } from '../../services/vaultService';

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSuccess: (result: { importedMasailCount?: number; importedFoldersCount?: number }) => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  onClose,
  onImportSuccess,
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [parsedData, setParsedData] = useState<ParsedImportData | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [confirmReplaceStep, setConfirmReplaceStep] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successResult, setSuccessResult] = useState<{
    masailCount: number;
    foldersCount: number;
    message: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const resetState = () => {
    setParsedData(null);
    setError(null);
    setSuccessResult(null);
    setConfirmReplaceStep(false);
    setLoading(false);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      await processFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      await processFile(e.target.files[0]);
    }
  };

  const processFile = async (file: File) => {
    setError(null);
    setLoading(true);
    try {
      const parsed = await parseImportFile(file);
      if (parsed.type === 'unknown') {
        throw new Error(
          'نوع الملف غير مدعوم. يرجى اختيار ملف نسخة احتياطية (.zip, .db, .sqlite, .zst, .json, .txt) أو ملف ماركداون (.md)'
        );
      }
      // Default to 'merge' safely for ZIP/DB/ZST/.txt bundle imports so users never accidentally wipe an existing vault.
      // Only explicit JSON Compendium backups with settings default to 'replace', and still require secondary confirmation.
      if (parsed.type === 'compendium_json' && parsed.hasSettings && file.name.toLowerCase().endsWith('.json')) {
        setMode('replace');
      } else {
        setMode('merge');
      }
      setConfirmReplaceStep(false);
      setParsedData(parsed);
    } catch (err: any) {
      setError(err.message || 'فشل فحص الملف، تأكد من صحة التنسيق');
      setParsedData(null);
    } finally {
      setLoading(false);
    }
  };

  const handleExecuteImport = async () => {
    if (!parsedData) return;
    if (mode === 'replace' && !confirmReplaceStep) {
      setConfirmReplaceStep(true);
      return;
    }
    setConfirmReplaceStep(false);
    setLoading(true);
    setError(null);

    try {
      let res: any;
      if (parsedData.type === 'zip_archive' && parsedData.rawFile) {
        res = await vaultService.importZipFile(parsedData.rawFile, mode);
      } else if (parsedData.type === 'zip_archive' && parsedData.base64Data) {
        res = await vaultService.importZipBackup(parsedData.base64Data, mode);
      } else {
        res = await vaultService.importBackup(parsedData.rawPayload, mode);
      }

      if (!res.success) {
        throw new Error(res.error || 'فشلت عملية الاستيراد');
      }

      const importedMasail = res.importedMasailCount ?? (parsedData.masailCount > 0 ? parsedData.masailCount : 1);
      const importedFolders = res.importedFoldersCount ?? parsedData.foldersCount ?? 0;

      setSuccessResult({
        masailCount: importedMasail,
        foldersCount: importedFolders,
        message: res.message || 'تم الاستيراد بنجاح',
      });

      onImportSuccess({
        importedMasailCount: importedMasail,
        importedFoldersCount: importedFolders,
      });
    } catch (err: any) {
      console.error('Execute Import Error:', err);
      setError(err.message || 'تعذر إتمام الاستيراد إلى الخزانة');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-enter">
      <div
        className="bg-white rounded-2xl shadow-2xl border border-amber-200/80 w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh] modal-enter"
        style={{ direction: 'rtl' }}
      >
        {/* Modal Header */}
        <div className="p-4 md:p-5 border-b border-gray-100 bg-gradient-to-l from-amber-50/70 via-white to-amber-50/30 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-amber-100 text-amber-900 shadow-2xs">
              <Upload size={20} className="text-amber-800" />
            </span>
            <div>
              <h3 className="font-bold text-gray-900 text-base font-serif">
                استيراد واسترجاع البيانات والنسخ الاحتياطية
              </h3>
              <p className="text-xs text-gray-500">
                استيراد نسخ الموسوعة الشاملة (JSON)، أرشيف الخزانة (ZIP)، أو ملفات الماركداون
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              resetState();
              onClose();
            }}
            className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Content */}
        <div className="p-6 overflow-y-auto space-y-5 custom-scrollbar text-sm">
          {/* Error Banner */}
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-start gap-2.5 text-xs">
              <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1 font-medium">{error}</div>
            </div>
          )}

          {/* Success Screen */}
          {successResult ? (
            <div className="text-center py-6 space-y-4">
              <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center mx-auto shadow-xs animate-in zoom-in-90 duration-200">
                <CheckCircle2 size={32} />
              </div>
              <div>
                <h4 className="text-lg font-bold text-gray-900 font-serif mb-1">
                  اكتمل الاستيراد بنجاح
                </h4>
                <p className="text-xs text-gray-600">{successResult.message}</p>
              </div>

              <div className="inline-flex items-center gap-4 bg-emerald-50/80 border border-emerald-200/80 px-4 py-2.5 rounded-xl text-xs text-emerald-900">
                <span>تم إدراج: <b>{successResult.masailCount}</b> مسألة</span>
                {successResult.foldersCount > 0 && (
                  <span>• <b>{successResult.foldersCount}</b> مجلد</span>
                )}
              </div>

              <div className="pt-3">
                <button
                  type="button"
                  onClick={() => {
                    resetState();
                    onClose();
                  }}
                  className="px-6 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
                >
                  العودة إلى المحرر واستعراض المسائل
                </button>
              </div>
            </div>
          ) : !parsedData ? (
            /* File Dropzone & Selection */
            <div className="space-y-4">
              <div
                onDragEnter={handleDrag}
                onDragLeave={handleDrag}
                onDragOver={handleDrag}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-[border-color,background-color,transform] duration-150 flex flex-col items-center justify-center gap-3 ${
                  dragActive
                    ? 'border-amber-600 bg-amber-50/80 scale-[1.01]'
                    : 'border-amber-200 hover:border-amber-400 bg-amber-50/30 hover:bg-amber-50/60'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.zip,.db,.sqlite,.sqlite3,.zst,.md,.markdown,.txt"
                  onChange={handleFileChange}
                  className="hidden"
                />

                <div className="p-4 bg-white rounded-2xl shadow-xs border border-amber-200 text-amber-800">
                  <Upload size={28} />
                </div>

                <div>
                  <div className="font-bold text-gray-800 text-sm mb-1">
                    اسحب وأفلت ملف النسخة الاحتياطية هنا أو انقر للاختيار
                  </div>
                  <div className="text-xs text-gray-500">
                    يدعم: أرشيف الخزانة <span className="font-mono text-amber-900 font-bold">.zip</span>، قاعدة البيانات <span className="font-mono text-amber-900 font-bold">.db / .sqlite</span>، النسخ المضغوطة <span className="font-mono text-amber-900 font-bold">.zst</span>، النسخ الشاملة <span className="font-mono text-amber-900 font-bold">.json</span>، وملفات <span className="font-mono text-amber-900 font-bold">.md / .txt</span>
                  </div>
                </div>

                <button
                  type="button"
                  className="mt-1 px-4 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-bold transition-colors shadow-2xs cursor-pointer"
                >
                  استعراض الملفات في جهازك
                </button>
              </div>

              {/* Supported formats description pills */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl flex items-center gap-2.5">
                  <Archive size={18} className="text-amber-700 shrink-0" />
                  <div className="text-right min-w-0">
                    <div className="text-xs font-bold text-gray-800 truncate">أرشيف شامل (.ZIP)</div>
                    <div className="text-[10px] text-gray-500 truncate">المسائل والمجلدات والصحابة والمرفقات</div>
                  </div>
                </div>

                <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl flex items-center gap-2.5">
                  <FileJson size={18} className="text-amber-700 shrink-0" />
                  <div className="text-right min-w-0">
                    <div className="text-xs font-bold text-gray-800 truncate">نسخة شاملة (.JSON)</div>
                    <div className="text-[10px] text-gray-500 truncate">ملف موحد محمول لكافة البيانات</div>
                  </div>
                </div>

                <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl flex items-center gap-2.5">
                  <FileText size={18} className="text-amber-700 shrink-0" />
                  <div className="text-right min-w-0">
                    <div className="text-xs font-bold text-gray-800 truncate">حزمة بيانات (.TXT / .MD)</div>
                    <div className="text-[10px] text-gray-500 truncate">حزمة حفظ شاملة أو ماركداون</div>
                  </div>
                </div>
              </div>

              {/* Direct Cross-PC Export / Backup Bar */}
              <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-emerald-950">
                  <div className="font-bold">هل تريد نقل خزانتك الحالية إلى جهاز آخر؟</div>
                  <div className="text-[11px] text-emerald-800/80">
                    حمّل نسخة احتياطية مطابقة 100% واستوردها في أي نسخة أخرى من جامع المسائل:
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href="/api/backup/universal"
                    className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold transition-colors shadow-2xs"
                  >
                    تنزيل أرشيف شامل (.ZIP)
                  </a>
                  <a
                    href="/api/vault/export-full-json"
                    className="px-3 py-1.5 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 rounded-lg text-xs font-bold transition-colors"
                  >
                    تنزيل ملف موحد (.JSON)
                  </a>
                </div>
              </div>
            </div>
          ) : (
            /* File Preview & Import Configuration */
            <div className="space-y-4">
              {/* File Info Card */}
              <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    {parsedData.type === 'zip_archive' ? (
                      <Archive size={20} className="text-amber-800" />
                    ) : (
                      <FileJson size={20} className="text-amber-800" />
                    )}
                    <div>
                      <div className="font-bold text-gray-900 text-sm truncate max-w-xs md:max-w-sm">
                        {parsedData.filename}
                      </div>
                      <div className="text-[11px] text-gray-500">
                        الحجم: {(parsedData.filesize / 1024).toFixed(1)} KB
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={resetState}
                    className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-amber-100 rounded-lg text-xs transition-colors cursor-pointer"
                    title="تغيير الملف"
                  >
                    تغيير الملف
                  </button>
                </div>

                <div className="pt-2 border-t border-amber-200/60 flex items-center justify-between text-xs text-amber-950 font-medium">
                  <span>{parsedData.summaryText}</span>
                  {parsedData.exportedAt && (
                    <span className="text-[10px] text-gray-500 font-mono">
                      تاريخ النسخة: {new Date(parsedData.exportedAt).toLocaleDateString('ar-EG')}
                    </span>
                  )}
                </div>
              </div>

              {/* Import Mode Radio Options */}
              <div className="space-y-2 pt-1">
                <label className="block text-xs font-bold text-gray-700">
                  اختر طريقة الاستيراد والتطبيق على الخزانة:
                </label>

                <div className="grid grid-cols-1 gap-2.5">
                  {/* Merge Option (Recommended) */}
                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-[background-color,border-color,box-shadow] duration-150 ${
                      mode === 'merge'
                        ? 'bg-amber-50/70 border-amber-400 shadow-2xs ring-1 ring-amber-400/50'
                        : 'bg-white border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="importMode"
                      checked={mode === 'merge'}
                      onChange={() => {
                        setMode('merge');
                        setConfirmReplaceStep(false);
                      }}
                      className="mt-0.5 accent-amber-700"
                    />
                    <div className="space-y-0.5">
                      <div className="font-bold text-xs text-gray-900 flex items-center gap-1.5">
                        <Layers size={13} className="text-amber-700" />
                        <span>دمج ذكي (Merge) — مستحسن</span>
                      </div>
                      <p className="text-[11px] text-gray-500 leading-relaxed">
                        يحتفظ بكافة مسائلك ومجلداتك الحالية في خزانة AlJami_Vault، ويضيف المسائل والمجلدات الجديدة، ويحدّث أي مسألة متطابقة بالمعرّف. لا يؤدي لأي حذف.
                      </p>
                    </div>
                  </label>

                  {/* Full Restore / Replace Option */}
                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-[background-color,border-color,box-shadow] duration-150 ${
                      mode === 'replace'
                        ? 'bg-rose-50/70 border-rose-400 shadow-2xs ring-1 ring-rose-400/50'
                        : 'bg-white border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="importMode"
                      checked={mode === 'replace'}
                      onChange={() => {
                        setMode('replace');
                        setConfirmReplaceStep(false);
                      }}
                      className="mt-0.5 accent-rose-700"
                    />
                    <div className="space-y-0.5">
                      <div className="font-bold text-xs text-rose-950 flex items-center gap-1.5">
                        <ShieldAlert size={13} className="text-rose-600" />
                        <span>استبدال واسترجاع كامل (Full Restore)</span>
                      </div>
                      <p className="text-[11px] text-rose-700/80 leading-relaxed">
                        استبدال الخزانة بالكامل بمحتويات النسخة الاحتياطية المستوردة. يُستخدم عند الرغبة في استعادة حالة الخزانة السابقة تماماً.
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Warning for replace mode */}
              {mode === 'replace' && (
                <div className={`p-3 border text-xs rounded-xl flex items-start gap-2 ${
                  confirmReplaceStep
                    ? 'bg-rose-50 border-rose-400 text-rose-950'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}>
                  <AlertTriangle size={15} className={`${confirmReplaceStep ? 'text-rose-700' : 'text-amber-700'} shrink-0 mt-0.5`} />
                  <span>
                    {confirmReplaceStep
                      ? 'تأكيد نهائي: سيتم استبدال المسائل الحالية (والبيانات المتضمنة في النسخة من مجلدات وإعدادات وصحابة وفواصل ولقطات ومرفقات). اضغط مرة أخرى للمتابعة — سيتم حفظ نسخة أمان تلقائياً قبل الاستبدال.'
                      : 'تنبيه: نمط الاستبدال سيمسح المسائل الحالية ويستبدلها — وكذلك المجلدات والإعدادات وحافظ الصحابة والفواصل واللقطات والمرفقات المتضمنة في النسخة المستوردة.'}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 bg-gray-50 border-t border-gray-100 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              resetState();
              onClose();
            }}
            className="px-4 py-2 text-gray-600 hover:text-gray-900 rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            إلغاء
          </button>

          {parsedData && !successResult && (
            <button
              type="button"
              onClick={handleExecuteImport}
              disabled={loading}
              className={`flex items-center gap-2 px-5 py-2 text-white rounded-xl text-xs font-bold shadow-xs transition-[background-color,opacity,transform] duration-150 active:scale-[0.98] cursor-pointer ${
                mode === 'replace'
                  ? 'bg-rose-700 hover:bg-rose-800'
                  : 'bg-amber-700 hover:bg-amber-800'
              } disabled:opacity-50`}
            >
              {loading ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  <span>جارٍ استيراد البيانات إلى AlJami_Vault...</span>
                </>
              ) : (
                <>
                  <Upload size={14} />
                  <span>
                    {mode === 'replace'
                      ? confirmReplaceStep
                        ? 'نعم، أؤكد الاستبدال الكامل الآن'
                        : 'متابعة للاستبدال والاسترجاع'
                      : 'تأكيد الدمج والاستيراد'}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
