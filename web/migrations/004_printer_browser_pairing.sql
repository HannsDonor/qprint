CREATE TABLE IF NOT EXISTS shop_printer_pairings (
  token_hash BINARY(32) PRIMARY KEY,
  shop_id BIGINT UNSIGNED NOT NULL,
  previous_token_hash BINARY(32) NULL,
  expires_at_ms BIGINT UNSIGNED NOT NULL,
  redeemed_at_ms BIGINT UNSIGNED NULL,
  KEY idx_printer_pairings_shop_expiry (shop_id, expires_at_ms),
  CONSTRAINT fk_printer_pairings_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;
