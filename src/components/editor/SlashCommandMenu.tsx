import React, { useState, useEffect, useRef } from 'react';
import { Editor } from '@tiptap/react';
import {
  Heading1,
  Heading2,
  Heading3,
  Quote,
  AlertCircle,
  Lightbulb,
  BookOpen,
  ChevronDownSquare,
  Minus,
  List,
  ListOrdered,
  Image as ImageIcon,
  Compass,
  Bookmark,
  AlignCenter,
  Link2,
  Headphones,
  Film,
  PlaySquare,
  Globe,
  Timer,
  Calendar,
  Layers,
  Paperclip,
} from 'lucide-react';
import { clampFloatingPosition, filterSlashCommands } from '../../utils/editorHelpers';
import { createDefaultSubPaperItems } from '../../utils/subPaperDeckHelpers';

interface SlashCommandMenuProps {
  editor: Editor | null;
  isOpen: boolean;
  filterQuery: string;
  triggerLength: number;
  triggerChar?: '/' | '\\';
  onClose: () => void;
  position: { top: number; left: number };
  onTriggerImageUpload: () => void;
  onTriggerAudioUpload?: () => void;
  onTriggerVideoUpload?: () => void;
  onTriggerExternalFileInsert?: () => void;
  onTriggerLinkInsert?: () => void;
  onTriggerEmbedInsert?: () => void;
  onTriggerBookmarkInsert?: () => void;
  onTriggerTimestampInsert?: () => void;
  onTriggerDateInsert?: () => void;
  onTriggerQuranVerseInsert?: () => void;
  keyHandlerRef: React.MutableRefObject<((key: string) => boolean) | null>;
  paneId?: string;
}

