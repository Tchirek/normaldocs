import { Download, Heart, MessageCircle, Printer, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { absoluteApiUrl, setLike } from '../../lib/api';
import { displayFilename } from '../../lib/filename';
import type { DocumentItem, LightboxPhase } from '../../types/document';
import { CommentsFrame } from '../comments/CommentsFrame';
import { openPrintHandoff } from '../print/printHandoff';

interface Props {
  item: DocumentItem;
  phase: LightboxPhase;
  sourceRect: DOMRect;
  sourceRadius: number;
  onOpened: () => void;
  onClose: () => void;
  onClosed: () => void;
  onSwitch?: (direction: 1 | -1) => void;
  onPatched: (item: DocumentItem) => void;
}

export function Lightbox({ item, phase, sourceRect, sourceRadius, onOpened, onClose, onClosed, onSwitch, onPatched }: Props) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; mode: 'pending' | 'pan' | 'close' } | null>(null);
  const page = item.webPages[0] || item.thumbUrl;
  const heroUrl = page ? absoluteApiUrl(page) : null;
  const radius = `${sourceRadius}px`;

  const target = useMemo(() => {
    const width = Math.min(window.innerWidth * 0.86, 1080);
    const height = Math.min(window.innerHeight * 0.84, 1280);
    return { left: (window.innerWidth - width) / 2, top: (window.innerHeight - height) / 2, width, height };
  }, [item.id]);

  useEffect(() => {
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!stage || !overlay || phase !== 'opening') return;
    document.body.classList.add('viewer-lock');
    stage.style.borderRadius = radius;
    stage.style.transform = `translate3d(${sourceRect.left}px, ${sourceRect.top}px, 0)`;
    stage.style.width = `${sourceRect.width}px`;
    stage.style.height = `${sourceRect.height}px`;
    overlay.style.opacity = '0';
    const stageAnimation = stage.animate([
      { transform: `translate3d(${sourceRect.left}px, ${sourceRect.top}px, 0)`, width: `${sourceRect.width}px`, height: `${sourceRect.height}px`, borderRadius: radius },
      { transform: `translate3d(${target.left}px, ${target.top}px, 0)`, width: `${target.width}px`, height: `${target.height}px`, borderRadius: '0px' }
    ], { duration: 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
    const overlayAnimation = overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, fill: 'forwards' });
    stageAnimation.onfinish = () => {
      stageAnimation.commitStyles();
      overlayAnimation.commitStyles();
      onOpened();
    };
  }, [item.id, onOpened, phase, radius, sourceRect, target]);

  useEffect(() => {
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!stage || !overlay || phase !== 'closing') return;
    const current = stage.getBoundingClientRect();
    document.body.classList.add('viewer-lock');
    const stageAnimation = stage.animate([
      { transform: `translate3d(${current.left}px, ${current.top}px, 0)`, width: `${current.width}px`, height: `${current.height}px`, borderRadius: getComputedStyle(stage).borderRadius },
      { transform: `translate3d(${sourceRect.left}px, ${sourceRect.top}px, 0)`, width: `${sourceRect.width}px`, height: `${sourceRect.height}px`, borderRadius: radius }
    ], { duration: 280, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
    const overlayAnimation = overlay.animate([{ opacity: Number(getComputedStyle(overlay).opacity) }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
    stageAnimation.onfinish = () => {
      stageAnimation.commitStyles();
      overlayAnimation.commitStyles();
      overlay.style.opacity = '0';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.body.classList.remove('viewer-lock');
        onClosed();
      }));
    };
    stageAnimation.oncancel = () => {
      document.body.classList.remove('viewer-lock');
      onClosed();
    };
  }, [onClosed, phase, radius, sourceRect]);

  if (!heroUrl) return null;

  const closeByGesture = (dy: number) => {
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!stage || !overlay) return;
    const scale = Math.max(0.82, 1 - Math.abs(dy) / 900);
    stage.style.transform = `translate3d(${target.left}px, ${target.top + dy * 0.72}px, 0) scale(${scale})`;
    overlay.style.opacity = String(Math.max(0, 1 - Math.abs(dy) / 360));
  };

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[9999] overflow-hidden bg-black text-white"
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget && !(event.target as Element).closest('[data-gesture-stage]')) return;
        setDrag({ id: event.pointerId, x: event.clientX, y: event.clientY, mode: 'pending' });
      }}
      onPointerMove={(event) => {
        if (!drag || event.pointerId !== drag.id || phase !== 'open') return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (drag.mode === 'pending') {
          if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.3) setDrag({ ...drag, mode: 'pan' });
          if (dy > 18 && Math.abs(dy) > Math.abs(dx) * 1.2) setDrag({ ...drag, mode: 'close' });
          return;
        }
        if (drag.mode === 'close') closeByGesture(dy);
      }}
      onPointerUp={(event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        const mode = drag.mode;
        setDrag(null);
        if (mode === 'pan' && Math.abs(dx) > 80) onSwitch?.(dx < 0 ? 1 : -1);
        if (mode === 'close' && dy > 170) onClose();
        if (mode === 'close' && dy <= 170 && stageRef.current && overlayRef.current) {
          stageRef.current.animate([
            { transform: stageRef.current.style.transform },
            { transform: `translate3d(${target.left}px, ${target.top}px, 0) scale(1)` }
          ], { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }).onfinish = () => {
            if (stageRef.current) stageRef.current.style.transform = `translate3d(${target.left}px, ${target.top}px, 0)`;
          };
          overlayRef.current.animate([{ opacity: getComputedStyle(overlayRef.current).opacity }, { opacity: 1 }], { duration: 180, fill: 'forwards' });
        }
      }}
    >
      <div className="absolute left-5 top-5 z-40 max-w-[70vw]">
        <h2 className="truncate text-lg font-semibold">{displayFilename(item.filename)}</h2>
        <p className="text-sm text-white/60">{item.pageCount ? `${item.pageCount} 页` : '正在准备预览'}</p>
      </div>
      <div className="absolute right-5 top-5 z-40 flex gap-2">
        <button className="viewer-button" onClick={() => setCommentsOpen((open) => !open)} aria-label="评论"><MessageCircle size={19} /></button>
        <button className="viewer-button" onClick={async () => onPatched({ ...item, ...(await setLike(item.id, !item.likedByMe)) })} aria-label="喜欢">
          <Heart size={19} fill={item.likedByMe ? '#ef4444' : 'none'} />
        </button>
        <a className="viewer-button" href={absoluteApiUrl(item.downloadUrl)} download aria-label="下载"><Download size={19} /></a>
        <button className="viewer-button" onClick={() => openPrintHandoff(item.id)} aria-label="打印"><Printer size={19} /></button>
        <button className="viewer-button" onClick={onClose} aria-label="关闭"><X size={20} /></button>
      </div>
      <div
        ref={stageRef}
        data-gesture-stage
        className="absolute overflow-hidden bg-neutral-950 will-change-transform"
        style={{
          transform: `translate3d(${target.left}px, ${target.top}px, 0)`,
          width: target.width,
          height: target.height
        }}
      >
        {item.blurUpBase64 && <img className="absolute inset-0 h-full w-full scale-110 object-contain blur-2xl" src={item.blurUpBase64} alt="" draggable={false} />}
        <img className="relative z-10 h-full w-full object-contain select-none" src={heroUrl} alt="" draggable={false} />
      </div>
      <CommentsFrame documentId={item.id} visible={commentsOpen} />
    </div>
  );
}
