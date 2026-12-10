-- QPrint printing pricing update
-- Run this once against the existing qprint_db database.
-- Existing jobs and their price snapshots are not modified.

USE qprint_db;

CREATE TABLE IF NOT EXISTS shop_print_finishing_prices (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  shop_id BIGINT UNSIGNED NOT NULL,
  finishing_type ENUM('stapled','laminated') NOT NULL,
  price DECIMAL(10,2) NOT NULL,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_print_finishing_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT chk_print_finishing_price CHECK (price > 0),
  UNIQUE KEY uq_shop_finishing_type (shop_id, finishing_type)
) ENGINE=InnoDB;
