ALTER TABLE documents ADD COLUMN source_document_id BIGINT UNSIGNED NULL;

CREATE TABLE IF NOT EXISTS order_pickup_alerts (
  job_id BIGINT UNSIGNED NOT NULL,
  endpoint_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  subscription JSON NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  next_attempt_at DATETIME(3) NOT NULL,
  PRIMARY KEY (job_id, endpoint_hash),
  INDEX idx_pickup_alert_expiry (expires_at),
  INDEX idx_pickup_alert_delivery (next_attempt_at),
  CONSTRAINT fk_pickup_alert_job FOREIGN KEY (job_id) REFERENCES print_jobs(id) ON DELETE CASCADE
) ENGINE=InnoDB;
