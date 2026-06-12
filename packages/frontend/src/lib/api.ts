import type { DocumentItem, DocumentListResponse } from '../types/document';
import { getViewerId } from './viewer';

const API_ORIGIN = import.meta.env.VITE_NORMALDOCS_API_ORIGIN || '';

function apiUrl(path: string): string {
  return `${API_ORIGIN}${path}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: {
      'X-Viewer-Id': getViewerId(),
      ...(init?.headers || {})
    }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.error === 'string' ? body.error : `request_failed_${response.status}`);
  }
  return response.json() as Promise<T>;
}

export async function listDocuments(cursor: number | null, q: string): Promise<DocumentListResponse> {
  const params = new URLSearchParams({ limit: '36' });
  if (cursor) params.set('cursor', String(cursor));
  if (q.trim()) params.set('q', q.trim());
  return request<DocumentListResponse>(`/api/documents?${params}`);
}

export async function retryDocument(id: string): Promise<void> {
  await request(`/api/documents/${encodeURIComponent(id)}/retry`, { method: 'POST' });
}

export async function setLike(id: string, liked: boolean): Promise<{ likedByMe: boolean; likeCount: number }> {
  return request(`/api/likes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ liked })
  });
}

export async function uploadDocument(file: File): Promise<DocumentItem> {
  const signed = await request<{ documentId: string; uploadUrl: string; expiresIn: number }>('/api/upload/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, mimeType: file.type || 'application/octet-stream', sizeBytes: file.size })
  });
  const put = await fetch(signed.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file
  });
  if (!put.ok) throw new Error(`r2_upload_failed_${put.status}`);
  await request('/api/upload/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ documentId: signed.documentId })
  });
  const detail = await request<{ item: DocumentItem }>(`/api/documents/${encodeURIComponent(signed.documentId)}`);
  return detail.item;
}

export async function createPrintHandoff(documentId: string) {
  return request<{
    token: string;
    printOrigin: string;
    defaultMode: 'color';
    document: { sourceUrl: string; filename: string; mimeType: string };
  }>(`/api/print/handoff?documentId=${encodeURIComponent(documentId)}`, { method: 'POST' });
}

export function absoluteApiUrl(path: string): string {
  return apiUrl(path);
}
