import type { DaemonConfig } from '../config/index.js';

export interface ClaimedDocument {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  r2KeyOriginal: string;
  claimToken: string;
}

export interface ConfirmPayload {
  documentId: string;
  claimToken: string;
  previewKind: 'pdf' | 'docx-html' | 'xlsx-table' | 'pptx-pdf' | 'office-pdf';
  previewManifestKey: string;
  previewCount: number;
  pageCount?: number;
  aspectRatio: number;
  thumbKey: string;
  r2KeyPdf?: string | null;
  blurUpBase64: string;
  textSummary: string;
  tags: string[];
  folderId?: string | null;
}

export class SyncClient {
  constructor(private readonly config: DaemonConfig) {}

  private headers() {
    return {
      Authorization: `Bearer ${this.config.daemonSecret}`,
      'Content-Type': 'application/json'
    };
  }

  async claim(): Promise<ClaimedDocument[]> {
    const response = await fetch(`${this.config.workerOrigin}/api/sync/claim`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ deviceId: this.config.deviceId })
    });
    if (!response.ok) throw new Error(`claim_failed:${response.status}`);
    const body = await response.json() as { items?: ClaimedDocument[] };
    return Array.isArray(body.items) ? body.items : [];
  }

  async repairMissingPreviews(): Promise<number> {
    const response = await fetch(`${this.config.workerOrigin}/api/sync/repair-previews`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ deviceId: this.config.deviceId })
    });
    if (!response.ok) throw new Error(`repair_previews_failed:${response.status}`);
    const body = await response.json() as { repaired?: number };
    return Number.isFinite(body.repaired) ? Number(body.repaired) : 0;
  }

  downloadUrl(id: string, claimToken: string): string {
    return `${this.config.workerOrigin}/api/sync/download/${encodeURIComponent(id)}?claimToken=${encodeURIComponent(claimToken)}`;
  }

  async confirm(payload: ConfirmPayload): Promise<void> {
    const response = await fetch(`${this.config.workerOrigin}/api/sync/confirm`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ ...payload, deviceId: this.config.deviceId })
    });
    if (!response.ok) throw new Error(`confirm_failed:${response.status}:${await response.text()}`);
  }

  async renew(documentId: string, claimToken: string): Promise<void> {
    const response = await fetch(`${this.config.workerOrigin}/api/sync/renew`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ documentId, claimToken, deviceId: this.config.deviceId })
    });
    if (!response.ok) throw new Error(`renew_failed:${response.status}`);
  }

  async fail(documentId: string, claimToken: string, message: string): Promise<void> {
    const response = await fetch(`${this.config.workerOrigin}/api/sync/fail`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ documentId, claimToken, deviceId: this.config.deviceId, message: message.slice(0, 500) })
    });
    if (!response.ok) throw new Error(`fail_report_failed:${response.status}`);
  }

}
