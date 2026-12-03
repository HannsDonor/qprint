ALTER TABLE shops ADD COLUMN print_presets JSON NULL;
ALTER TABLE print_jobs ADD COLUMN manual_qr_payment JSON NULL;
ALTER TABLE shop_print_dispatches ADD COLUMN reprint_pages JSON NULL;
