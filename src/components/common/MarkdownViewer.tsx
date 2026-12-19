import React, { useMemo } from 'react';
import { markdownToHtml } from '../../utils/markdownHelpers';

interface MarkdownViewerProps {
  content: string;
  dir?: 'rtl' | 'ltr' | 'auto';
  className?: string;
}

export const MarkdownViewer: React.FC<MarkdownViewerProps> = ({
  content,
  dir = 'auto',
  className = '',
}) => {
  const html = useMemo(() => markdownToHtml(content), [content]);

  return (
    <div
      dir={dir}
      className={`aljami-md-viewer text-[13px] leading-relaxed text-stone-800 space-y-2.5 select-text [&_h1]:text-lg [&_h1]:font-extrabold [&_h1]:text-stone-900 [&_h1]:border-b [&_h1]:border-stone-200 [&_h1]:pb-1.5 [&_h1]:mt-4 [&_h2]:text-base [&_h2]:font-extrabold [&_h2]:text-stone-900 [&_h2]:mt-4 [&_h2]:mb-1 [&_h3]:text-sm [&_h3]:font-bold [&_h3]:text-amber-900 [&_h3]:mt-3 [&_h4]:text-xs [&_h4]:font-bold [&_h4]:text-stone-700 [&_p]:my-1.5 [&_ul]:list-disc [&_ul]:ps-5 [&_ul]:space-y-1 [&_ol]:list-decimal [&_ol]:ps-5 [&_ol]:space-y-1 [&_strong]:font-bold [&_strong]:text-stone-950 [&_code]:font-mono [&_code]:text-[11.5px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-[#EFE9DC] [&_code]:text-stone-900 [&_pre]:bg-stone-900 [&_pre]:text-stone-100 [&_pre]:p-3 [&_pre]:rounded-xl [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent [&_pre_code]:text-stone-100 [&_pre_code]:p-0 [&_blockquote]:border-s-4 [&_blockquote]:border-amber-600/70 [&_blockquote]:bg-amber-50/70 [&_blockquote]:px-3 [&_blockquote]:py-1.5 [&_blockquote]:rounded-lg [&_hr]:border-stone-300 [&_hr]:my-3 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs [&_table]:my-2 [&_th]:border [&_th]:border-stone-300 [&_th]:bg-[#EFE9DC] [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:font-bold [&_th]:text-start [&_td]:border [&_td]:border-stone-300 [&_td]:px-2.5 [&_td]:py-1.5 [&_a]:text-amber-800 [&_a]:underline [&_a]:hover:text-amber-950 ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
