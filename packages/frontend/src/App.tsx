import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DocumentCard } from './features/library/DocumentCard';
import { Lightbox } from './features/lightbox/Lightbox';
import { useLightboxMachine } from './features/lightbox/useLightboxMachine';
import { openPrintHandoff } from './features/print/printHandoff';
import { SelectionBar } from './features/selection/SelectionBar';
import { UploadButton } from './features/upload/UploadButton';
import { absoluteApiUrl, clearDeleteToken, deleteDocument, getDeleteToken, listDocuments, requestDeleteToken, retryDocument } from './lib/api';
import type { DocumentItem } from './types/document';

const MASONRY_GAP = 3;
type SelectionEntry = 'toolbar' | 'checkbox' | null;

export function App() {
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [brandReady, setBrandReady] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectionEntry, setSelectionEntry] = useState<SelectionEntry>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePin, setDeletePin] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [columnCount, setColumnCount] = useState(() => getColumnCount());
  const [lightbox, dispatchLightbox] = useLightboxMachine();

  const cursorRef = useRef<number | null>(null);
  const loadingRef = useRef(false);
  const queryRef = useRef('');
  const selectAllSnapshotRef = useRef<Set<string> | null>(null);
  const selectedCount = selected.size;
  const selectedItems = useMemo(() => items.filter((item) => selected.has(item.id)), [items, selected]);
  const printCandidate = selectedItems.length === 1 && selectedItems[0].status === 'ready' ? selectedItems[0] : null;
  const activeIndex = useMemo(() => items.findIndex((item) => item.id === lightbox.item?.id), [items, lightbox.item?.id]);

  useEffect(() => {
    let cancelled = false;
    const ready = async () => {
      try {
        await document.fonts?.load('400 14px "Bungee"');
      } catch {
        // Font loading failure should not block the application shell forever.
      }
      if (!cancelled) setBrandReady(true);
    };
    void ready();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(queryInput.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    cursorRef.current = cursor;
  }, [cursor]);

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    const update = () => setColumnCount(getColumnCount());
    window.addEventListener('resize', update, { passive: true });
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    document.body.classList.toggle('select-mode', selectionMode);
    return () => document.body.classList.remove('select-mode');
  }, [selectionMode]);

  const loadPage = useCallback(async (reset = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const page = await listDocuments(reset ? null : cursorRef.current, queryRef.current);
      setItems((current) => reset ? page.items : mergeDocuments(current, page.items));
      cursorRef.current = page.nextCursor;
      setCursor(page.nextCursor);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    cursorRef.current = null;
    setCursor(null);
    void loadPage(true);
  }, [loadPage, query]);

  useEffect(() => {
    const onScroll = () => {
      if (loadingRef.current || cursorRef.current === null) return;
      if (window.innerHeight + window.scrollY > document.body.offsetHeight - 900) void loadPage(false);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [loadPage]);

  const columns = useMemo(() => layoutDocuments(items, columnCount), [items, columnCount]);

  const upsertItem = (patched: DocumentItem) => {
    setItems((current) => upsertDocument(current, patched));
    if (lightbox.item?.id === patched.id) dispatchLightbox({ type: 'SWITCH', item: patched });
  };

  const clearSelection = () => {
    setSelected(new Set());
    setSelectionMode(false);
    setSelectionEntry(null);
    selectAllSnapshotRef.current = null;
  };

  const toggleSelection = (id: string) => {
    const entry = selectionEntry ?? 'checkbox';
    if (!selectionMode) {
      setSelectionMode(true);
      setSelectionEntry('checkbox');
    }
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      selectAllSnapshotRef.current = null;
      if (next.size === 0 && entry === 'checkbox') {
        window.queueMicrotask(() => {
          setSelectionMode(false);
          setSelectionEntry(null);
        });
      }
      return next;
    });
  };

  const selectAll = () => {
    if (items.length === 0) return;
    setSelectionMode(true);
    setSelectionEntry((entry) => entry ?? 'toolbar');
    setSelected((current) => {
      const allSelected = current.size === items.length && items.every((item) => current.has(item.id));
      if (allSelected && selectAllSnapshotRef.current) {
        const restored = new Set(selectAllSnapshotRef.current);
        selectAllSnapshotRef.current = null;
        if (restored.size === 0 && selectionEntry === 'checkbox') {
          window.queueMicrotask(() => {
            setSelectionMode(false);
            setSelectionEntry(null);
          });
        }
        return restored;
      }
      selectAllSnapshotRef.current = new Set(current);
      return new Set(items.map((item) => item.id));
    });
  };

  const downloadSelected = () => {
    const docs = items.filter((item) => selected.has(item.id));
    docs.forEach((item, index) => {
      window.setTimeout(() => {
        const link = document.createElement('a');
        link.href = absoluteApiUrl(item.downloadUrl);
        link.download = item.filename;
        link.rel = 'noopener';
        document.body.append(link);
        link.click();
        link.remove();
      }, index * 120);
    });
  };

  const runDeleteSelected = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const results = await Promise.allSettled(ids.map((id) => deleteDocument(id)));
      const deleted = ids.filter((_, index) => results[index].status === 'fulfilled');
      const unauthorized = results.some((result) => result.status === 'rejected' && /unauthorized|delete_token_required/.test(String(result.reason)));
      const notConfigured = results.some((result) => result.status === 'rejected' && /delete_auth_not_configured/.test(String(result.reason)));
      if (notConfigured) throw new Error('delete_auth_not_configured');
      if (unauthorized) {
        clearDeleteToken();
        setDeleteDialogOpen(true);
        throw new Error('unauthorized');
      }
      if (deleted.length > 0) {
        setItems((current) => current.filter((item) => !deleted.includes(item.id)));
        setSelected((current) => {
          const next = new Set(current);
          for (const id of deleted) next.delete(id);
          return next;
        });
      }
      if (deleted.length === ids.length) {
        setDeleteDialogOpen(false);
        setDeletePin('');
        clearSelection();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'delete_failed';
      setDeleteError(deleteErrorText(message));
    } finally {
      setDeleting(false);
    }
  };

  const requestDelete = () => {
    if (selected.size === 0) return;
    if (getDeleteToken()) void runDeleteSelected();
    else {
      setDeleteError(null);
      setDeleteDialogOpen(true);
    }
  };

  const submitDeletePin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!deletePin.trim()) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await requestDeleteToken(deletePin.trim());
      await runDeleteSelected();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'delete_failed';
      setDeleteError(deleteErrorText(message));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <main id="app-shell">
      <header id="toolbar" aria-label="NormalDocs toolbar">
        <button className={`brand ${brandReady ? 'brand-ready' : ''}`} type="button" aria-label="NormalDocs">
          <span className="brand-normal">Normal</span><span className="brand-docs">Docs</span>
        </button>

        <form className="toolbar-search" role="search" onSubmit={(event) => event.preventDefault()}>
          <Search size={15} strokeWidth={1.9} aria-hidden="true" />
          <input
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            placeholder="Search documents"
            aria-label="Search documents"
          />
          {queryInput && (
            <button className="search-clear" type="button" onClick={() => setQueryInput('')} aria-label="Clear search">
              <X size={14} strokeWidth={2.3} />
            </button>
          )}
        </form>

        <div id="toolbar-actions">
          <button
            className={`icon-btn toolbar-select ${selectionMode ? 'is-active' : ''}`}
            type="button"
            onClick={() => {
              if (selectionMode) clearSelection();
              else {
                setSelectionMode(true);
                setSelectionEntry('toolbar');
              }
            }}
            title={selectionMode ? 'Exit selection' : 'Select images'}
            aria-label={selectionMode ? 'Exit selection' : 'Select images'}
          >
            <SlidersHorizontal size={18} strokeWidth={1.9} />
          </button>
          <UploadButton onUploaded={upsertItem} />
        </div>
      </header>

      <section id="gallery" aria-label="Document library">
        {items.length > 0 && (
          <div className="gallery-masonry" style={{ gap: MASONRY_GAP }}>
            {columns.map((column, index) => (
              <div className="gallery-column" key={`column-${index}`} style={{ gap: MASONRY_GAP }}>
                {column.map((item) => (
                  <DocumentCard
                    key={item.id}
                    item={item}
                    selected={selected.has(item.id)}
                    selectionMode={selectionMode}
                    onOpen={(document, source) => {
                      const sourceRect = source.getBoundingClientRect();
                      const radius = Number.parseFloat(getComputedStyle(source).borderRadius || '0');
                      dispatchLightbox({ type: 'OPEN', item: document, sourceRect, sourceRadius: radius });
                    }}
                    onToggleSelect={toggleSelection}
                    onRetry={(id) => retryDocument(id).then(() => loadPage(true))}
                    onPrint={(id) => void openPrintHandoff(id)}
                  />
                ))}
              </div>
            ))}
          </div>
        )}

        {items.length === 0 && !loading && (
          <div className="empty-state">
            <p>还没有文档</p>
            <span>上传 PDF、Word、PPT 或 Excel，daemon 上线后会自动生成预览。</span>
          </div>
        )}

        {loading && <div className="loading-state">Loading...</div>}
      </section>

      <SelectionBar
        visible={selectionMode || selectedCount > 0}
        count={selectedCount}
        total={items.length}
        onClear={clearSelection}
        onSelectAll={selectAll}
        onDownload={downloadSelected}
        onDelete={requestDelete}
        onPrint={() => {
          if (printCandidate) void openPrintHandoff(printCandidate.id);
        }}
        printVisible={Boolean(printCandidate)}
      />

      {deleteDialogOpen && (
        <DeletePinDialog
          pin={deletePin}
          error={deleteError}
          busy={deleting}
          selectedCount={selectedCount}
          onPinChange={setDeletePin}
          onCancel={() => {
            if (deleting) return;
            setDeleteDialogOpen(false);
            setDeleteError(null);
            setDeletePin('');
          }}
          onSubmit={submitDeletePin}
        />
      )}

      {lightbox.item && lightbox.sourceRect && lightbox.phase !== 'closed' && (
        <Lightbox
          item={lightbox.item}
          phase={lightbox.phase}
          sourceRect={lightbox.sourceRect}
          sourceRadius={lightbox.sourceRadius}
          onOpened={() => dispatchLightbox({ type: 'OPENED' })}
          onClose={() => dispatchLightbox({ type: 'CLOSE' })}
          onClosed={() => dispatchLightbox({ type: 'CLOSED' })}
          onPatched={upsertItem}
          onSwitch={(direction) => {
            const next = items[activeIndex + direction];
            if (next) dispatchLightbox({ type: 'SWITCH', item: next });
          }}
        />
      )}
    </main>
  );
}

