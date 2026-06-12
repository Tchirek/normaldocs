import { AlertCircle, Check, FileText, Heart, MessageCircle, Printer, RotateCcw } from 'lucide-react';
import type React from 'react';
import { displayFilename, extensionLabel, prettyBytes } from '../../lib/filename';
import type { DocumentItem } from '../../types/document';

interface Props {
  item: DocumentItem;
  selected: boolean;
  selectionMode: boolean;
  onOpen: (item: DocumentItem, source: HTMLElement) => void;
  onToggleSelect: (id: string) => void;
  onRetry: (id: string) => void;
  onPrint: (id: string) => void;
}

export function DocumentCard({ item, selected, selectionMode, onOpen, onToggleSelect, onRetry, onPrint }: Props) {
  const ready = item.status === 'ready';
  const ratio = item.aspectRatio || 210 / 297;
  return (
    <article
      className="group relative overflow-hidden rounded-[1.4rem] bg-white/80 shadow-card ring-1 ring-black/5 transition duration-300 hover:-translate-y-1 hover:shadow-2xl"
      style={{ aspectRatio: ratio }}
    >
      <button
        className="absolute left-3 top-3 z-20 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md ring-1 ring-white/25 transition hover:bg-black/70 data-[selected=true]:bg-blue-500"
        data-selected={selected}
        aria-label="选择文档"
        onClick={(event) => {
          event.stopPropagation();
          onToggleSelect(item.id);
        }}
      >
        <Check size={17} strokeWidth={3} className={selected ? 'opacity-100' : 'opacity-80'} />
      </button>

      <button
        ref={(node) => {
          if (node) node.dataset.documentId = item.id;
        }}
        className="absolute inset-0 text-left"
        onClick={(event) => {
          if (selectionMode) {
            onToggleSelect(item.id);
            return;
          }
          onOpen(item, event.currentTarget);
        }}
      >
        {ready && item.thumbUrl ? (
          <>
            {item.blurUpBase64 && <img className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl" src={item.blurUpBase64} alt="" />}
            <img className="absolute inset-0 h-full w-full object-cover" src={item.thumbUrl} alt="" draggable={false} />
          </>
        ) : (
          <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-stone-100 to-stone-200">
            <div className="flex flex-col items-center gap-3 text-stone-500">
              {item.status === 'failed' ? <AlertCircle size={42} /> : <FileText size={46} />}
              <span className={item.status === 'pending' || item.status === 'processing' ? 'h-2 w-28 rounded-full bg-stone-300 shimmer' : 'text-sm font-semibold'}>
                {item.status === 'failed' ? '处理失败' : ''}
              </span>
            </div>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/78 via-black/35 to-transparent p-4 text-white">
          <div className="mb-2 inline-flex rounded-full bg-white/16 px-2 py-0.5 text-xs font-bold backdrop-blur-md">{extensionLabel(item.filename)}</div>
          <h2 className="line-clamp-2 text-base font-semibold leading-tight">{displayFilename(item.filename)}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-white/80">
            {item.pageCount && <span>{item.pageCount} 页</span>}
            <span>{prettyBytes(item.sizeBytes)}</span>
          </div>
        </div>
      </button>

      <div className="absolute bottom-3 left-3 z-20 flex gap-1.5">
        {item.likeCount > 0 && <Badge icon={<Heart size={12} fill="currentColor" />} value={item.likeCount} />}
        {item.commentCount > 0 && <Badge icon={<MessageCircle size={12} fill="currentColor" />} value={item.commentCount} />}
      </div>

      <div className="absolute right-3 top-3 z-20 flex gap-2 opacity-0 transition group-hover:opacity-100">
        {item.status === 'failed' && (
          <button className="grid h-8 w-8 place-items-center rounded-full bg-white/90 text-stone-800" onClick={() => onRetry(item.id)} aria-label="重试">
            <RotateCcw size={16} />
          </button>
        )}
        {ready && (
          <button className="grid h-8 w-8 place-items-center rounded-full bg-white/90 text-stone-800" onClick={() => onPrint(item.id)} aria-label="打印">
            <Printer size={16} />
          </button>
        )}
      </div>
    </article>
  );
}

function Badge({ icon, value }: { icon: React.ReactNode; value: number }) {
  return <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-xs font-bold text-white backdrop-blur-md">{icon}{value}</span>;
}
