import { Download, Trash2, X } from 'lucide-react';

interface Props {
  visible: boolean;
  count: number;
  total: number;
  deleteDisabled?: boolean;
  onClear: () => void;
  onSelectAll: () => void;
  onDownload: () => void;
  onDelete: () => void;
}

export function SelectionBar({ visible, count, total, deleteDisabled = false, onClear, onSelectAll, onDownload, onDelete }: Props) {
  return (
    <div id="selection-dock" className={visible ? 'visible' : ''}>
      <div id="selection-bar" aria-label="Selection toolbar">
        <button
          className="selection-count"
          type="button"
          onClick={onSelectAll}
          title={count === total && total > 0 ? 'Restore previous selection' : 'Select all'}
          aria-label={count === total && total > 0 ? 'Clear selected all state' : 'Select all documents'}
        >
          <span className="selection-count-current">{count}</span>
          <span className="selection-count-total">{total}</span>
        </button>
        <button className="selection-action" type="button" onClick={onDownload} disabled={count === 0} aria-label="Download selected">
          <Download size={17} strokeWidth={2.1} />
        </button>
        <button className="selection-action" type="button" onClick={onDelete} disabled={deleteDisabled || count === 0} aria-label="Delete selected">
          <Trash2 size={17} strokeWidth={2.1} />
        </button>
        <button className="selection-action" type="button" onClick={onClear} aria-label="Exit selection">
          <X size={18} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