function DeletePinDialog({
  pin,
  error,
  busy,
  selectedCount,
  onPinChange,
  onCancel,
  onSubmit
}: {
  pin: string;
  error: string | null;
  busy: boolean;
  selectedCount: number;
  onPinChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  return (
    <div className="pin-overlay" role="dialog" aria-modal="true" aria-label="Delete documents">
      <form className="pin-panel" onSubmit={onSubmit}>
        <h2>删除 {selectedCount} 份文档</h2>
        <input
          autoFocus
          type="password"
          value={pin}
          onChange={(event) => onPinChange(event.target.value)}
          placeholder="Delete key"
          disabled={busy}
        />
        {error && <span className="pin-error">{error}</span>}
        <div className="pin-actions">
          <button type="button" onClick={onCancel} disabled={busy}>取消</button>
          <button type="submit" disabled={busy || !pin.trim()}>{busy ? '删除中' : '确认'}</button>
        </div>
      </form>
    </div>
  );
}

function getColumnCount(): number {
  if (typeof window === 'undefined') return 4;
  if (window.innerWidth <= 600) return 2;
  if (window.innerWidth <= 920) return 3;
  return 4;
}

function layoutDocuments(items: DocumentItem[], columnCount: number): DocumentItem[][] {
  const columns = Array.from({ length: columnCount }, () => [] as DocumentItem[]);
  const heights = Array.from({ length: columnCount }, () => 0);
  for (const item of items) {
    const ratio = item.aspectRatio && item.aspectRatio > 0 ? item.aspectRatio : 210 / 297;
    let target = 0;
    for (let index = 1; index < heights.length; index += 1) {
      if (heights[index] < heights[target]) target = index;
    }
    columns[target].push(item);
    heights[target] += 1 / ratio;
  }
  return columns;
}

function mergeDocuments(current: DocumentItem[], incoming: DocumentItem[]): DocumentItem[] {
  const map = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return Array.from(map.values()).sort((a, b) => b.uploadedAt - a.uploadedAt || b.id.localeCompare(a.id));
}

function upsertDocument(current: DocumentItem[], incoming: DocumentItem): DocumentItem[] {
  const index = current.findIndex((item) => item.id === incoming.id);
  if (index === -1) return mergeDocuments([incoming, ...current], []);
  const next = current.slice();
  next[index] = { ...current[index], ...incoming };
  return next;
}

function deleteErrorText(message: string): string {
  if (message.includes('delete_auth_not_configured')) return '删除密钥尚未配置。';
  if (message.includes('unauthorized')) return '删除密钥不正确或已过期。';
  return '删除失败，请稍后重试。';
}
