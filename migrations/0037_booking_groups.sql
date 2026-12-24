-- Several rooms booked together for one guest (New booking, Rooms: 2 or more): each room keeps its own booking, and
-- group_id ties them so the desk can see them together and take one payment for all of them.
ALTER TABLE reservations ADD COLUMN group_id TEXT;
CREATE INDEX reservations_group ON reservations (group_id) WHERE group_id IS NOT NULL;
