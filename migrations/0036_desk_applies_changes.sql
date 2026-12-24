-- Owner's decision, 24 Dec: desk staff can apply a date or room change before it's paid (a guest who has already
-- stayed the extra nights, say), not only the General Manager or Owner. The approver and a reason are still
-- required on record, and check-out still waits for the money (rule I3). Station-only roles (restaurant & bar,
-- finance) still can't.
DROP TRIGGER reservation_changes_unpaid_needs_approval;
CREATE TRIGGER reservation_changes_unpaid_needs_approval BEFORE UPDATE OF status ON reservation_changes
WHEN NEW.status = 'applied' AND NEW.payment_id IS NULL
 AND (NEW.decided_by IS NULL
      OR (SELECT role FROM staff_profiles WHERE id = NEW.decided_by) NOT IN ('owner', 'general_manager', 'hotel_manager', 'front_desk')
      OR length(trim(coalesce(NEW.note, ''))) < 5)
BEGIN
  SELECT RAISE(ABORT, 'change_needs_approval');
END;
