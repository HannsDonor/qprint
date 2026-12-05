ALTER TABLE shop_print_dispatches ADD COLUMN cancellation ENUM('requested','canceled','unconfirmed') NULL;
