-- A walk-in saved without paying keeps the room for a payment window in minutes, like the website (default 30),
-- and the owner sets it in Settings. walkin_hold_hours stays for older code but is no longer read.
ALTER TABLE hotel_settings ADD COLUMN walkin_hold_minutes INTEGER NOT NULL DEFAULT 30 CHECK (walkin_hold_minutes BETWEEN 10 AND 1440);
