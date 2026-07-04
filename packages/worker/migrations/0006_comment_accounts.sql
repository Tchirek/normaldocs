-- Cross-site accounts: comments made while signed in to the central account
-- service (api.pics.tchirek.top) carry the author's identity as a snapshot
-- taken at publish/edit time (the users table lives in the central D1).
-- `author_avatar` stores the central-relative path (`/api/auth/avatar/<uid>?v=<n>`);
-- comment-ui prefixes its authOrigin when rendering.
-- Apply: npx wrangler d1 execute normaldocs --remote --file migrations/0006_comment_accounts.sql
ALTER TABLE document_comments ADD COLUMN user_id TEXT;
ALTER TABLE document_comments ADD COLUMN author_display TEXT;
ALTER TABLE document_comments ADD COLUMN author_badge TEXT;
ALTER TABLE document_comments ADD COLUMN author_avatar TEXT;
ALTER TABLE document_comments ADD COLUMN edit_count INTEGER NOT NULL DEFAULT 0;
