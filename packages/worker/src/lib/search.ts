import type { DocumentRow, Env } from '../types';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export function searchParts(query: string): string[] {
  return query
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
}

export function ftsPrefixQuery(parts: string[]): string {
  return parts.map((part) => `"${part.replace(/"/g, '""')}"*`).join(' AND ');
}

export async function searchDocuments(
  env: Env,
  query: string,
  limit: number,
  offset: number
): Promise<{ rows: DocumentRow[]; total: number }> {
  const parts = searchParts(query);
  if (parts.length === 0) return { rows: [], total: 0 };

  const compact = parts.join('');
  const tokenClauses = parts.map(() => `LOWER(filename) LIKE ? ESCAPE '\\'`).join(' AND ');
  const tokenParams = parts.map((part) => `%${escapeLike(part)}%`);
  const hasCompactAlternative = compact !== parts[0];
  const filenameWhere = hasCompactAlternative
    ? `((${tokenClauses}) OR LOWER(filename) LIKE ? ESCAPE '\\')`
    : `(${tokenClauses})`;
  const filenameParams = hasCompactAlternative
    ? [...tokenParams, `%${escapeLike(compact)}%`]
    : tokenParams;
  const ftsQuery = ftsPrefixQuery(parts);
  const matchedCte = `WITH matched AS (
      SELECT id, 0 AS source_rank FROM documents WHERE ${filenameWhere}
      UNION ALL
      SELECT document_id AS id, 1 AS source_rank
      FROM document_fts WHERE document_fts MATCH ?
    ), ranked AS (
      SELECT id, MIN(source_rank) AS source_rank FROM matched GROUP BY id
    )`;
  const bindings = [...filenameParams, ftsQuery];

  try {
    const [result, count] = await Promise.all([
      env.DB.prepare(
        `${matchedCte}
         SELECT d.* FROM ranked r JOIN documents d ON d.id = r.id
         ORDER BY r.source_rank, d.uploaded_at DESC, d.id DESC
         LIMIT ? OFFSET ?`
      ).bind(...bindings, limit, offset).all<DocumentRow>(),
      env.DB.prepare(
        `${matchedCte}
         SELECT COUNT(*) AS total FROM ranked r JOIN documents d ON d.id = r.id`
      ).bind(...bindings).first<{ total: number }>()
    ]);
    return { rows: result.results || [], total: Number(count?.total || 0) };
  } catch {
    const [result, count] = await Promise.all([
      env.DB.prepare(
        `SELECT * FROM documents WHERE ${filenameWhere}
         ORDER BY uploaded_at DESC, id DESC LIMIT ? OFFSET ?`
      ).bind(...filenameParams, limit, offset).all<DocumentRow>(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM documents WHERE ${filenameWhere}`)
        .bind(...filenameParams).first<{ total: number }>()
    ]);
    return { rows: result.results || [], total: Number(count?.total || 0) };
  }
}
