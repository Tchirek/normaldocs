import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { absoluteApiUrl } from '../../lib/api';
import type { DocumentItem, PaperInfo, PreviewManifest, PreviewManifestPage } from '../../types/document';

interface PdfDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<{
    getViewport(options: { scale: number }): { width: number; height: number };
    render(options: Record<string, unknown>): { promise: Promise<void> };
    cleanup?: () => void;
  }>;
  destroy?: () => Promise<void>;
}

interface SheetData {
  name: string;
  rows: string[][];
  truncated?: boolean;
}

const A4_PAPER: PaperInfo = { widthMm: 210, heightMm: 297, orientation: 'portrait' };

export function DocumentPreview({ item, readerRef }: { item: DocumentItem; readerRef?: RefObject<HTMLDivElement | null> }) {
  const [manifest, setManifest] = useState<PreviewManifest | null>(null);

  useEffect(() => {
    let disposed = false;
    setManifest(null);
    if (!item.previewManifestUrl) return;
    fetch(absoluteApiUrl(item.previewManifestUrl), { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(`manifest_${response.status}`)))
      .then((next) => {
        if (!disposed) setManifest(normalizeManifest(next));
      })
      .catch(() => {
        if (!disposed) setManifest(null);
      });
    return () => {
      disposed = true;
    };
  }, [item.previewManifestUrl]);

  return (
    <div ref={readerRef} className="document-reader" data-preview-kind={item.previewKind || 'pending'}>
      <ReaderHeader item={item} />
      <div className="document-reader-content">
        {renderPreview(item, manifest)}
      </div>
    </div>
  );
}

function renderPreview(item: DocumentItem, manifest: PreviewManifest | null) {
  if (item.previewKind === 'docx-html' && item.previewHtmlUrl) {
    return <DocHtmlPreview url={absoluteApiUrl(item.previewHtmlUrl)} paper={manifest?.paper || A4_PAPER} />;
  }
  if (item.previewKind === 'xlsx-table') {
    return <SheetPreview item={item} manifest={manifest} />;
  }
  if ((item.previewKind === 'pdf' || item.previewKind === 'pptx-pdf' || item.previewKind === 'office-pdf') && item.previewPdfUrl) {
    return <PdfPreview url={absoluteApiUrl(item.previewPdfUrl)} pages={manifest?.pages || []} paper={manifest?.paper || A4_PAPER} />;
  }
  return <ReaderSkeleton paper={manifest?.paper || A4_PAPER} label="Preview is being prepared" />;
}

function ReaderHeader({ item }: { item: DocumentItem }) {
  return (
    <div className="document-reader-header" aria-hidden="true">
      <span>{kindLabel(item)}</span>
      <span>{item.previewCount ? `${item.previewCount} previews` : 'preparing'}</span>
    </div>
  );
}

function kindLabel(item: DocumentItem): string {
  if (item.previewKind === 'xlsx-table') return 'Workbook';
  if (item.previewKind === 'docx-html') return 'Document';
  if (item.previewKind === 'pptx-pdf') return 'Slides';
  if (item.previewKind === 'office-pdf') return 'Office PDF';
  if (item.previewKind === 'pdf') return 'PDF';
  return 'Preview';
}

function DocHtmlPreview({ url, paper }: { url: string; paper: PaperInfo }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    setHtml(null);
    setError(null);
    fetch(url, { cache: 'no-store' })
      .then((response) => response.ok ? response.text() : Promise.reject(new Error(`doc_html_${response.status}`)))
      .then((text) => {
        if (!disposed) setHtml(extractBodyHtml(text));
      })
      .catch((reason) => {
        if (!disposed) setError(reason instanceof Error ? reason.message : 'doc_html_failed');
      });
    return () => {
      disposed = true;
    };
  }, [url]);

  if (error) return <ReaderSkeleton paper={paper} label={`Preview failed: ${error}`} />;
  if (html === null) return <ReaderSkeleton paper={paper} label="Loading document preview" />;

  return (
    <article className="paper-page docx-paper preview-reveal" style={paperStyle(paper)}>
      <div className="docx-paper-body" dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  );
}

function PdfPreview({ url, pages, paper }: { url: string; pages: PreviewManifestPage[]; paper: PaperInfo }) {
  const [pageCount, setPageCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const pdfRef = useRef<PdfDocument | null>(null);

  useEffect(() => {
    let disposed = false;
    setError(null);
    setPageCount(0);
    loadPdfjs()
      .then((pdfjs) => pdfjs.getDocument({ url }).promise)
      .then((pdf) => {
        if (disposed) return;
        pdfRef.current = pdf;
        setPageCount(pdf.numPages);
      })
      .catch((reason) => {
        if (!disposed) setError(reason instanceof Error ? reason.message : 'pdf_load_failed');
      });
    return () => {
      disposed = true;
      void pdfRef.current?.destroy?.();
      pdfRef.current = null;
    };
  }, [url]);

  if (error) return <ReaderSkeleton paper={paper} label={`PDF preview failed: ${error}`} />;
  if (!pageCount) return <ReaderSkeleton paper={paper} label="Loading PDF pages" />;

  return (
    <div className="preview-reveal">
      {Array.from({ length: pageCount }, (_, index) => {
        const page = pages.find((entry) => entry.index === index + 1);
        return <PdfPage key={index + 1} pdfRef={pdfRef} pageNumber={index + 1} pageInfo={page} paper={paper} />;
      })}
    </div>
  );
}

function PdfPage({
  pdfRef,
  pageNumber,
  pageInfo,
  paper
}: {
  pdfRef: RefObject<PdfDocument | null>;
  pageNumber: number;
  pageInfo?: PreviewManifestPage;
  paper: PaperInfo;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ratio, setRatio] = useState(() => pageInfo ? pageInfo.widthPt / pageInfo.heightPt : paper.widthMm / paper.heightMm);

  useEffect(() => {
    let disposed = false;
    const canvas = canvasRef.current;
    const pdf = pdfRef.current;
    if (!canvas || !pdf) return;
    pdf.getPage(pageNumber).then(async (page) => {
      if (disposed) return;
      const base = page.getViewport({ scale: 1 });
      setRatio(base.width / base.height);
      const cssWidth = Math.min(1040, Math.max(300, Math.floor(window.innerWidth * 0.86)));
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: (cssWidth * pixelRatio) / base.width });
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) return;
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      page.cleanup?.();
    }).catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [pageNumber, pdfRef]);

  return (
    <section className="paper-page pdf-paper" style={{ aspectRatio: ratio }}>
      <canvas ref={canvasRef} className="pdf-preview-page" aria-label={`Page ${pageNumber}`} />
    </section>
  );
}

