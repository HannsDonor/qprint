CREATE TABLE IF NOT EXISTS shop_printer_tests (
  shop_id BIGINT UNSIGNED PRIMARY KEY,
  attempt_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  lease CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  state ENUM('requested','preparing','sending','submitted','failed','review') NOT NULL,
  updated_ms BIGINT UNSIGNED NOT NULL,
  error VARCHAR(240) NULL,
  CONSTRAINT fk_printer_test_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;

ALTER TABLE shop_print_dispatches ADD COLUMN driver_completed_ms BIGINT UNSIGNED NULL;
