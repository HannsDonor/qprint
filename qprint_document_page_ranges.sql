ALTER TABLE documents
  ADD COLUMN page_ranges JSON NULL AFTER page_count;
