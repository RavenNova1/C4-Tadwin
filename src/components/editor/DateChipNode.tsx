import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Extension, InputRule, Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import {
  DateCalendarMode,
  DateChipAttributes,
  DateDisplayFormat,
  DateNumeralStyle,
  formatDateChipLabel,
  formatOppositeCalendarTooltip,
  getTodayIsoDate,
  normalizeIsoDate,
} from '../../utils/dateChipHelpers';
import { SALLALLAHU_INPUT_REGEX, SALLALLAHU_SYMBOL } from '../../utils/sallallahuRule';
import { useEditorWorkspace } from './EditorWorkspaceContext';

const DateChipView: React.FC<any> = ({ node, selected, getPos, editor }) => {
  const workspace = useEditorWorkspace();
  const chipRef = useRef<HTMLSpanElement>(null);
  const [tooltipRect, setTooltipRect] = useState<DOMRect | null>(null);

  const isoDate = normalizeIsoDate(node.attrs?.isoDate || getTodayIsoDate());
  const calendarMode: DateCalendarMode =
    node.attrs?.calendarMode === 'gregorian' || node.attrs?.calendarMode === 'dual'
      ? node.attrs.calendarMode
      : 'hijri';
  const format: DateDisplayFormat =
    node.attrs?.format === 'numeric' ||
    node.attrs?.format === 'weekday' ||
    node.attrs?.format === 'compact_dual'
      ? node.attrs.format
      : 'full';
  const numeralStyle: DateNumeralStyle =
    node.attrs?.numeralStyle === 'western' ? 'western' : 'arabic-indic';

  const label =
    typeof node.attrs?.label === 'string' && node.attrs.label.trim()
      ? node.attrs.label
      : formatDateChipLabel(isoDate, calendarMode, format, numeralStyle);

  const opposite = formatOppositeCalendarTooltip(isoDate, calendarMode, numeralStyle);

  const handleMouseEnter = () => {
    if (chipRef.current) {
      setTooltipRect(chipRef.current.getBoundingClientRect());
    }
  };

  const handleMouseLeave = () => {
    setTooltipRect(null);
  };

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor?.isEditable) return;
    const pos = typeof getPos === 'function' ? getPos() : -1;
    if (pos < 0 || !chipRef.current || !workspace.onEditDateChip) return;
    setTooltipRect(null);
    const attrs: DateChipAttributes = {
      isoDate,
      calendarMode,
      format,
      numeralStyle,
      label,
    };
    workspace.onEditDateChip(attrs, pos, chipRef.current.getBoundingClientRect());
  };

  return (
    <NodeViewWrapper as="span" className="inline align-baseline">
      <span
        ref={chipRef}
        data-date-chip="true"
        data-iso-date={isoDate}
        contentEditable={false}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        className={`inline-flex items-center gap-1 px-2 py-0.5 mx-0.5 rounded-md border text-[0.86em] font-semibold leading-snug align-baseline select-none transition-colors ${
          editor?.isEditable ? 'cursor-pointer' : 'cursor-default'
        } ${
          selected
            ? 'bg-teal-100 border-teal-500 text-teal-950 ring-2 ring-teal-300/60'
            : 'bg-teal-50/85 border-teal-200/90 text-teal-800 hover:bg-teal-100/90 hover:border-teal-300'
        }`}
      >
        <span aria-hidden="true" className="text-[0.9em]">
          📅
        </span>
        <span>{label}</span>
      </span>

      {tooltipRect && typeof document !== 'undefined' &&
        createPortal(
          <div
            dir="rtl"
            style={{
              top: `${Math.max(10, tooltipRect.top - 64)}px`,
              left: `${Math.min(
                Math.max(12, tooltipRect.left + tooltipRect.width / 2 - 120),
                window.innerWidth - 252
              )}px`,
            }}
            className="fixed z-[98] w-[240px] pointer-events-none rounded-xl bg-stone-900 text-stone-100 px-3 py-2 shadow-xl border border-stone-700/80 text-right font-sans"
          >
            <div className="text-[10px] font-semibold text-teal-300">{opposite.title}</div>
            <div className="text-[12px] font-bold text-white mt-0.5">{opposite.value}</div>
            {editor?.isEditable && (
              <div className="text-[9.5px] text-stone-400 mt-1">انقر لتغيير التاريخ أو الصيغة</div>
            )}
          </div>,
          document.body
        )}
    </NodeViewWrapper>
  );
};

export const DateChip = Node.create({
  name: 'dateChip',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      isoDate: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-iso-date') || '',
        renderHTML: (attrs) => ({ 'data-iso-date': attrs.isoDate || '' }),
      },
      calendarMode: {
        default: 'hijri',
        parseHTML: (el) => el.getAttribute('data-calendar-mode') || 'hijri',
        renderHTML: (attrs) => ({ 'data-calendar-mode': attrs.calendarMode || 'hijri' }),
      },
      format: {
        default: 'full',
        parseHTML: (el) => el.getAttribute('data-format') || 'full',
        renderHTML: (attrs) => ({ 'data-format': attrs.format || 'full' }),
      },
      numeralStyle: {
        default: 'arabic-indic',
        parseHTML: (el) => el.getAttribute('data-numeral-style') || 'arabic-indic',
        renderHTML: (attrs) => ({ 'data-numeral-style': attrs.numeralStyle || 'arabic-indic' }),
      },
      label: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-label') || el.textContent?.replace(/^📅\s*/, '').trim() || '',
        renderHTML: (attrs) => ({ 'data-label': attrs.label || '' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-date-chip="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const label = HTMLAttributes['data-label'] || HTMLAttributes['data-iso-date'] || '';
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-date-chip': 'true' }),
      `📅 ${label}`,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DateChipView);
  },
});

/**
 * TipTap input rule extension: typing `;s` at line start or immediately after whitespace
 * automatically expands to `ﷺ` without altering any surrounding whitespace or other typing.
 */
export const SallallahuAutoExpand = Extension.create({
  name: 'sallallahuAutoExpand',

  addInputRules() {
    return [
      new InputRule({
        find: SALLALLAHU_INPUT_REGEX,
        handler: ({ state, range, match }) => {
          const token = match[1]; // ';s'
          if (!token) return;
          const tokenStart = range.to - token.length;
          if (tokenStart < range.from) return;
          state.tr.insertText(SALLALLAHU_SYMBOL, tokenStart, range.to);
        },
      }),
    ];
  },
});
