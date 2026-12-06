import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  FolderSearch,
  Download,
  Check,
} from 'lucide-react';
import { vaultService } from '../../services/vaultService';

interface ImageLightboxProps {
  isOpen: boolean;
  imageUrl: string;
  onClose: () => void;
  altText?: string;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  isOpen,
  imageUrl,
  onClose,
  altText,
}) => {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  // Reset zoom & pan when image changes or opened
  useEffect(() => {
    if (isOpen) {
      setScale(1);
      setPosition({ x: 0, y: 0 });
      setStatusMessage(null);
    }
  }, [isOpen, imageUrl]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') onClose();
      if (e.key === '+' || e.key === '=') handleZoomIn();
      if (e.key === '-') handleZoomOut();
      if (e.key === '0') handleReset();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, scale]);

  const handleZoomIn = () => {
    setScale(prev => Math.min(prev + 0.25, 4));
  };

  const handleZoomOut = () => {
    setScale(prev => Math.max(prev - 0.25, 0.5));
  };

  const handleReset = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  // Mouse Wheel Zoom
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (e.deltaY < 0) {
      setScale(prev => Math.min(prev + 0.15, 4));
    } else {
      setScale(prev => Math.max(prev - 0.15, 0.5));
    }
  };

  // Panning handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale <= 1 && position.x === 0 && position.y === 0) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPosition({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Reveal in Windows File Explorer
  const handleRevealInExplorer = async () => {
    try {
      const filename = imageUrl.split('/').pop() || '';
      const fullPath = `%USERPROFILE%\\Desktop\\AlJami_Vault\\Attachments\\${filename}`;
      await navigator.clipboard.writeText(fullPath);
      setCopied(true);
      setStatusMessage(`تم نسخ مسار الصورة في AlJami_Vault: ${fullPath}`);
      setTimeout(() => {
        setCopied(false);
        setStatusMessage(null);
      }, 4000);

      await vaultService.openFolder('Attachments');
    } catch (err) {
      console.error(err);
    }
  };

  const handleDownload = () => {
    const filename = imageUrl.split('/').pop() || 'scholarly-attachment.png';
    const a = document.createElement('a');
    a.href = imageUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!isOpen) return null;

  return (
    <div
      id="image-lightbox-modal"
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col justify-between select-none animate-in fade-in duration-200"
      onClick={e => {
        if (e.target === containerRef.current) onClose();
      }}
    >
      {/* Top Bar: Controls & Close */}
      <div className="w-full flex items-center justify-between px-6 py-4 bg-gradient-to-b from-black/80 to-transparent z-10">
        <div className="flex items-center gap-3 text-white">
          <span className="text-sm font-semibold tracking-wide">
            {altText || 'معاينة الصورة التوثيقية'}
          </span>
          <span className="text-xs bg-white/20 px-2 py-0.5 rounded text-gray-200 font-mono">
            {Math.round(scale * 100)}%
          </span>
        </div>

        {/* Floating Action Controls */}
        <div className="flex items-center gap-2">
          {/* Zoom controls */}
          <div className="flex items-center bg-white/10 rounded-lg p-1 border border-white/10 backdrop-blur-xs">
            <button
              onClick={handleZoomIn}
              title="تكبير (+)"
              className="p-1.5 text-gray-200 hover:text-white hover:bg-white/20 rounded transition-colors"
            >
              <ZoomIn size={18} />
            </button>
            <button
              onClick={handleZoomOut}
              title="تصغير (-)"
              className="p-1.5 text-gray-200 hover:text-white hover:bg-white/20 rounded transition-colors"
            >
              <ZoomOut size={18} />
            </button>
            <button
              onClick={handleReset}
              title="الحجم الأصلي 1:1"
              className="p-1.5 text-gray-200 hover:text-white hover:bg-white/20 rounded transition-colors"
            >
              <RotateCcw size={18} />
            </button>
          </div>

          {/* Reveal in Explorer */}
          <button
            onClick={handleRevealInExplorer}
            title="إظهار في مستكشف الملفات (Desktop\AlJami_Vault\Attachments)"
            className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-600/80 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold backdrop-blur-xs transition-colors shadow-sm"
          >
            {copied ? <Check size={16} /> : <FolderSearch size={16} />}
            <span>إظهار في مجلد المرفقات (AlJami_Vault)</span>
          </button>

          {/* Download */}
          <button
            onClick={handleDownload}
            title="تحميل الصورة"
            className="p-2 text-gray-200 hover:text-white bg-white/10 hover:bg-white/20 rounded-lg transition-colors"
          >
            <Download size={18} />
          </button>

          {/* Close */}
          <button
            onClick={onClose}
            title="إغلاق (Esc)"
            className="p-2 text-gray-200 hover:text-white bg-rose-500/80 hover:bg-rose-600 rounded-lg transition-colors ml-2"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Center Image Canvas */}
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        className="flex-1 w-full h-full flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing relative"
      >
        <img
          src={imageUrl}
          alt={altText || 'صورة توثيقية'}
          draggable={false}
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
            transition: isDragging ? 'none' : 'transform 0.15s ease-out',
            maxHeight: '82vh',
            maxWidth: '90vw',
          }}
          className="object-contain rounded-lg shadow-2xl select-none"
        />
      </div>

      {/* Bottom Info Banner */}
      <div className="w-full text-center pb-4 text-xs text-gray-400 select-none pointer-events-none">
        {statusMessage ? (
          <span className="bg-amber-900/80 text-amber-200 px-4 py-1.5 rounded-full border border-amber-600">
            {statusMessage}
          </span>
        ) : (
          <span>عجلة الفأرة للتكبير والتصغير • اضغط واسحب للتحريك عند التكبير • Esc للإغلاق</span>
        )}
      </div>
    </div>
  );
};
