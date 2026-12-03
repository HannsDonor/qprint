ALTER TABLE print_settings
  MODIFY COLUMN color_mode ENUM('black_white','colored','mixed') NOT NULL DEFAULT 'black_white';

CREATE TABLE IF NOT EXISTS shop_print_automation (
  shop_id BIGINT UNSIGNED PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT fk_print_automation_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;
