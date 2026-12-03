CREATE TABLE IF NOT EXISTS shop_print_dispatches (
  job_id BIGINT UNSIGNED PRIMARY KEY,
  shop_id BIGINT UNSIGNED NOT NULL,
  attempt_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  lease CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  state ENUM('requested','preparing','sending','submitted','failed','review') NOT NULL,
  updated_ms BIGINT UNSIGNED NOT NULL,
  error VARCHAR(240) NULL,
  INDEX idx_print_dispatch_shop (shop_id, state, updated_ms),
  CONSTRAINT fk_print_dispatch_job FOREIGN KEY (job_id) REFERENCES print_jobs(id) ON DELETE CASCADE,
  CONSTRAINT fk_print_dispatch_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;
