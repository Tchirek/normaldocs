import { ChevronLeft, ChevronRight, Download, Edit3, Heart, MessageCircle, Printer, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  absoluteApiUrl,
  createEditorSession,
  exportEditorSession,
  getEditorHealth,
  printEditorSession,
  setLike
} from '../../lib/api';
import { displayFilename, prettyBytes } from '../../lib/filename';
import type { DocumentItem, LightboxPhase } from '../../types/document';
import { CommentsFrame } from '../comments/CommentsFrame';
import { openPrintHandoff } from '../print/printHandoff';
import { DocumentPreview } from './DocumentPreview';

declare global {
  interface Window {
    DocsAPI?: {
      DocEditor: new (id: string, config: Record<string, unknown>) => { destroyEditor?: () => void };
    };
  }
}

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
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorHealthy, setEditorHealthy] = useState(false);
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
    let disposed = false;
    getEditorHealth()
      .then((health) => {
        if (!disposed) setEditorHealthy(Boolean(health.ok));
      })
      .catch(() => {
        if (!disposed) setEditorHealthy(false);
      });
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim || phase !== 'opening') return;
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
      onOpened();
    };
    stageAnimation.oncancel = () => {
      document.body.classList.remove('viewer-lock');
      onClosed();
    };
  }, [onClosed, onOpened, phase, sourceRadius, sourceTransform]);

  useEffect(() => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    if (!stage || !scrim || phase !== 'closing') return;
    document.body.classList.add('viewer-lock');
    const fromTransform = stage.style.transform || 'translate3d(0, 0, 0) scale(1, 1)';
    const stageAnimation = stage.animate([
      { transform: fromTransform, borderRadius: getComputedStyle(stage).borderRadius },
      { transform: sourceTransform, borderRadius: `${sourceRadius}px` }
    ], { duration: 240, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
    const scrimAnimation = scrim.animate([{ opacity: Number(getComputedStyle(scrim).opacity) }, { opacity: 0 }], { duration: 175, fill: 'forwards' });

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
  }, [onClosed, phase, sourceRadius, sourceTransform]);

  const editable = /\.(docx|xlsx|pptx)$/i.test(item.filename);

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

  const printDocument = async () => {
    try {
      await openPrintHandoff(item.id);
    } catch (error) {
      onNotice?.(printErrorText(error));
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
        if (targetElement.closest('.lightbox-control, .lightbox-comments, .editor-panel')) return;
        if (!targetElement.closest('[data-gesture-stage]')) return;
        setDrag({ id: event.pointerId, x: event.clientX, y: event.clientY, mode: 'pending' });
      }}
      onPointerMove={(event) => {
        if (!drag || event.pointerId !== drag.id || phase !== 'open' || commentsOpen || editorOpen) return;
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

      <button className={`lightbox-like lightbox-control ${item.likedByMe ? 'liked' : ''}`} type="button" onClick={async () => onPatched({ ...item, ...(await setLike(item.id, !item.likedByMe)) })} aria-label="Like">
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
        <button className="icon-btn lightbox-control" type="button" onClick={() => void printDocument()} aria-label="Print">
          <Printer size={18} strokeWidth={2} />
        </button>
        {editable && editorHealthy && (
          <button className="icon-btn lightbox-control" type="button" onClick={() => setEditorOpen(true)} aria-label="Edit online">
            <Edit3 size={17} strokeWidth={2} />
          </button>
        )}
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

      <CommentsFrame documentId={item.id} visible={commentsOpen} />
      {editorOpen && <EditorPanel item={item} onClose={() => setEditorOpen(false)} onNotice={onNotice} />}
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
  if (message.includes('document_not_ready')) return '文档预览还没准备好，稍后再试。';
  if (message.includes('print_session_failed')) return '609 打印会话创建失败。';
  if (message.includes('print_upload_failed')) return '发送到 609 的文件上传失败。';
  if (message.includes('print_notify_failed')) return '609 打印通知失败。';
  return '发送到 609 失败，请稍后重试。';
}

function EditorPanel({ item, onClose, onNotice }: { item: DocumentItem; onClose: () => void; onNotice?: (message: string) => void }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [session, setSession] = useState<{ sessionId: string; token: string; onlyOfficeOrigin: string; config: Record<string, unknown> } | null>(null);
  const [message, setMessage] = useState('正在创建在线编辑会话...');

  useEffect(() => {
    let disposed = false;
    let editor: { destroyEditor?: () => void } | null = null;
    createEditorSession(item.id).then(async (created) => {
      if (disposed) return;
      setSession(created);
      setMessage('');
      await loadOnlyOfficeApi(created.onlyOfficeOrigin);
      if (disposed || !hostRef.current) return;
      const docsApi = window.DocsAPI;
      if (!docsApi) throw new Error('onlyoffice_api_missing');
      editor = new docsApi.DocEditor('onlyoffice-editor-host', created.config);
    }).catch((error) => {
      if (!disposed) setMessage(error instanceof Error ? error.message : 'onlyoffice_session_failed');
    });
    return () => {
      disposed = true;
      editor?.destroyEditor?.();
    };
  }, [item.id]);

  const exportFile = async (format: 'pdf' | 'original') => {
    if (!session) return;
    setMessage(format === 'pdf' ? '正在导出 PDF...' : '正在准备下载...');
    try {
      const result = await exportEditorSession(session.sessionId, session.token, format);
      const link = document.createElement('a');
      link.href = absoluteApiUrl(result.downloadUrl);
      link.download = result.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'export_failed');
    }
  };

  const printEdited = async () => {
    if (!session) return;
    setMessage('正在导出 PDF 并发送到 609...');
    try {
      const handoff = await printEditorSession(session.sessionId, session.token);
      const url = new URL(handoff.printOrigin);
      url.searchParams.set('handoff', handoff.handoffToken);
      url.searchParams.set('mode', handoff.defaultMode);
      window.location.href = url.toString();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'print_failed');
      onNotice?.(printErrorText(error));
    }
  };

  return (
    <aside className="editor-panel">
      <div className="editor-toolbar">
        <strong>在线编辑</strong>
        <span>{message}</span>
        <button type="button" onClick={() => void exportFile('original')} disabled={!session}>下载</button>
        <button type="button" onClick={() => void exportFile('pdf')} disabled={!session}>导出 PDF</button>
        <button type="button" onClick={() => void printEdited()} disabled={!session}>传 609</button>
        <button className="icon-btn editor-close" type="button" onClick={onClose} aria-label="Close editor"><X size={18} strokeWidth={2} /></button>
      </div>
      <div id="onlyoffice-editor-host" ref={hostRef} className="editor-host" />
    </aside>
  );
}

function loadOnlyOfficeApi(origin: string): Promise<void> {
  const src = `${origin.replace(/\/$/, '')}/web-apps/apps/api/documents/api.js`;
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
  if (existing) {
    return existing.dataset.loaded === 'true'
      ? Promise.resolve()
      : new Promise((resolve, reject) => {
          existing.addEventListener('load', () => resolve(), { once: true });
          existing.addEventListener('error', () => reject(new Error('onlyoffice_api_load_failed')), { once: true });
        });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    script.onerror = () => reject(new Error('onlyoffice_api_load_failed'));
    document.head.appendChild(script);
  });
}
