import { ChevronLeft, ChevronRight, Download, Edit3, Heart, MessageCircle, Printer, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { absoluteApiUrl, createEditorSession, exportEditorSession, printEditorSession, setLike } from '../../lib/api';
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
}

export function Lightbox({ item, phase, sourceRect, sourceRadius, onOpened, onClose, onClosed, onSwitch, onPatched }: Props) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; mode: 'pending' | 'pan' | 'close' } | null>(null);
  const heroUrl = item.thumbUrl ? absoluteApiUrl(item.thumbUrl) : null;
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
  const editable = /\.(docx|xlsx|pptx)$/i.test(item.filename);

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
        {editable && (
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
        {phase === 'open' ? (
          <DocumentPreview item={item} />
        ) : (
          <>
            {item.blurUpBase64 && <img className="lightbox-placeholder" src={item.blurUpBase64} alt="" draggable={false} />}
            <img className="lightbox-image" src={heroUrl} alt="" title="" draggable={false} />
          </>
        )}
      </div>

      <div className="lightbox-meta">
        <strong>{displayFilename(item.filename)}</strong>
        <span>{previewCountLabel(item)} · {prettyBytes(item.sizeBytes)}</span>
      </div>

      <CommentsFrame documentId={item.id} visible={commentsOpen} />
      {editorOpen && <EditorPanel item={item} onClose={() => setEditorOpen(false)} />}
    </div>
  );
}

function previewCountLabel(item: DocumentItem): string {
  const count = item.previewCount ?? item.pageCount;
  if (!count) return '正在准备预览';
  if (item.previewKind === 'xlsx-table') return `${count} 个工作表`;
  if (item.previewKind === 'docx-html') return 'HTML 预览';
  if (item.previewKind === 'pptx-pdf') return `${count} 张幻灯片`;
  return `${count} 个预览页`;
}

function EditorPanel({ item, onClose }: { item: DocumentItem; onClose: () => void }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [session, setSession] = useState<{ sessionId: string; token: string; onlyOfficeOrigin: string; config: Record<string, unknown> } | null>(null);
  const [message, setMessage] = useState('正在创建 OnlyOffice 会话...');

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
