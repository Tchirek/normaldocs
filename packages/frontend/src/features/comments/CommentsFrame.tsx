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
    <aside className="absolute bottom-0 right-0 top-0 z-30 w-full max-w-md border-l border-white/10 bg-[#111]/95 shadow-2xl backdrop-blur-xl max-md:top-auto max-md:h-[68dvh] max-md:max-w-none max-md:rounded-t-[1.7rem]">
      <iframe
        ref={frameRef}
        title="NormalDocs comments"
        className="h-full w-full"
        src={url.toString()}
        allow="clipboard-write"
        loading="eager"
      />
    </aside>
  );
}
