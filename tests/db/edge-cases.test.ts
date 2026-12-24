import { cancelChange } from "@/server/domain/changes";
import { describe, expect, it } from "vitest";
import { occupancyReport } from "@/server/domain/reports";
import { recordOfflinePayment } from "@/server/domain/payments";
import { assignRoom, changeReservationDates, checkInReservation, checkOutReservation, markNoShow, undoAction, updateRoomStatus } from "@/server/domain/reservations";
import { addDays, tonight } from "@/lib/hotel-date";
import { day, db, desk, exec, gm, insertReservation, makeCategory, q1, rejects } from "./helpers";

async function checkedIn(rooms = 1) {
  const c = await makeCategory(rooms);
  const id = await insertReservation({ categoryId: c.id, checkIn: day(0), checkOut: day(2), status: "confirmed" });
  await assignRoom(db, desk, id, c.roomIds[0]!);
  const { undoId } = await checkInReservation(db, desk, id);
  return { c, id, undoId: undoId! };
}

describe("edge cases", () => {
  it("won't put a room with an upcoming booking into maintenance", async () => {
    const c = await makeCategory(1);
    const room = c.roomIds[0]!;
    const id = await insertReservation({ categoryId: c.id, checkIn: day(5), checkOut: day(7), roomId: room, status: "confirmed" });
    await rejects(updateRoomStatus(db, gm, { roomId: room, serviceStatus: "maintenance", note: "Paint" }), /Move that booking/);
    await exec("UPDATE reservations SET status = 'cancelled', cancellation_reason = 'test' WHERE id = ?", id);
    await updateRoomStatus(db, gm, { roomId: room, serviceStatus: "maintenance", note: "Paint" });
  });

  it("won't move a staying guest into a room that isn't clean", async () => {
    const { c, id } = await checkedIn(2);
    const other = c.roomIds[1]!;
    await exec("UPDATE rooms SET readiness = 'needs_cleaning' WHERE id = ?", other);
    await rejects(assignRoom(db, desk, id, other), /isn't clean/);
    await updateRoomStatus(db, desk, { roomId: other, readiness: "ready" });
    await assignRoom(db, desk, id, other);
  });

  it("an early check-out stops counting toward occupancy, and occupancy never passes 100%", async () => {
    const c = await makeCategory(1);
    const id = await insertReservation({ categoryId: c.id, checkIn: day(-1), checkOut: day(3), roomId: c.roomIds[0], status: "confirmed" });
    await exec("UPDATE reservations SET status = 'checked_in', checked_in_at = ? WHERE id = ?", new Date().toISOString(), id);
    const before = await occupancyReport(db, gm, "14d");
    await exec("UPDATE reservations SET status = 'checked_out', checked_out_at = ? WHERE id = ?", new Date().toISOString(), id);
    const after = await occupancyReport(db, gm, "14d");
    const on = (r: typeof before, d: string) => r.nights.find((n) => n.day === d)?.occupied ?? 0;
    expect(on(after, day(0))).toBe(on(before, day(0)) - 1);
    expect(on(after, day(-1))).toBe(on(before, day(-1)));
    expect(after.nights.every((n) => n.pct <= 100)).toBe(true);
    expect((await q1<{ n: number }>("SELECT count(*) AS n FROM rooms WHERE is_active = 1")).n).toBe(after.roomsInService);
  });

  it("a no-show keeps the payment on hold for the general manager to decide; undo clears the flag", async () => {
    const c = await makeCategory(1, { rateKobo: 5_500_000 });
    const id = await insertReservation({ categoryId: c.id, checkIn: day(0), checkOut: day(2), status: "confirmed", rateKobo: 5_500_000 });
    const { undoId } = await markNoShow(db, desk, id);
    expect(await q1("SELECT status, cancellation_fee_kobo AS fee, attention_reason AS note FROM reservations WHERE id = ?", id)).toEqual({ status: "no_show", fee: null, note: "No-show. ₦110,000 paid. Keep or refund is for the general manager to decide." });
    await undoAction(db, desk, id, undoId!);
    expect(await q1("SELECT status, cancellation_fee_kobo AS fee, attention_reason AS note FROM reservations WHERE id = ?", id)).toEqual({ status: "confirmed", fee: null, note: null });
  });

  it("moving to a dearer room type costs the difference for the nights left, paid before the move; a manager can waive it", async () => {
    const std = await makeCategory(2, { rateKobo: 5_500_000 });
    const dlx = await makeCategory(2, { rateKobo: 7_500_000 });
    const id = await insertReservation({ categoryId: std.id, checkIn: day(0), checkOut: day(3), roomId: std.roomIds[0], status: "confirmed", rateKobo: 5_500_000 });
    const { chargeKobo, pendingChangeId } = await assignRoom(db, desk, id, dlx.roomIds[0]!);
    expect(chargeKobo).toBe(3 * 2_000_000);
    expect((await q1<{ room_id: string }>("SELECT room_id FROM reservations WHERE id = ?", id)).room_id).toBe(std.roomIds[0]);
    await cancelChange(db, desk, pendingChangeId!);
    await rejects(assignRoom(db, desk, id, dlx.roomIds[1]!, { waiveCharge: true }), /Only the general manager or owner/);
    expect((await assignRoom(db, gm, id, dlx.roomIds[1]!, { waiveCharge: true })).chargeKobo).toBe(0);
    expect((await assignRoom(db, desk, id, std.roomIds[1]!)).chargeKobo).toBe(0);
  });

  it("extending a stay waits for the payment; the guest can still check out on the old date until then", async () => {
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    const id = await insertReservation({ categoryId: c.id, checkIn: day(0), checkOut: day(1), status: "confirmed" });
    await assignRoom(db, desk, id, c.roomIds[0]!);
    await checkInReservation(db, desk, id);
    const { chargeKobo } = await changeReservationDates(db, desk, id, day(0), day(2));
    expect(chargeKobo).toBe(5_000_000);
    expect((await q1<{ check_out: string }>("SELECT check_out FROM reservations WHERE id = ?", id)).check_out).toBe(day(1));
    await recordOfflinePayment(db, desk, { reservationId: id, amountKobo: 5_000_000, method: "cash", paidOn: day(0), confirmReceived: true });
    expect((await q1<{ check_out: string }>("SELECT check_out FROM reservations WHERE id = ?", id)).check_out).toBe(day(2));
    expect((await checkOutReservation(db, desk, id)).balance).toBe(0);
  });

  it("a paid guest the desk forgot to check in can still be checked in and out on the check-out morning, not only marked no-show", async () => {
    const c = await makeCategory(1);
    const night = tonight();
    const id = await insertReservation({ categoryId: c.id, checkIn: addDays(night, -1), checkOut: night, roomId: c.roomIds[0], status: "confirmed" });
    await exec("UPDATE rooms SET readiness = 'ready' WHERE id = ?", c.roomIds[0]);
    await checkInReservation(db, desk, id);
    await checkOutReservation(db, desk, id);
    expect((await q1<{ status: string }>("SELECT status FROM reservations WHERE id = ?", id)).status).toBe("checked_out");
  });

  it("a stay that ended on an earlier day still can't be checked in", async () => {
    const c = await makeCategory(1);
    const night = tonight();
    const id = await insertReservation({ categoryId: c.id, checkIn: addDays(night, -2), checkOut: addDays(night, -1), roomId: c.roomIds[0], status: "confirmed" });
    await exec("UPDATE rooms SET readiness = 'ready' WHERE id = ?", c.roomIds[0]);
    await rejects(checkInReservation(db, desk, id), /already ended/);
  });
});
