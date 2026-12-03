CREATE TABLE IF NOT EXISTS shop_printer_monitors (
  shop_id BIGINT UNSIGNED PRIMARY KEY,
  token_hash BINARY(32) NOT NULL UNIQUE,
  snapshot JSON NULL,
  last_seen_ms BIGINT UNSIGNED NULL,
  CONSTRAINT fk_printer_monitor_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS shop_printer_job_links (
  job_id BIGINT UNSIGNED PRIMARY KEY,
  shop_id BIGINT UNSIGNED NOT NULL,
  spool_key CHAR(32) NOT NULL,
  UNIQUE KEY uq_shop_spool_job (shop_id, spool_key),
  CONSTRAINT fk_printer_link_job FOREIGN KEY (job_id) REFERENCES print_jobs(id) ON DELETE CASCADE,
  CONSTRAINT fk_printer_link_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;
