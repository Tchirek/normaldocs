import { useEffect, useMemo, useRef } from 'react';
import { getViewerId } from '../../lib/viewer';

const COMMENTS_ORIGIN = import.meta.env.VITE_NORMALDOCS_COMMENTS_ORIGIN || 'https://comments.sicnu.pics.tchirek.top';

export function CommentsFrame({ documentId, visible, onClose }: { documentId: string; visible: boolean; onClose: () => void }) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const url = useMemo(() => {
    const next = new URL('/embed', COMMENTS_ORIGIN);
    next.searchParams.set('preset', 'normaldocs');
    next.searchParams.set('documentId', documentId);
    return next.toString();
  }, [documentId]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== COMMENTS_ORIGIN) return;
      if (!event.data || typeof event.data !== 'object') return;
      if ((event.data as { type?: unknown }).type === 'comment-ui:close') onClose();
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onClose]);

  useEffect(() => {
    if (!visible || !frameRef.current?.contentWindow) return;
    frameRef.current.contentWindow.postMessage({ type: 'normalpics:context', imageId: documentId, documentId, viewerId: getViewerId() }, COMMENTS_ORIGIN);
  }, [documentId, visible]);

  if (!visible) return null;
  return (
    <aside className="lightbox-comments is-open">
      <iframe
        ref={frameRef}
        title="NormalDocs comments"
        className="comments-frame"
        src={url}
        allow="clipboard-write"
        loading="eager"
      />
    </aside>
  );
}
