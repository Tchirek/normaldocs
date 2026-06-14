import { ChevronLeft, ChevronRight, Download, Heart, LoaderCircle, MessageCircle, Printer, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { absoluteApiUrl, setLike } from '../../lib/api';
import { displayFilename, prettyBytes } from '../../lib/filename';
import type { DocumentItem, LightboxPhase } from '../../types/document';
import { CommentsFrame } from '../comments/CommentsFrame';
import { openPrintHandoff } from '../print/printHandoff';
import { DocumentPreview } from './DocumentPreview';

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
  onNotice?: (message: string) => void;
}

type DragMode = 'pending' | 'switch' | 'close';

export function Lightbox({
  item,
  phase,
  sourceRect,
  sourceRadius,
  onOpened,
  onClose,
  onClosed,
  onSwitch,
  onPatched,
  onNotice
}: Props) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const readerRef = useRef<HTMLDivElement | null>(null);
  const openAnimationStartedRef = useRef(false);
  const closeAnimationStartedRef = useRef(false);
  const callbacksRef = useRef({ onOpened, onClosed });
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [likePending, setLikePending] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; mode: DragMode } | null>(null);
  const target = useMemo(() => ({
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight
  }), [item.id]);
  const sourceTransform = useMemo(() => {
    const sx = sourceRect.width / Math.max(1, target.width);
    const sy = sourceRect.height / Math.max(1, target.height);
    return `translate3d(${sourceRect.left}px, ${sourceRect.top}px, 0) scale(${sx}, ${sy})`;
  }, [sourceRect, target.height, target.width]);

  useEffect(() => {
    callbacksRef.current = { onOpened, onClosed };
  }, [onClosed, onOpened]);

  useEffect(() => {
    setLikePending(false);
    setPrinting(false);
  }, [item.id]);

  useEffect(() => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim || phase !== 'opening') return;
    if (openAnimationStartedRef.current) return;
    openAnimationStartedRef.current = true;
    closeAnimationStartedRef.current = false;
    document.body.classList.add('viewer-lock');
    stage.style.transformOrigin = 'top left';
    stage.style.borderRadius = `${sourceRadius}px`;
    stage.style.transform = sourceTransform;
    scrim.style.opacity = '0';

    const stageAnimation = stage.animate([
      { transform: sourceTransform, borderRadius: `${sourceRadius}px` },
      { transform: 'translate3d(0, 0, 0) scale(1, 1)', borderRadius: '0px' }
    ], { duration: 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
    const scrimAnimation = scrim.animate([{ opacity: 0 }, { opacity: 0.96 }], { duration: 240, fill: 'forwards' });

    stageAnimation.onfinish = () => {
      stageAnimation.commitStyles();
      scrimAnimation.commitStyles();
      stage.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
      stage.style.borderRadius = '0px';
      callbacksRef.current.onOpened();
    };
    stageAnimation.oncancel = () => {
      document.body.classList.remove('viewer-lock');
      callbacksRef.current.onClosed();
    };
  }, [phase, sourceRadius, sourceTransform]);

  useEffect(() => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim || phase !== 'closing') return;
    if (closeAnimationStartedRef.current) return;
    closeAnimationStartedRef.current = true;
    document.body.classList.add('viewer-lock');
    const fromTransform = stage.style.transform || 'translate3d(0, 0, 0) scale(1, 1)';
    const stageAnimation = stage.animate([
      { transform: fromTransform, opacity: 1 },
      { transform: fromTransform, opacity: 0 }
    ], { duration: 150, easing: 'ease-out', fill: 'forwards' });
    const scrimAnimation = scrim.animate([{ opacity: Number(getComputedStyle(scrim).opacity) }, { opacity: 0 }], { duration: 175, fill: 'forwards' });

    stageAnimation.onfinish = () => {
      stageAnimation.commitStyles();
      scrimAnimation.commitStyles();
      scrim.style.opacity = '0';
      stage.style.opacity = '0';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.body.classList.remove('viewer-lock');
        callbacksRef.current.onClosed();
      }));
    };
    stageAnimation.oncancel = () => {
      document.body.classList.remove('viewer-lock');
      callbacksRef.current.onClosed();
    };
  }, [phase]);

  const closeByGesture = (dy: number) => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim) return;
    const easedDy = dy * 0.68;
    const scale = Math.max(0.88, 1 - Math.abs(dy) / 1200);
    stage.style.transform = `translate3d(0, ${easedDy}px, 0) scale(${scale})`;
    scrim.style.opacity = String(Math.max(0.18, 0.96 - Math.abs(dy) / 380));
  };

  const restoreGesture = () => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim) return;
    const stageAnimation = stage.animate([
      { transform: stage.style.transform },
      { transform: 'translate3d(0, 0, 0) scale(1)' }
    ], { duration: 210, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
    const scrimAnimation = scrim.animate([{ opacity: getComputedStyle(scrim).opacity }, { opacity: 0.96 }], { duration: 160, fill: 'forwards' });
    stageAnimation.onfinish = () => {
      stageAnimation.commitStyles();
      scrimAnimation.commitStyles();
      stage.style.transform = 'translate3d(0, 0, 0) scale(1)';
    };
  };

  const canBeginCloseGesture = () => (readerRef.current?.scrollTop || 0) <= 1;

  const toggleLike = async () => {
    if (likePending) return;
    const previous = { likedByMe: item.likedByMe, likeCount: item.likeCount };
    const nextLiked = !item.likedByMe;
    const optimisticCount = Math.max(0, item.likeCount + (nextLiked ? 1 : -1));
    setLikePending(true);
    onPatched({ ...item, likedByMe: nextLiked, likeCount: optimisticCount });
    try {
      const result = await setLike(item.id, nextLiked);
      onPatched({ ...item, likedByMe: result.likedByMe, likeCount: result.likeCount });
    } catch {
      onPatched({ ...item, ...previous });
      onNotice?.('喜欢状态更新失败，请稍后再试。');
    } finally {
      setLikePending(false);
    }
  };

  const printDocument = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      await openPrintHandoff(item.id);
    } catch (error) {
      onNotice?.(printErrorText(error));
      setPrinting(false);
    }
  };

  return (
    <div
      ref={overlayRef}
      id="lightbox"
      className={`visible ${drag ? `gesture-${drag.mode}` : ''}`}
      onPointerDown={(event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const targetElement = event.target as Element;
        if (targetElement.closest('.lightbox-control, .lightbox-comments')) return;
        if (!targetElement.closest('[data-gesture-stage]')) return;
        setDrag({ id: event.pointerId, x: event.clientX, y: event.clientY, mode: 'pending' });
      }}
      onPointerMove={(event) => {
        if (!drag || event.pointerId !== drag.id || phase !== 'open' || commentsOpen) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (drag.mode === 'pending') {
          if (Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.35) {
            setDrag({ ...drag, mode: 'switch' });
          } else if (dy > 34 && Math.abs(dy) > Math.abs(dx) * 1.35 && canBeginCloseGesture()) {
            event.preventDefault();
            try {
              (event.currentTarget as Element).setPointerCapture(event.pointerId);
            } catch {
              // Some mobile browsers decline capture once native scrolling has begun.
            }
            setDrag({ ...drag, mode: 'close' });
            closeByGesture(dy);
          }
          return;
        }
        if (drag.mode === 'close') {
          event.preventDefault();
          closeByGesture(Math.max(0, dy));
        }
      }}
      onPointerUp={(event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        const mode = drag.mode;
        setDrag(null);
        if (mode === 'switch' && Math.abs(dx) > 90) {
          onSwitch?.(dx < 0 ? 1 : -1);
          return;
        }
        if (mode === 'close' && dy > 210) {
          onClose();
          return;
        }
        if (mode === 'close') restoreGesture();
      }}
      onPointerCancel={() => {
        if (drag?.mode === 'close') restoreGesture();
        setDrag(null);
      }}
    >
      <div ref={scrimRef} className="lightbox-scrim" />

      <button
        className={`lightbox-like lightbox-control ${item.likedByMe ? 'liked' : ''} ${likePending ? 'is-pending' : ''}`}
        type="button"
        onClick={() => void toggleLike()}
        aria-label="Like"
        aria-pressed={item.likedByMe}
      >
        <Heart size={21} fill="currentColor" strokeWidth={2} />
        <span>{item.likeCount}</span>
      </button>

      <button className="lightbox-comment lightbox-control" type="button" onClick={() => setCommentsOpen((open) => !open)} aria-label="Comments" aria-pressed={commentsOpen}>
        <MessageCircle size={18} strokeWidth={2.1} />
      </button>

      <div className="lightbox-top-actions">
        <a className="icon-btn lightbox-control" href={absoluteApiUrl(item.downloadUrl)} download aria-label="Download">
          <Download size={18} strokeWidth={2} />
        </a>
        <button className={`icon-btn lightbox-control ${printing ? 'is-loading' : ''}`} type="button" onClick={() => void printDocument()} disabled={printing} aria-label="Print">
          {printing ? <LoaderCircle className="spin-icon" size={18} strokeWidth={2} /> : <Printer size={18} strokeWidth={2} />}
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

      <div ref={stageRef} data-gesture-stage className="lightbox-stage">
        <DocumentPreview item={item} readerRef={readerRef} />
      </div>

      <div className="lightbox-meta">
        <strong>{displayFilename(item.filename)}</strong>
        <span>{previewCountLabel(item)} / {prettyBytes(item.sizeBytes)}</span>
      </div>

      <CommentsFrame documentId={item.id} visible={commentsOpen} onClose={() => setCommentsOpen(false)} />
    </div>
  );
}

function previewCountLabel(item: DocumentItem): string {
  const count = item.previewCount ?? item.pageCount;
  if (!count) return 'Preparing preview';
  if (item.previewKind === 'xlsx-table') return `${count} sheets`;
  if (item.previewKind === 'docx-html') return 'HTML preview';
  if (item.previewKind === 'pptx-pdf') return `${count} slides`;
  return `${count} pages`;
}

function printErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('print_handoff_not_configured')) return '打印服务还没有配置 609 handoff secret。';
  if (message.includes('document_not_ready')) return '文档预览还没有准备好，稍后再试。';
  if (message.includes('print_session_failed')) return '609 打印会话创建失败。';
  if (message.includes('print_upload_failed')) return '发送到 609 的文件上传失败。';
  if (message.includes('print_notify_failed')) return '609 打印通知失败。';
  return '发送到 609 失败，请稍后重试。';
}
