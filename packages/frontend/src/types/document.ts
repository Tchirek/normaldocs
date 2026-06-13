export type DocumentStatus = 'uploading' | 'pending' | 'processing' | 'ready' | 'failed';
export type PreviewKind = 'pdf' | 'docx-html' | 'xlsx-table' | 'pptx-pdf' | 'office-pdf';

export interface DocumentItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: DocumentStatus;
  aspectRatio: number | null;
  pageCount: number | null;
  previewKind: PreviewKind | null;
  previewCount: number | null;
  previewManifestUrl: string | null;
  previewHtmlUrl: string | null;
  previewPdfUrl: string | null;
  blurUpBase64: string | null;
  thumbUrl: string | null;
  webPages: string[];
  downloadUrl: string;
  tags: string[];
  folderId: string | null;
  commentCount: number;
  likeCount: number;
  likedByMe: boolean;
  uploadedAt: number;
  processedAt: number | null;
  errorMessage: string | null;
}

export interface DocumentListResponse {
  items: DocumentItem[];
  nextCursor: number | null;
}

export type LightboxPhase = 'closed' | 'opening' | 'open' | 'closing' | 'handoff';
