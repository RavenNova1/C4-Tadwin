import React, { useEffect, useRef, useState } from 'react';
import { AtSign, Bookmark, Link2, PlaySquare, Globe, X } from 'lucide-react';
import { clampFloatingPosition } from '../../utils/editorHelpers';
import { extractStandaloneUrl, parseEmbedTarget } from '../../utils/embedHelpers';

export type PasteLinkChoice = 'mention' | 'embed' | 'bookmark' | 'url';

interface PasteLinkPopoverProps {
  isOpen: boolean;
  url: string;
  position: { top: number; left: number };
  onChoose: (choice: PasteLinkChoice) => void;
  onDismiss: () => void;
}

/**
 * Notion-style floating "Paste as / لصق كـ" menu that appears right below a pasted URL.
 * Supports keyboard navigation (↑/↓/Enter/Esc) and instant dismiss on click-outside or typing.
 */
export const PasteLinkPopover: React.FC<PasteLinkPopoverProps> = ({
  isOpen,
  url,
  position,
  onChoose,
  onDismiss,
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const popoverRef = useRef<HTMLDivElement>(null);

  const target = parseEmbedTarget(url);

  const options: {
    id: PasteLinkChoice;
    arLabel: string;
    enLabel: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'mention',
      arLabel: 'إشارة مضمّنة',
      enLabel: 'Mention',
      icon: <AtSign size={14} className="text-amber-400 shrink-0" />,
    },
    {
      id: 'embed',
      arLabel: target.embedActionLabelAr,
      enLabel: target.embedActionLabelEn,
      icon:
        target.kind === 'video' || target.kind === 'audio' ? (
          <PlaySquare size={14} className="text-rose-400 shrink-0" />
        ) : (
          <Globe size={14} className="text-sky-400 shrink-0" />
        ),
    },
    {
      id: 'bookmark',
      arLabel: 'بطاقة مرجعية',
      enLabel: 'Bookmark',
      icon: <Bookmark size={14} className="text-emerald-400 shrink-0" />,
    },
    {
      id: 'url',
      arLabel: 'رابط نصي عادي',
      enLabel: 'URL',
      icon: <Link2 size={14} className="text-stone-400 shrink-0" />,
    },
  ];

  useEffect(() => {
    setSelectedIndex(0);
  }, [url, isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev + 1) % options.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev - 1 + options.length) % options.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const chosen = options[selectedIndex];
        if (chosen) onChoose(chosen.id);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onDismiss();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [isOpen, selectedIndex, onChoose, onDismiss]);

  if (!isOpen || !url) return null;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const clamped = clampFloatingPosition(position, { width: 256, height: 224 }, { width: viewportW, height: viewportH });

  return (
    <div
      ref={popoverRef}
      id="paste-link-popover"
      data-testid="paste-link-popover"
      dir="rtl"
      style={{ top: clamped.top, left: clamped.left }}
      className="fixed z-50 w-64 rounded-xl bg-[#202020] text-stone-100 border border-stone-700/90 shadow-2xl p-1.5 select-none modal-enter"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] text-stone-400 font-sans">
        <span className="font-semibold">لصق كـ</span>
        <span dir="ltr" className="text-[10px] font-mono text-stone-500">
          Paste as
        </span>
      </div>

      <div className="space-y-0.5">
        {options.map((opt, idx) => {
          const isSelected = idx === selectedIndex;
          return (
            <button
              key={opt.id}
              id={`paste-as-${opt.id}`}
              data-testid={`paste-as-${opt.id}`}
              type="button"
              onMouseEnter={() => setSelectedIndex(idx)}
              onClick={() => onChoose(opt.id)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-right transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-stone-700/85 text-white'
                  : 'text-stone-200 hover:bg-stone-800/80'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                {opt.icon}
                <span className="text-xs font-bold font-sans truncate">{opt.arLabel}</span>
              </span>
              <span dir="ltr" className="text-[10.5px] font-mono text-stone-400 shrink-0">
                {opt.enLabel}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-1 pt-1 border-t border-stone-800 px-2 py-0.5 flex items-center justify-between text-[10px] text-stone-500 font-sans">
        <span>↑↓ للتنقل · Enter للاختيار</span>
        <span dir="ltr">Esc</span>
      </div>
    </div>
  );
};

interface InsertEmbedPromptProps {
  mode: 'embed' | 'bookmark' | null;
  onConfirm: (url: string, mode: 'embed' | 'bookmark') => void;
  onClose: () => void;
}

/**
 * Clean inline modal for inserting an Embed or Bookmark via Slash Commands (/embed, /bookmark).
 */
export const InsertEmbedUrlDialog: React.FC<InsertEmbedPromptProps> = ({
  mode,
  onConfirm,
  onClose,
}) => {
  const [inputUrl, setInputUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setInputUrl('');
    setError('');
  }, [mode]);

  if (!mode) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const valid = extractStandaloneUrl(inputUrl);
    if (!valid) {
      setError('أدخل رابطاً صالحاً مثل: https://www.youtube.com/watch?v=...');
      return;
    }
    onConfirm(valid, mode);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 backdrop-enter"
      onClick={onClose}
    >
      <form
        dir="rtl"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white border border-stone-200 rounded-2xl shadow-2xl p-5 space-y-3.5 modal-enter"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-stone-900 font-bold text-sm font-sans">
            {mode === 'embed' ? (
              <PlaySquare size={17} className="text-rose-600" />
            ) : (
              <Bookmark size={17} className="text-emerald-600" />
            )}
            <span>
              {mode === 'embed' ? 'تضمين فيديو أو صفحة ويب (Embed)' : 'إدراج بطاقة مرجعية (Web Bookmark)'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <p className="text-xs text-stone-500 font-sans leading-relaxed">
          {mode === 'embed'
            ? 'الصق رابط YouTube أو Vimeo أو SoundCloud أو Archive.org أو Google Drive أو أي صفحة قابلة للتضمين.'
            : 'الصق أي رابط لتحويله إلى بطاقة مرجعية منسقة بالعنوان والوصف وصورة المعاينة.'}
        </p>

        <input
          type="text"
          dir="ltr"
          autoFocus
          value={inputUrl}
          onChange={(e) => {
            setInputUrl(e.target.value);
            setError('');
          }}
          placeholder="https://www.youtube.com/watch?v=..."
          aria-label="رابط التضمين"
          className="w-full px-3 py-2 rounded-xl border border-stone-300 focus:border-amber-500 focus:outline-none text-xs font-mono text-stone-800"
        />

        {error && <p className="text-xs text-rose-600 font-sans">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold cursor-pointer"
          >
            {mode === 'embed' ? 'تضمين الآن' : 'إدراج البطاقة'}
          </button>
        </div>
      </form>
    </div>
  );
};
