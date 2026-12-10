ALTER TABLE shop_service_prices ADD COLUMN paper_size VARCHAR(30) NULL AFTER color_mode;
ALTER TABLE shop_service_prices ADD COLUMN duplex BOOLEAN NULL AFTER paper_size;
