ALTER TABLE shop_printer_monitors ADD COLUMN selected_printer_name VARCHAR(150) NULL;
ALTER TABLE shop_print_dispatches ADD COLUMN reader_run_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL;
ALTER TABLE shop_print_automation ADD COLUMN batch_job_ids JSON NULL;
ALTER TABLE shop_print_automation ADD COLUMN loaded_paper VARCHAR(12) NULL;
