ALTER TABLE print_settings ADD COLUMN paper_runs JSON NULL;
ALTER TABLE print_settings ADD COLUMN paper_run_index INT UNSIGNED NOT NULL DEFAULT 0;
