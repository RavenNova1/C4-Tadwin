import React, { useState } from 'react';
import { Award, GitBranch } from 'lucide-react';
import { SahabahTreeStudio } from './SahabahTreeStudio';

type SahabahModuleMode = 'memorizer' | 'family-trees';

export const SahabahWorkspace: React.FC = () => {
  const [mode, setMode] = useState<SahabahModuleMode>('memorizer');

  const handleTabKeyDown = (e: React.KeyboardEvent, target: SahabahModuleMode) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setMode(target);
    }
  };

  return (
    <div dir="rtl" className="w-full h-full flex flex-col overflow-hidden bg-[#efe7d8]">
      {/* Compact Isolated Mode Switcher Bar */}
      <div className="shrink-0 px-4 py-1.5 bg-[#123832] border-b border-[#b4892f]/40 flex items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="أوضاع حافظ الصحابة"
          className="flex items-center gap-1.5 overflow-x-auto"
        >
          <button
            type="button"
            id="sahabah-mode-main-tab"
            role="tab"
            aria-selected={mode === 'memorizer'}
            onClick={() => setMode('memorizer')}
            onKeyDown={(e) => handleTabKeyDown(e, 'family-trees')}
            className={`relative px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
              mode === 'memorizer'
                ? 'bg-[#1e4c44] text-[#fbf8f0] border-b-[3px] border-[#e2c98c]'
                : 'text-[#d9cba8] hover:text-[#fbf8f0] hover:bg-[#1e4c44]/60'
            }`}
          >
            <Award className="w-3.5 h-3.5 text-[#e2c98c]" />
            الحافظ الرئيسي (الصحابة والتابعون)
          </button>

          <button
            type="button"
            id="sahabah-mode-trees-tab"
            role="tab"
            aria-selected={mode === 'family-trees'}
            onClick={() => setMode('family-trees')}
            onKeyDown={(e) => handleTabKeyDown(e, 'memorizer')}
            className={`relative px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
              mode === 'family-trees'
                ? 'bg-[#1e4c44] text-[#fbf8f0] border-b-[3px] border-[#e2c98c]'
                : 'text-[#d9cba8] hover:text-[#fbf8f0] hover:bg-[#1e4c44]/60'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5 text-[#e2c98c]" />
            شجرات الأنساب والاختبارات (وضع مستقل)
          </button>
        </div>

        <span className="hidden sm:inline text-[11px] text-[#e2c98c]/85">
          {mode === 'family-trees'
            ? 'وضع مستقل تماماً لبناء شجرات العائلات والاختبار فيها دون التأثير على الحافظ الرئيسي'
            : 'الحافظ الأصلي لمجموعات الصحابة والتابعين'}
        </span>
      </div>

      {/* Mode Panels (Keep iframe preserved with CSS hidden so main memorizer state never resets) */}
      <div className="flex-1 min-h-0 relative grid">
        <div
          role="tabpanel"
          aria-labelledby="sahabah-mode-main-tab"
          hidden={mode !== 'memorizer'}
          className="col-start-1 row-start-1 w-full h-full overflow-hidden bg-[#121212]"
        >
          <iframe
            src="/sahabah/index.html"
            className="w-full h-full border-0"
            title="حافظ الصحابة والتابعين"
          />
        </div>

        {mode === 'family-trees' && (
          <div
            role="tabpanel"
            aria-labelledby="sahabah-mode-trees-tab"
            className="col-start-1 row-start-1 w-full h-full overflow-hidden flex"
          >
            <SahabahTreeStudio />
          </div>
        )}
      </div>
    </div>
  );
};
