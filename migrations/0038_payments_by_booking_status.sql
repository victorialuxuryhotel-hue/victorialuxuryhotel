-- The money checks (dashboard, owner view, guests list, bills) all ask for "this booking's successful payments".
-- With separate indexes on reservation_id and on status, SQLite chose the status one and read every successful
-- payment in the hotel once per booking: about 22,000 rows a run by late December, 90% of the day's D1 allowance
-- on 1 January. One index on both columns makes it a direct lookup (a handful of rows per booking).
CREATE INDEX payments_reservation_status_idx ON payments (reservation_id, status);
-- The same shape for the till's lines per order and the changes per booking, which had no index at all.
CREATE INDEX pos_order_items_order_idx ON pos_order_items (order_id);
CREATE INDEX reservation_changes_reservation_idx ON reservation_changes (reservation_id, status);
