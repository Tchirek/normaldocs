import { useEffect, useRef } from 'react';
import { getViewerId } from '../../lib/viewer';

const COMMENTS_ORIGIN = import.meta.env.VITE_NORMALDOCS_COMMENTS_ORIGIN || 'https://comments.sicnu.pics.tchirek.top';

export function CommentsFrame({ documentId, visible }: { documentId: string; visible: boolean }) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!visible || !frameRef.current?.contentWindow) return;
    frameRef.current.contentWindow.postMessage({ type: 'normalpics:context', imageId: documentId, documentId, viewerId: getViewerId() }, COMMENTS_ORIGIN);
  }, [documentId, visible]);

  if (!visible) return null;
  const url = new URL('/embed', COMMENTS_ORIGIN);
  url.searchParams.set('preset', 'normaldocs');
  url.searchParams.set('documentId', documentId);
  return (
    <aside className="lightbox-comments is-open">
      <iframe
        ref={frameRef}
        title="NormalDocs comments"
        className="comments-frame"
        src={url.toString()}
        allow="clipboard-write"
        loading="eager"
      />
    </aside>
  );
}
