import { ChevronLeft, ChevronRight, Download, Heart, MessageCircle, Printer, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { absoluteApiUrl, setLike } from '../../lib/api';
import { displayFilename, prettyBytes } from '../../lib/filename';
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
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; mode: 'pending' | 'pan' | 'close' } | null>(null);
  const page = item.webPages[0] || item.thumbUrl;
  const heroUrl = page ? absoluteApiUrl(page) : null;
  const radius = `${sourceRadius}px`;
  const target = useMemo(() => ({
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight
  }), [item.id]);

  useEffect(() => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim || phase !== 'opening') return;
    document.body.classList.add('viewer-lock');
    stage.style.borderRadius = radius;
    stage.style.transform = `translate3d(${sourceRect.left}px, ${sourceRect.top}px, 0)`;
    stage.style.width = `${sourceRect.width}px`;
    stage.style.height = `${sourceRect.height}px`;
    scrim.style.opacity = '0';

    const stageAnimation = stage.animate([
      {
        transform: `translate3d(${sourceRect.left}px, ${sourceRect.top}px, 0)`,
        width: `${sourceRect.width}px`,
        height: `${sourceRect.height}px`,
        borderRadius: radius
      },
      {
        transform: `translate3d(${target.left}px, ${target.top}px, 0)`,
        width: `${target.width}px`,
        height: `${target.height}px`,
        borderRadius: '0px'
      }
    ], { duration: 350, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
    const scrimAnimation = scrim.animate([{ opacity: 0 }, { opacity: 0.96 }], { duration: 250, fill: 'forwards' });

    stageAnimation.onfinish = () => {
      stageAnimation.commitStyles();
      scrimAnimation.commitStyles();
      onOpened();
    };
    stageAnimation.oncancel = () => {
      document.body.classList.remove('viewer-lock');
      onClosed();
    };
  }, [item.id, onClosed, onOpened, phase, radius, sourceRect, target]);

  useEffect(() => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim || phase !== 'closing') return;
    const current = stage.getBoundingClientRect();
    document.body.classList.add('viewer-lock');
    const stageAnimation = stage.animate([
      {
        transform: `translate3d(${current.left}px, ${current.top}px, 0)`,
        width: `${current.width}px`,
        height: `${current.height}px`,
        borderRadius: getComputedStyle(stage).borderRadius
      },
      {
        transform: `translate3d(${sourceRect.left}px, ${sourceRect.top}px, 0)`,
        width: `${sourceRect.width}px`,
        height: `${sourceRect.height}px`,
        borderRadius: radius
      }
    ], { duration: 260, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
    const scrimAnimation = scrim.animate([{ opacity: Number(getComputedStyle(scrim).opacity) }, { opacity: 0 }], { duration: 190, fill: 'forwards' });

    stageAnimation.onfinish = () => {
      stageAnimation.commitStyles();
      scrimAnimation.commitStyles();
      scrim.style.opacity = '0';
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
    const scrim = scrimRef.current;
    if (!stage || !scrim) return;
    const easedDy = dy < 0 ? dy * 0.22 : dy * 0.74;
    const scale = Math.max(0.84, 1 - Math.abs(dy) / 980);
    stage.style.transform = `translate3d(${target.left}px, ${target.top + easedDy}px, 0) scale(${scale})`;
    scrim.style.opacity = String(Math.max(0.16, 0.96 - Math.abs(dy) / 340));
  };

  return (
    <div
      ref={overlayRef}
      id="lightbox"
      className="visible"
      onPointerDown={(event) => {
        if (!(event.target as Element).closest('[data-gesture-stage], .lightbox-control, .lightbox-comments')) return;
        if ((event.target as Element).closest('.lightbox-control, .lightbox-comments')) return;
        event.stopPropagation();
        setDrag({ id: event.pointerId, x: event.clientX, y: event.clientY, mode: 'pending' });
      }}
      onPointerMove={(event) => {
        if (!drag || event.pointerId !== drag.id || phase !== 'open' || commentsOpen) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (drag.mode === 'pending') {
          if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.35) setDrag({ ...drag, mode: 'pan' });
          else if (dy > 26 && Math.abs(dy) > Math.abs(dx) * 1.25) setDrag({ ...drag, mode: 'close' });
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
        if (mode === 'close' && dy > 180) onClose();
        if (mode === 'close' && dy <= 180 && stageRef.current && scrimRef.current) {
          const stage = stageRef.current;
          const scrim = scrimRef.current;
          stage.animate([
            { transform: stage.style.transform },
            { transform: `translate3d(${target.left}px, ${target.top}px, 0) scale(1)` }
          ], { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }).onfinish = () => {
            stage.style.transform = `translate3d(${target.left}px, ${target.top}px, 0)`;
          };
          scrim.animate([{ opacity: getComputedStyle(scrim).opacity }, { opacity: 0.96 }], { duration: 170, fill: 'forwards' });
        }
      }}
      onPointerCancel={() => setDrag(null)}
    >
      <div ref={scrimRef} className="lightbox-scrim" />

      <button className={`lightbox-like lightbox-control ${item.likedByMe ? 'liked' : ''}`} type="button" onClick={async () => onPatched({ ...item, ...(await setLike(item.id, !item.likedByMe)) })} aria-label="Like">
        <Heart size={21} fill="currentColor" strokeWidth={2} />
        <span>{item.likeCount}</span>
      </button>

      <button className="lightbox-comment lightbox-control" type="button" onClick={() => setCommentsOpen((open) => !open)} aria-label="Comments">
        <MessageCircle size={18} strokeWidth={2.1} />
      </button>

      <div className="lightbox-top-actions">
        <a className="icon-btn lightbox-control" href={absoluteApiUrl(item.downloadUrl)} download aria-label="Download">
          <Download size={18} strokeWidth={2} />
        </a>
        <button className="icon-btn lightbox-control" type="button" onClick={() => openPrintHandoff(item.id)} aria-label="Print">
          <Printer size={18} strokeWidth={2} />
        </button>
        <button className="icon-btn lightbox-control" type="button" onClick={onClose} aria-label="Close">
          <X size={20} strokeWidth={2.1} />
        </button>
      </div>

      {onSwitch && (
        <>
          <button className="icon-btn lightbox-nav lightbox-prev lightbox-control" type="button" onClick={() => onSwitch(-1)} aria-label="Previous">
            <ChevronLeft size={22} strokeWidth={1.9} />
          </button>
          <button className="icon-btn lightbox-nav lightbox-next lightbox-control" type="button" onClick={() => onSwitch(1)} aria-label="Next">
            <ChevronRight size={22} strokeWidth={1.9} />
          </button>
        </>
      )}

      <div
        ref={stageRef}
        data-gesture-stage
        className="lightbox-stage"
        style={{
          transform: `translate3d(${target.left}px, ${target.top}px, 0)`,
          width: target.width,
          height: target.height
        }}
      >
        {item.blurUpBase64 && <img className="lightbox-placeholder" src={item.blurUpBase64} alt="" draggable={false} />}
        <img className="lightbox-image" src={heroUrl} alt="" title="" draggable={false} />
      </div>

      <div className="lightbox-meta">
        <strong>{displayFilename(item.filename)}</strong>
        <span>{item.pageCount ? `${item.pageCount} 页` : '正在准备预览'} · {prettyBytes(item.sizeBytes)}</span>
      </div>

      <CommentsFrame documentId={item.id} visible={commentsOpen} />
    </div>
  );
}
