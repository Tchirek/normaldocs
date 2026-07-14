import { Download, LoaderCircle, Printer, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface Props {
  visible: boolean;
  count: number;
  total: number;
  deleteDisabled?: boolean;
  printVisible: boolean;
  onClear: () => void;
  onSelectAll: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onPrint: () => Promise<void> | void;
}

export function SelectionBar({
  visible,
  count,
  total,
  deleteDisabled = false,
  printVisible,
  onClear,
  onSelectAll,
  onDownload,
  onDelete,
  onPrint
}: Props) {
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!printVisible) setPrinting(false);
  }, [printVisible]);

  const handlePrint = async () => {
    if (!printVisible || printing) return;
    setPrinting(true);
    try {
      await onPrint();
    } catch {
      setPrinting(false);
    }
  };

  return (
    <div id="selection-dock" className={visible ? 'visible' : ''}>
      <button
        className={`selection-print-button ${printVisible ? 'visible' : ''} ${printing ? 'is-loading' : ''}`}
        type="button"
        onClick={() => void handlePrint()}
        disabled={!printVisible || printing}
        aria-label="Print at 609"
        title="Print at 609"
      >
        {printing
          ? <LoaderCircle className="spin-icon" size={20} strokeWidth={2.05} />
          : <Printer size={20} strokeWidth={2.05} />}
      </button>
      <div id="selection-bar" aria-label="Selection toolbar">
        <button
          className="selection-count"
          type="button"
          onClick={onSelectAll}
          title={count > 0 && count === total ? 'Restore previous selection' : 'Select loaded documents'}
          aria-label="Toggle all loaded documents"
        >
          <span className="selection-count-current">{count}</span>
          <span className="selection-count-total">{total}</span>
        </button>
        <button className="selection-action" type="button" onClick={onDownload} disabled={count === 0} aria-label="Download selected">
          <Download size={17} strokeWidth={2.1} />
        </button>
        <button
          className="selection-action selection-delete-action"
          type="button"
          onClick={onDelete}
          disabled={deleteDisabled || count === 0}
          aria-label="Delete selected"
          title="Delete selected"
        >
          <Trash2 size={17} strokeWidth={2.1} />
        </button>
        <button
          className="selection-action selection-close-action"
          type="button"
          onClick={onClear}
          aria-label="Exit selection"
          title="Exit selection"
        >
          <X size={18} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
