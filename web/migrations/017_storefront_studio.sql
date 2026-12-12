CREATE TABLE IF NOT EXISTS shop_storefront_links (
  slug VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  shop_id BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_storefront_link_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS shop_storefront_photos (
  shop_id BIGINT UNSIGNED NOT NULL,
  slot TINYINT UNSIGNED NOT NULL,
  photo MEDIUMBLOB NOT NULL,
  PRIMARY KEY (shop_id, slot),
  CONSTRAINT fk_storefront_photo_shop FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB;
