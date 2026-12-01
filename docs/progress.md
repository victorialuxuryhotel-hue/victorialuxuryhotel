# Progress

Last updated 29 Nov 2026. "Verified" means covered by automated tests that pass,
and for database safeguards, mutation-checked (removing the safeguard makes its
tests fail). What went live and when is recorded in [release-review.md](release-review.md).

## Where it stands

- **Live since 26 Nov 2026** at victorialuxuryhotel.com; the staff app is at app.victorialuxuryhotel.com. Live runs
  release 2026-11-28 (3), deployed 29 Nov (Worker `cd0dee29`, migrations up to 0034): every screen in the new
  design, step 2, the till dropdowns, company bills paid by link, and the staff screen gaps.
- **Tests (29 Nov):** 157 unit and 317 database tests pass. Browser: 12 suites, about 300 checks, last fixed on
  28 Nov.

## Phases

| Phase | Status | Verification |
| --- | --- | --- |
| 1 Foundation | Done | typecheck, lint, production build |
| 2 Design system and all screens | Done, new design (R1) everywhere | Staff screens R101–R305 and the guest site G1–G11 / M1–M14 are built to the designs; screenshots in `docs/screens` |
| 3 Database and domain model | Done | Migrations 0001–0034; invariants I3–I13 enforced in the database (`docs/rules-and-edge-cases.md`); mutation-checked |
| 4 Authentication, roles, access | Done | Clerk sign-in for managers; name and PIN on registered stations (S1–S3); idle lock and Ctrl L; 7 roles, each seeing only what it acts on; two-step sign-in built but **not enforced yet** |
| 5 Rooms | Done | Room board by floor, readiness, out of order, room types and rates, room size |
| 6 Reservation engine | Done | Availability (one shared definition of "free"), holds, concurrency, assignment, upgrades, overstays hold their room, business day to 06:00; mutation-checked |
| 7 Payments | Done (Paystack live since 1 Dec) | Desk payments with part payments, transfer and POS details, Payments to confirm, payment links and the `/pay` page, company bills, receipts. **Refunds are paid by transfer**: Paystack refunds are step 3 |
| 8 Guests and bookings | Done | Tabs including Past and Cancelled, a filter that takes several statuses, side panel, guest sort, global search (Ctrl K) |
| 9 Front desk | Done | Today, calendar, walk-in, check-in with a registration card, check-out; browser-tested end to end |
| 10 Dashboard and reports | Done | Dashboard with *Anything wrong?*; owner's phone view; reports with This week, Pick dates, average rate and RevPAR |
| 11 Audit and approvals | Done | Every business action logged, append-only; Approvals for refunds, no-shows, changes waiting for payment and guests let go owing |
| 12 Public website | Done (v3, live with the hotel's photos) | Rooms, room pages, booking, My booking, facilities, contact, gallery |
| 13 Email (Resend) | Done | Confirmation, payment received, cancellation; sent exactly once |
| 14 Restaurant and bar | Done | Till on bar and restaurant stations, void with a manager's PIN, orders and receipts, blind daily closing and Closings review, menu, stock and deliveries, sales reports |
| 15 Hall bookings | Done | Bookings, payments, confirmed only when paid in full |
| 16 Future departments doc | Not started | |
| 17 QA | Ongoing | See tests above and `docs/qa-2026-11-25.md` |
| 18 Deployment | Live | GitHub deploy: staging, then live after approval, with a restore point and automatic rollback (`docs/operations.md`) |

## Next

- Set every counter and desk station up again on `app.victorialuxuryhotel.com`.
- **Urgent:** the two leftover Worker secrets named after keys expose a live Paystack key (`sk_live_C6Ej…`) and a
  Resend key (`re_Z496…`) in their names. Roll both keys and delete those two secrets (release-review.md, 1 Dec).
- Delete the old Clerk secret key (it was exposed).
- One small real card payment end to end on live, then refund it in the Paystack dashboard.
- Turn on two-step sign-in: authenticator apps in Clerk, then `TWO_STEP_ENFORCED=1`.
- Step 3: Paystack refunds.
- One-time setup still open in `docs/operations.md` section 9 (uptime monitor, heartbeat, alerts, backups).

## Known gaps

- Database and browser tests share the local database with the dev site and
  leave test records behind. Run `pnpm db:fresh` (and restart `pnpm dev` to
  clear its page cache) to get back to the clean demo data. A separate test
  database would remove this.
- The `/preview` staff screens are out of date with the real app. Don't use them for training screenshots.

## Waiting on the hotel

Wording of the cancellation and no-show policy (release-review.md section 7), the original logo file, and approval
of how refunds are handled (Paystack refunds are step 3).
