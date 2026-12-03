CREATE TABLE IF NOT EXISTS shop_payment_qr (
  shop_id BIGINT UNSIGNED PRIMARY KEY,
  mime_type ENUM('image/png', 'image/jpeg') NOT NULL,
  image_data MEDIUMBLOB NOT NULL,
  CONSTRAINT fk_shop_payment_qr_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;
