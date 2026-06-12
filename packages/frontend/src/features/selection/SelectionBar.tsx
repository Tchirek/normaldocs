import { Download, Trash2, X } from 'lucide-react';

interface Props {
  count: number;
  total: number;
  onClear: () => void;
}

export function SelectionBar({ count, total, onClear }: Props) {
  if (count === 0) return null;
  return (
    <div className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black px-3 py-2 text-sm font-semibold text-white shadow-2xl">
      <span className="min-w-10 rounded-full px-3 py-1 text-center">{count} / {total}</span>
      <button className="rounded-full p-2 hover:bg-white/15" aria-label="下载所选"><Download size={18} /></button>
      <button className="rounded-full p-2 hover:bg-white/15" aria-label="删除所选"><Trash2 size={18} /></button>
      <button className="rounded-full p-2 hover:bg-white/15" onClick={onClear} aria-label="退出选择"><X size={18} /></button>
    </div>
  );
}
