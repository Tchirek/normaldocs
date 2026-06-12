import { Search, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { listDocuments, retryDocument } from './lib/api';
import type { DocumentItem } from './types/document';
import { DocumentCard } from './features/library/DocumentCard';
import { Lightbox } from './features/lightbox/Lightbox';
import { useLightboxMachine } from './features/lightbox/useLightboxMachine';
import { SelectionBar } from './features/selection/SelectionBar';
import { UploadButton } from './features/upload/UploadButton';
import { openPrintHandoff } from './features/print/printHandoff';

export function App() {
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [lightbox, dispatchLightbox] = useLightboxMachine();

  const selectedCount = selected.size;
  const activeIndex = useMemo(() => items.findIndex((item) => item.id === lightbox.item?.id), [items, lightbox.item?.id]);

  const load = useCallback(async (reset = false) => {
    if (loading) return;
    setLoading(true);
    try {
      const page = await listDocuments(reset ? null : cursor, query);
      setItems((current) => reset ? page.items : mergeDocuments(current, page.items));
      setCursor(page.nextCursor);
    } finally {
      setLoading(false);
    }
  }, [cursor, loading, query]);

  useEffect(() => {
    void load(true);
  }, [query]);

  useEffect(() => {
    const onScroll = () => {
      if (loading || cursor === null) return;
      if (window.innerHeight + window.scrollY > document.body.offsetHeight - 800) void load(false);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [cursor, load, loading]);

  const patchItem = (patched: DocumentItem) => {
    setItems((current) => current.map((item) => item.id === patched.id ? patched : item));
    if (lightbox.item?.id === patched.id) dispatchLightbox({ type: 'SWITCH', item: patched });
  };

  return (
    <main className="min-h-dvh bg-[#f6f5ef] text-ink">
      <header className="sticky top-0 z-30 border-b border-black/5 bg-[#f6f5ef]/86 px-5 py-4 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4">
          <h1 className="font-brand text-3xl tracking-tight">
            <span>Normal</span><span className="text-docs">Docs</span>
          </h1>
          <div className="relative min-w-64 flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-stone-400" size={18} />
            <input
              className="h-11 w-full rounded-full border border-black/8 bg-white/80 pl-11 pr-4 text-sm outline-none transition focus:border-docs focus:ring-4 focus:ring-docs/10"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索文件名、摘要、标签"
            />
          </div>
          <button
            className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold shadow-card ring-1 ring-black/5 transition hover:-translate-y-0.5"
            onClick={() => setSelectionMode((value) => !value)}
          >
            <SlidersHorizontal size={18} />
            {selectionMode ? '退出选择' : '选择文档'}
          </button>
          <UploadButton onUploaded={(item) => setItems((current) => [item, ...current])} />
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-5 px-5 py-8">
        {items.map((item) => (
          <DocumentCard
            key={item.id}
            item={item}
            selected={selected.has(item.id)}
            selectionMode={selectionMode}
            onOpen={(document, source) => {
              const sourceRect = source.getBoundingClientRect();
              const radius = Number.parseFloat(getComputedStyle(source.closest('article') || source).borderRadius || '0');
              dispatchLightbox({ type: 'OPEN', item: document, sourceRect, sourceRadius: radius });
            }}
            onToggleSelect={(id) => {
              setSelectionMode(true);
              setSelected((current) => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              });
            }}
            onRetry={(id) => retryDocument(id).then(() => load(true))}
            onPrint={(id) => void openPrintHandoff(id)}
          />
        ))}
      </section>

      {items.length === 0 && !loading && (
        <div className="mx-auto max-w-xl px-6 py-24 text-center text-stone-500">
          <p className="text-lg font-semibold text-stone-700">还没有文档</p>
          <p className="mt-2 text-sm">上传一份 PDF、Word、PPT 或 Excel，daemon 上线后会自动生成预览。</p>
        </div>
      )}

      {loading && <div className="py-8 text-center text-sm text-stone-400">加载中...</div>}
      <SelectionBar count={selectedCount} total={items.length} onClear={() => { setSelected(new Set()); setSelectionMode(false); }} />

      {lightbox.item && lightbox.sourceRect && lightbox.phase !== 'closed' && (
        <Lightbox
          item={lightbox.item}
          phase={lightbox.phase}
          sourceRect={lightbox.sourceRect}
          sourceRadius={lightbox.sourceRadius}
          onOpened={() => dispatchLightbox({ type: 'OPENED' })}
          onClose={() => dispatchLightbox({ type: 'CLOSE' })}
          onClosed={() => dispatchLightbox({ type: 'CLOSED' })}
          onPatched={patchItem}
          onSwitch={(direction) => {
            const next = items[activeIndex + direction];
            if (next) dispatchLightbox({ type: 'SWITCH', item: next });
          }}
        />
      )}
    </main>
  );
}

function mergeDocuments(current: DocumentItem[], incoming: DocumentItem[]): DocumentItem[] {
  const map = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return Array.from(map.values()).sort((a, b) => b.uploadedAt - a.uploadedAt || b.id.localeCompare(a.id));
}