function SheetPreview({ item, manifest }: { item: DocumentItem; manifest: PreviewManifest | null }) {
  const sheets = manifest?.sheets || [];
  const [active, setActive] = useState(1);
  const [sheet, setSheet] = useState<SheetData | null>(null);

  useEffect(() => {
    const first = sheets[0]?.index || 1;
    setActive(first);
  }, [item.id, sheets]);

  useEffect(() => {
    let disposed = false;
    setSheet(null);
    fetch(absoluteApiUrl(`/api/preview/${item.id}/sheet/${active}`), { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(`sheet_${response.status}`)))
      .then((next) => {
        if (!disposed) setSheet(next as SheetData);
      })
      .catch(() => {
        if (!disposed) setSheet(null);
      });
    return () => {
      disposed = true;
    };
  }, [active, item.id]);

  const activeMeta = sheets.find((entry) => entry.index === active);
  const landscape = (activeMeta?.cols || 0) > 8;
  const paper: PaperInfo = landscape
    ? { widthMm: 297, heightMm: 210, orientation: 'landscape' }
    : A4_PAPER;

  return (
    <div className="sheet-preview preview-reveal">
      {sheets.length > 1 && (
        <div className="sheet-tabs">
          {sheets.map((entry) => (
            <button key={entry.index} className={entry.index === active ? 'active' : ''} type="button" onClick={() => setActive(entry.index)}>
              {entry.name}
            </button>
          ))}
        </div>
      )}
      <section className="paper-page sheet-paper" style={paperStyle(paper)}>
        <div className="sheet-table-wrap">
          {sheet ? (
            <table className="sheet-table">
              <tbody>
                {sheet.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, colIndex) => (
                      <td key={colIndex}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="sheet-loading">Loading sheet...</div>
          )}
        </div>
      </section>
    </div>
  );
}

function ReaderSkeleton({ paper, label }: { paper: PaperInfo; label: string }) {
  return (
    <section className="paper-page paper-skeleton" style={paperStyle(paper)}>
      <div />
      <div />
      <div />
      <span>{label}</span>
    </section>
  );
}

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.mjs?url')
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

function normalizeManifest(value: unknown): PreviewManifest | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const version = Number(record.version || 1);
  const kind = typeof record.kind === 'string' ? record.kind : null;
  const previewCount = Number(record.previewCount || 0);
  if (!kind || !Number.isFinite(previewCount)) return null;
  const paper = normalizePaper(record.paper);
  const pages = Array.isArray(record.pages)
    ? record.pages.map(normalizePage).filter((page): page is PreviewManifestPage => Boolean(page))
    : undefined;
  const sheets = Array.isArray(record.sheets)
    ? record.sheets.map((entry) => {
        if (!entry || typeof entry !== 'object') return null;
        const item = entry as Record<string, unknown>;
        return {
          index: Number(item.index || 0),
          name: String(item.name || 'Sheet'),
          rows: Number(item.rows || 0),
          cols: Number(item.cols || 0)
        };
      }).filter((entry): entry is { index: number; name: string; rows: number; cols: number } => Boolean(entry?.index))
    : undefined;
  return { version, kind: kind as PreviewManifest['kind'], previewCount, paper, pages, sheets };
}

function normalizePaper(value: unknown): PaperInfo | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const widthMm = Number(record.widthMm);
  const heightMm = Number(record.heightMm);
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0) return undefined;
  return {
    widthMm,
    heightMm,
    orientation: widthMm >= heightMm ? 'landscape' : 'portrait'
  };
}

function normalizePage(value: unknown): PreviewManifestPage | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const index = Number(record.index);
  const widthPt = Number(record.widthPt);
  const heightPt = Number(record.heightPt);
  if (!Number.isFinite(index) || !Number.isFinite(widthPt) || !Number.isFinite(heightPt) || index < 1 || widthPt <= 0 || heightPt <= 0) {
    return null;
  }
  return { index, widthPt, heightPt };
}

function paperStyle(paper: PaperInfo): CSSProperties {
  return { aspectRatio: `${paper.widthMm} / ${paper.heightMm}` };
}

function extractBodyHtml(html: string): string {
  const match = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  return match ? match[1] : html;
}
