CREATE TABLE IF NOT EXISTS paymongo_qr_payments (
  job_id BIGINT UNSIGNED PRIMARY KEY,
  shop_id BIGINT UNSIGNED NOT NULL,
  intent_id VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  payment_id VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
  live_mode BOOLEAN NOT NULL,
  amount_cents BIGINT UNSIGNED NOT NULL,
  quote_snapshot JSON NULL,
  state ENUM('pending','expired','paid','review') NOT NULL DEFAULT 'pending',
  qr_image MEDIUMTEXT NULL,
  qr_expires_ms BIGINT UNSIGNED NULL,
  checked_ms BIGINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT fk_paymongo_job FOREIGN KEY (job_id) REFERENCES print_jobs(id),
  CONSTRAINT fk_paymongo_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

ALTER TABLE payments MODIFY payment_method ENUM('cash','gcash','qrph') NOT NULL DEFAULT 'cash';