export const SlashCommandMenu: React.FC<SlashCommandMenuProps> = ({
  editor,
  isOpen,
  filterQuery,
  triggerLength,
  triggerChar = '/',
  onClose,
  position,
  onTriggerImageUpload,
  onTriggerAudioUpload,
  onTriggerVideoUpload,
  onTriggerExternalFileInsert,
  onTriggerLinkInsert,
  onTriggerEmbedInsert,
  onTriggerBookmarkInsert,
  onTriggerTimestampInsert,
  onTriggerDateInsert,
  onTriggerQuranVerseInsert,
  keyHandlerRef,
  paneId = 'primary',
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  const commands = [
    {
      id: 'verse',
      aliases: ['verse', 'ayah', 'quran', 'آية', 'اية', 'قرآن', 'قران'],
      keywords: 'آية اية قرآن سورة مصحف verse ayah quran',
      title: 'إدراج آية قرآنية (/verse · \\آية)',
      description: 'بحث فوري في المصحف الشريف كاملاً بدون اتصال (مثال: البقرة 255 أو البقرة 1-5)',
      icon: BookOpen,
      action: () => {
        if (onTriggerQuranVerseInsert) {
          onTriggerQuranVerseInsert();
        }
      },
    },
    {
      id: 'chapter',
      aliases: ['chapter', 'فصل'],
      keywords: 'فصل باب رئيسي chapter h1',
      title: 'فصل رئيسي جديد (/chapter · \\فصل)',
      description: 'إدراج فصل يظهر تلقائياً في خريطة الفصول والمباحث',
      icon: Compass,
      action: () =>
        editor
          ?.chain()
          .focus()
          .insertContent([
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'فصل: ' }] },
          ])
          .run(),
    },
    {
      id: 'subchapter',
      aliases: ['subchapter', 'مبحث'],
      keywords: 'مبحث فرعي subchapter h2',
      title: 'مبحث فرعي (/subchapter · \\مبحث)',
      description: 'إدراج مبحث فرعي يتفرع ضمن خريطة الفصول',
      icon: Compass,
      action: () =>
        editor
          ?.chain()
          .focus()
          .insertContent([
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'المبحث: ' }] },
          ])
          .run(),
    },
    {
      id: 'h1',
      aliases: ['h1', 'heading1'],
      keywords: 'عنوان كبير رئيسي h1 heading1',
      title: 'عنوان رئيسي (H1)',
      description: 'فصل أو مبحث كبير في المسألة',
      icon: Heading1,
      action: () => editor?.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: 'h2',
      aliases: ['h2', 'heading2'],
      keywords: 'عنوان فرعي h2 heading2',
      title: 'عنوان فرعي (H2)',
      description: 'مسألة فرعية أو تحرير موضع النزاع',
      icon: Heading2,
      action: () => editor?.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      id: 'h3',
      aliases: ['h3', 'heading3'],
      keywords: 'عنوان جزئي مطلب h3 heading3',
      title: 'عنوان جزئي (H3)',
      description: 'فرع دقيق أو دليل أو وجه استدلال',
      icon: Heading3,
      action: () => editor?.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      id: 'footnote',
      aliases: ['footnote', 'fn', 'حاشية', 'هامش'],
      keywords: 'حاشية هامش مرجع footnote fn',
      title: 'حاشية علمية (/footnote · \\حاشية)',
      description: 'إدراج إحالة هامشية [1] مرتبطة بلوحة الحواشي الجانبية',
      icon: Bookmark,
      action: () => {
        const id = `fn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: 'footnote',
            attrs: { id, note: '' },
          })
          .run();
        window.dispatchEvent(
          new CustomEvent('jami-open-footnotes', { detail: { focusId: id, paneId } })
        );
      },
    },
    {
      id: 'timestamp',
      aliases: ['timestamp', 'time', 'زمن', 'طابع', 'وقت'],
      keywords: 'طابع زمني زمن وقت صوت فيديو يوتيوب timestamp time media',
      title: 'طابع زمني (/timestamp · \\زمن)',
      description: 'إدراج [04:15] قابل للنقر للانتقال الفوري في مشغل الصوت أو الفيديو أو يوتيوب',
      icon: Timer,
      action: () => {
        if (onTriggerTimestampInsert) {
          onTriggerTimestampInsert();
        }
      },
    },
    {
      id: 'date',
      aliases: ['date', 'تاريخ', 'هجري', 'ميلادي'],
      keywords: 'تاريخ هجري ميلادي اليوم أم القرى محول date hijri gregorian today calendar',
      title: 'إدراج تاريخ هجري/ميلادي (/date · \\تاريخ)',
      description: 'إدراج بطاقة تاريخ هجري أو ميلادي أو مزدوج مع محوّل فوري',
      icon: Calendar,
      action: () => {
        if (onTriggerDateInsert) {
          onTriggerDateInsert();
        }
      },
    },
    {
      id: 'toggle',
      aliases: ['toggle', 'قائمة', 'مطوية', 'طي'],
      keywords: 'قائمة مطوية طي اسناد toggle details',
      title: 'قائمة مطوية (/toggle · \\قائمة)',
      description: 'قائمة طي مطابقة لـ Notion — تفتح وتُغلق بسلاسة ويمكن تداخلها',
      icon: ChevronDownSquare,
      action: () => {
        editor?.chain().focus().insertToggleBlock({ title: '', open: true }).run();
      },
    },
    {
      id: 'sub-paper-deck',
      aliases: ['deck', 'buttons', 'subpaper', 'صفحات', 'بطاقات', 'أزرار', 'ازرار'],
      keywords: 'صفحات فرعية بطاقات أزرار ازرار نافذة deck buttons subpaper tabs',
      title: 'بطاقات صفحات فرعية (/deck · \\صفحات)',
      description: 'صف أزرار مرقمة أو مسماة يفتح كل زر منها صفحة كتابة غنية مستقلة',
      icon: Layers,
      action: () => {
        editor
          ?.chain()
          .focus()
          .insertContent([
            {
              type: 'subPaperDeck',
              attrs: {
                title: '',
                items: createDefaultSubPaperItems(4),
              },
            },
            { type: 'paragraph' },
          ])
          .run();
      },
    },
    {
      id: 'quote',
      aliases: ['quote', 'نقل', 'اقتباس'],
      keywords: 'نقل موثق اقتباس نص مقتبس مصدر كتاب quote',
      title: 'نقل موثق (/quote · \\نقل)',
      description: 'نقل كلام إمام أو كتاب مع حقل المصدر المحقق',
      icon: Quote,
      action: () => {
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: 'scholarlyQuote',
            attrs: { source: '' },
            content: [{ type: 'paragraph' }],
          })
          .run();
      },
    },
    {
      id: 'benefit',
      aliases: ['benefit', 'فائدة'],
      keywords: 'فائدة نفيسة callout benefit',
      title: 'فائدة نفيسة (/benefit · \\فائدة)',
      description: 'صندوق زمردي للفوائد العلمية المحررة',
      icon: Lightbulb,
      action: () => {
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: 'callout',
            attrs: { type: 'benefit' },
            content: [{ type: 'paragraph' }],
          })
          .run();
      },
    },
    {
      id: 'alert',
      aliases: ['alert', 'warning', 'تنبيه', 'تحذير'],
      keywords: 'تنبيه تحذير محقق alert warning',
      title: 'تنبيه محقق (/alert · \\تنبيه)',
      description: 'صندوق أحمر قاني للأوهام والاعتراضات والتحذيرات',
      icon: AlertCircle,
      action: () => {
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: 'callout',
            attrs: { type: 'alert' },
            content: [{ type: 'paragraph' }],
          })
          .run();
      },
    },
    {
      id: 'narration',
      aliases: ['narration', 'تحقيق'],
      keywords: 'تحقيق اقوال أئمة narration callout',
      title: 'صندوق تحقيق (/narration · \\تحقيق)',
      description: 'صندوق كحلي لنقولات الأئمة والتحقيقات الدقيقة',
      icon: BookOpen,
      action: () => {
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: 'callout',
            attrs: { type: 'quote' },
            content: [{ type: 'paragraph' }],
          })
          .run();
      },
    },
    {
      id: 'divider',
      aliases: ['divider', 'hr', 'فاصل'],
      keywords: 'فاصل خط مباحث divider hr',
      title: 'فاصل مباحث (/divider · \\فاصل)',
      description: 'خط فاصل أنيق بين أطراف المسألة أو المذاهب',
      icon: Minus,
      action: () => {
        editor?.chain().focus().insertContent([{ type: 'divider' }, { type: 'paragraph' }]).run();
      },
    },
    {
      id: 'bullet-list',
      aliases: ['bullet', 'ul', 'نقاط'],
      keywords: 'قائمة نقطية نقاط تعداد bullet ul',
      title: 'قائمة نقطية',
      description: 'تعداد أدلة أو أقوال مرتبة',
      icon: List,
      action: () => editor?.chain().focus().toggleBulletList().run(),
    },
    {
      id: 'ordered-list',
      aliases: ['ordered', 'ol', 'ارقام'],
      keywords: 'قائمة رقمية مرقمة ارقام ordered ol',
      title: 'قائمة رقمية',
      description: 'ترتيب متسلسل للوجوه والاعتراضات',
      icon: ListOrdered,
      action: () => editor?.chain().focus().toggleOrderedList().run(),
    },
    {
      id: 'center',
      aliases: ['center', 'توسيط'],
      keywords: 'توسيط محاذاة وسط center align',
      title: 'توسيط الفقرة (/center)',
      description: 'توسيط السطر الحالي (مناسب للعناوين)',
      icon: AlignCenter,
      action: () => editor?.chain().focus().setTextAlign('center').run(),
    },
    {
      id: 'link',
      keywords: 'رابط تشعبي موقع مصدر link url',
      title: 'إدراج رابط (/link)',
      description: 'إضافة رابط لمصدر علمي أو موقع موثوق',
      icon: Link2,
      action: () => {
        if (onTriggerLinkInsert) onTriggerLinkInsert();
      },
    },
    {
      id: 'image',
      keywords: 'صورة مخطوطة مرفق image photo',
      title: 'إدراج صورة أو مخطوطة (/image)',
      description: 'رفع أو لصق صورة من الحاسوب أو الحافظة',
      icon: ImageIcon,
      action: () => onTriggerImageUpload(),
    },
    {
      id: 'audio',
      keywords: 'صوت تسجيل درس محاضرة mp3 audio voice',
      title: 'إدراج ملف صوتي (/mp3)',
      description: 'تحميل وتشغيل تسجيل صوتي (MP3, WAV, M4A) محلياً',
      icon: Headphones,
      action: () => {
        if (onTriggerAudioUpload) onTriggerAudioUpload();
      },
    },
    {
      id: 'video',
      keywords: 'فيديو مقطع مرئي شرح mp4 video clip',
      title: 'إدراج فيديو (/mp4)',
      description: 'عرض وتشغيل فيديو محلي (MP4, WebM) داخل المسألة',
      icon: Film,
      action: () => {
        if (onTriggerVideoUpload) onTriggerVideoUpload();
      },
    },
    {
      id: 'embed',
      keywords: 'تضمين يوتيوب فيديو ويب embed youtube vimeo soundcloud iframe',
      title: 'تضمين فيديو أو صفحة ويب (/embed)',
      description: 'تضمين مباشر لمقطع YouTube أو SoundCloud أو Archive أو صفحة ويب',
      icon: PlaySquare,
      action: () => {
        if (onTriggerEmbedInsert) onTriggerEmbedInsert();
      },
    },
    {
      id: 'bookmark',
      keywords: 'بطاقة مرجعية موقع رابط ويب bookmark web card',
      title: 'بطاقة مرجعية لرابط (/bookmark)',
      description: 'عرض أي رابط على شكل بطاقة معاينة غنية بالعنوان والصورة (مثل Notion)',
      icon: Globe,
      action: () => {
        if (onTriggerBookmarkInsert) onTriggerBookmarkInsert();
      },
    },
    {
      id: 'file',
      aliases: ['file', 'pdf', 'attach', 'ملف', 'كتاب', 'مستند'],
      keywords: 'ملف كتاب مستند pdf docx epub ربط ملف خارجي file attach',
      title: 'ربط ملف أو كتاب PDF (/file · \\ملف)',
      description: 'إنشاء زر أنيق يفتح الملف أو كتاب PDF مباشرة من مساره دون أخذ نسخة',
      icon: Paperclip,
      action: () => {
        if (onTriggerExternalFileInsert) onTriggerExternalFileInsert();
      },
    },
    {
      id: 'transclude',
      aliases: ['transclude', 'تضمين', 'اقتطاف'],
      keywords: 'تضمين قسم مسألة حي transclude embed section',
      title: 'تضمين قسم حي من مسألة (![[)',
      description: 'دمج مبحث أو قائمة مطوية من مسألة أخرى مع مزامنة حية',
      icon: Layers,
      action: () => {
        editor?.chain().focus().insertContent('![[').run();
      },
    },
  ];

  const filteredCommands = filterSlashCommands(commands, filterQuery);

  useEffect(() => {
    setSelectedIndex(0);
  }, [filterQuery, isOpen]);

  useEffect(() => {
    const activeBtn = itemRefs.current[selectedIndex];
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const executeCommand = (cmd: (typeof commands)[0]) => {
    if (!editor) return;
    // Delete the exact `/query` trigger slice at the current caret
    const { selection } = editor.state;
    const caret = selection.from;
    const len = Math.max(1, triggerLength);
    const deleteFrom = Math.max(selection.$from.start(), caret - len);

    if (deleteFrom < caret) {
      editor.chain().focus().deleteRange({ from: deleteFrom, to: caret }).run();
    }

    cmd.action();
    onClose();
  };

  // Expose synchronous keyboard handler to TipTap WordLikeKeymap extension
  useEffect(() => {
    if (!isOpen || filteredCommands.length === 0) {
      keyHandlerRef.current = null;
      return;
    }

    keyHandlerRef.current = (key: string) => {
      if (key === 'ArrowDown') {
        setSelectedIndex((prev) => (prev + 1) % filteredCommands.length);
        return true;
      }
      if (key === 'ArrowUp') {
        setSelectedIndex((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length);
        return true;
      }
      if (key === 'Enter') {
        const chosen = filteredCommands[selectedIndex] || filteredCommands[0];
        if (chosen) {
          executeCommand(chosen);
          return true;
        }
        return false;
      }
      if (key === 'Escape') {
        onClose();
        return true;
      }
      return false;
    };

    return () => {
      keyHandlerRef.current = null;
    };
  });

  // Close on click outside
  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [isOpen, onClose]);

  if (!isOpen || filteredCommands.length === 0) return null;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const safePos = clampFloatingPosition(
    position,
    { width: 256, height: 260 },
    { width: viewportW, height: viewportH, padding: 12 }
  );

  return (
    <div
      ref={menuRef}
      id="slash-command-palette"
      style={{ top: `${safePos.top}px`, left: `${safePos.left}px` }}
      className="fixed z-50 w-64 bg-[#FFFEFC]/95 backdrop-blur-md rounded-xl shadow-[0_10px_28px_rgba(28,25,23,0.11)] border border-stone-200/80 overflow-hidden text-right font-sans text-xs modal-enter"
      role="listbox"
      aria-label="قائمة الأوامر السريعة"
    >
      {filterQuery && (
        <div className="px-2.5 py-1 border-b border-stone-100/90 text-[10.5px] font-medium text-stone-400">
          تصفية: {triggerChar}{filterQuery}
        </div>
      )}

      <div className="max-h-60 overflow-y-auto p-1 space-y-0.5 custom-scrollbar">
        {filteredCommands.map((cmd, idx) => {
          const Icon = cmd.icon;
          const isSelected = idx === selectedIndex;
          const match = cmd.title.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
          const cleanTitle = match ? match[1] : cmd.title;

          return (
            <button
              key={cmd.id}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              role="option"
              aria-selected={isSelected}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => executeCommand(cmd)}
              onMouseEnter={() => setSelectedIndex(idx)}
              title={cmd.description}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-right transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-stone-100/95 text-stone-950'
                  : 'text-stone-700 hover:bg-stone-100/60'
              }`}
            >
              <Icon
                size={14}
                className={`shrink-0 transition-colors ${
                  isSelected ? 'text-amber-700' : 'text-stone-400'
                }`}
              />
              <span className="text-[12.5px] font-medium leading-tight truncate flex-1">
                {cleanTitle}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
