import { Upload } from 'lucide-react';
import { uploadDocument } from '../../lib/api';
import type { DocumentItem } from '../../types/document';

const ACCEPT = '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx';

export function UploadButton({ onUploaded }: { onUploaded: (item: DocumentItem) => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white shadow-card transition hover:-translate-y-0.5">
      <Upload size={18} />
      上传文档
      <input
        className="sr-only"
        type="file"
        accept={ACCEPT}
        onChange={async (event) => {
          const files = Array.from(event.currentTarget.files || []);
          event.currentTarget.value = '';
          for (const file of files) onUploaded(await uploadDocument(file));
        }}
        multiple
      />
    </label>
  );
}
