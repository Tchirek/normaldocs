-- Opt-in OS disclosure on comments (whitelisted label from the User-Agent,
-- never the raw UA). Apply:
--   npx wrangler d1 execute normaldocs --remote --file migrations/0007_comment_os.sql
ALTER TABLE document_comments ADD COLUMN os_label TEXT;
