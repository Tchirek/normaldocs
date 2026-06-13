import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { absoluteApiUrl } from '../../lib/api';
import type { DocumentItem } from '../../types/document';

interface SheetManifest {
  sheets?: Array<{ index: number; name: string; rows: number; cols: number }>;
}

interface PdfDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<{
    getViewport(options: { scale: number }): { width: number; height: number };
    render(options: Record<string, unknown>): { promise: Promise<void> };
  }>;
}

interface SheetData {
  name: string;
  rows: string[][];
  truncated?: boolean;
}

export function DocumentPreview({ item }: { item: DocumentItem }) {
  if (item.previewKind === 'docx-html' && item.previewHtmlUrl) {
    return <iframe className="docx-preview-frame" title={item.filename} src={absoluteApiUrl(item.previewHtmlUrl)} />;
  }
  if (item.previewKind === 'xlsx-table' && item.previewManifestUrl) {
    return <SheetPreview item={item} />;
  }
  if ((item.previewKind === 'pdf' || item.previewKind === 'pptx-pdf' || item.previewKind === 'office-pdf') && item.previewPdfUrl) {
    return <PdfPreview url={absoluteApiUrl(item.previewPdfUrl)} />;
  }
  return <div className="document-preview-empty">预览正在准备</div>;
}

function PdfPreview({ url }: { url: string }) {
  const [pageCount, setPageCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const pdfRef = useRef<PdfDocument | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setPageCount(0);
    loadPdfjs().then((pdfjs) => pdfjs.getDocument({ url }).promise)
      .then((pdf) => {
        if (cancelled) {
          return;
        }
        pdfRef.current = pdf;
        setPageCount(pdf.numPages);
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'pdf_load_failed');
      });
    return () => {
      cancelled = true;
      pdfRef.current = null;
    };
  }, [url]);

  if (error) return <div className="document-preview-empty">PDF 预览失败：{error}</div>;
  if (!pageCount) return <div className="document-preview-empty">正在加载 PDF...</div>;
  return (
    <div className="pdf-preview-scroll">
      {Array.from({ length: pageCount }, (_, index) => (
        <PdfPage key={index + 1} pdfRef={pdfRef} pageNumber={index + 1} />
      ))}
    </div>
  );
}

function PdfPage({ pdfRef, pageNumber }: { pdfRef: MutableRefObject<PdfDocument | null>; pageNumber: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    const pdf = pdfRef.current;
    if (!canvas || !pdf) return;
    pdf.getPage(pageNumber).then(async (page) => {
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const targetWidth = Math.min(980, Math.max(320, window.innerWidth * 0.82));
      const viewport = page.getViewport({ scale: targetWidth / base.width });
      const context = canvas.getContext('2d');
      if (!context) return;
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pageNumber, pdfRef]);

  return <canvas ref={canvasRef} className="pdf-preview-page" aria-label={`Page ${pageNumber}`} />;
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

function SheetPreview({ item }: { item: DocumentItem }) {
  const [manifest, setManifest] = useState<SheetManifest | null>(null);
  const [active, setActive] = useState(1);
  const [sheet, setSheet] = useState<SheetData | null>(null);

  useEffect(() => {
    if (!item.previewManifestUrl) return;
    fetch(absoluteApiUrl(item.previewManifestUrl)).then((response) => response.json()).then((next) => {
      setManifest(next as SheetManifest);
      const first = (next as SheetManifest).sheets?.[0]?.index || 1;
      setActive(first);
    }).catch(() => setManifest({ sheets: [] }));
  }, [item.previewManifestUrl]);

  useEffect(() => {
    fetch(absoluteApiUrl(`/api/preview/${item.id}/sheet/${active}`))
      .then((response) => response.json())
      .then((next) => setSheet(next as SheetData))
      .catch(() => setSheet(null));
  }, [active, item.id]);

  return (
    <div className="sheet-preview">
      <div className="sheet-tabs">
        {(manifest?.sheets || []).map((entry) => (
          <button key={entry.index} className={entry.index === active ? 'active' : ''} type="button" onClick={() => setActive(entry.index)}>
            {entry.name}
          </button>
        ))}
      </div>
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
          <div className="document-preview-empty">正在加载工作表...</div>
        )}
      </div>
    </div>
  );
}
