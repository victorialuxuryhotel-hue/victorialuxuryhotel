# Release review: security, roles and migrations 0012–0027

Nothing on this page has been run against production. Each step needs your review first. Run the steps in this order.

## 1. Database migrations 0012 and 0013

The live database is at migration 0011. Two migrations are waiting:

| File | SHA-256 |
|---|---|
| `migrations/0012_restaurant_bar.sql` | `b3533ce608f164767fb7da34c2a8999a7d1e591d56d11c2f35dc834ac5efdbe7` |
| `migrations/0013_room_change_and_24h_cancellation.sql` | `468c0ae10aaa05f82ed9acb4d7c943310e0e838bb2a99f7bd4a09993dad495a5` |

Check the files you review are the ones that will run: `shasum -a 256 migrations/0012_*.sql migrations/0013_*.sql`.

### What 0012 changes

| Statement | Effect on existing data |
|---|---|
| `ALTER TABLE staff_profiles ADD COLUMN department_lead` (default 0) and 3 triggers | Adds a column. Existing staff get 0 (not a manager). No rows changed. |
| `ALTER TABLE menu_items ADD COLUMN category`, `is_available` | Adds columns. Then 3 `UPDATE`s set the category: restaurant items become meals; bar items become alcoholic or soft drinks by name. Names and prices are not touched. |
| `CREATE TABLE menu_item_stock` | New, empty. |
| `ALTER TABLE stock_items ADD COLUMN category` | Adds a column (default "other"). Quantities are not touched. |
| `CREATE TABLE pos_counters`, `pos_orders`, `pos_order_items`, `pos_closings` and their triggers | New tables. Only `pos_counters` gets 2 starting rows. |
| Rebuild of `stock_moves`: create `stock_moves_v2`, copy every row, drop the old table, rename, recreate the index and triggers | All rows are copied with the same ids, values and dates. The trigger that adjusts stock is created **after** the copy, so quantities are not applied twice. New rules: kinds can also be wasted, sold or returned, and sold/returned rows are linked to an order. The no-edit and no-delete rules stay. |
| Rebuild of `expenses`: same pattern | All rows are copied. The department `restaurant_bar` becomes `restaurant`. The void-only and no-delete rules stay, and editing the department is now refused too. The expense screens are removed from the app; the table is kept as agreed. |

### What 0013 changes

| Statement | Effect on existing data |
|---|---|
| `ALTER TABLE reservations ADD COLUMN room_change_kobo` (default 0) | Adds a column. Existing bookings get 0, so their totals don't change. |
| `UPDATE hotel_settings SET free_cancel_hours = 24` | Changes one setting from its current value to 24. This can be changed afterwards in Booking rules. |
| Recreate the 3 staff manager triggers | Allows the Hotel Manager role (a front-desk record marked as manager). No rows changed. |

### What 0014 changes (added 25 Nov, after the QA pass)

`migrations/0014_occupied_until_checked_out.sql`

| Statement | Effect on existing data |
|---|---|
| Recreate `reservations_no_room_overlap_insert/update` | A checked-in guest now holds their room until they are checked out, even after their check-out date. No rows changed. |
| Recreate `reservations_capacity_insert/update` | The same guest also counts against their room type, so the website can't sell it again. No rows changed. |

These are rules checked on new writes only. If the live data already has two live bookings in one room
(an overstayer plus a new arrival), nothing fails on migration: the front desk sees the clash on the room
board and must move one of them. Check first:

```sql
SELECT a.reference, b.reference, a.room_id FROM reservations a JOIN reservations b
  ON a.room_id = b.room_id AND a.id < b.id
 WHERE a.status = 'checked_in' AND b.status IN ('confirmed', 'pending_payment', 'checked_in')
   AND b.check_in < max(a.check_out, date('now', '+1 hour', '+1 day'));
```

### What 0015 changes (the invariants in docs/rules-and-edge-cases.md, section 3)

`migrations/0015_invariants.sql`. Every statement is a new rule on new writes, plus one new empty column. No existing rows are changed.

| Rule | Statement | Effect on existing data |
|---|---|---|
| I3 | `reservations_paid_before_check_in_out` | Check-in and check-out are refused by the database while money is owed (the app already refused). None. |
| I4 | `reservations_no_room_before_payment_insert/update` | A booking awaiting payment can't be given a room; payment assigns one. Unpaid bookings that already hold a room keep it. |
| I7 | `payments_complete_insert/update`, `hall_payments_transfer_reference` | A successful payment needs its method and the staff member (desk) or verification (online); a bank transfer needs its reference or the sender's name. None. |
| I9 | `hall_bookings_confirmed_paid_insert/update` | A hall booking becomes confirmed only when it has a price and is paid in full (the app now confirms it automatically on the last payment). Existing confirmed bookings stay confirmed. |
| I10 | `ALTER TABLE pos_orders ADD COLUMN transfer_reference`, `pos_orders_transfer_reference` | Adds an empty column. A transfer at the till needs a reference. Past orders are not touched. |
| I13 | `sales_retired` | Nothing may write to the retired `sales` table (charge to room). The app hasn't written to it since 0012. |

Read-only checks to run first. Each lists rows that already break a rule, so staff can resolve them after go-live (the rule only stops new ones):

```sql
-- I3: checked in or out with money owed
SELECT reference, status FROM reservations r WHERE status IN ('checked_in', 'checked_out')
  AND (SELECT coalesce(sum(CASE WHEN kind = 'payment' THEN amount_kobo ELSE -amount_kobo END), 0) FROM payments
       WHERE reservation_id = r.id AND status = 'successful') < total_amount_kobo + extras_kobo + room_change_kobo - discount_kobo;
-- I4: awaiting payment with a room
SELECT reference FROM reservations WHERE status = 'pending_payment' AND room_id IS NOT NULL;
-- I9: hall bookings confirmed but not paid in full
SELECT id, title FROM hall_bookings h WHERE status = 'confirmed'
  AND (price_kobo = 0 OR (SELECT coalesce(sum(amount_kobo), 0) FROM hall_payments WHERE booking_id = h.id) < price_kobo);
-- I13: anything in the retired sales table
SELECT count(*) FROM sales;
```

### What 0016 changes

`migrations/0016_check_in_any_time.sql`: `UPDATE hotel_settings SET check_in_time = '00:00'`. One setting.
00:00 means "check in any time on the arrival day" (decided 25 Nov). The free-cancellation window
then counts back from midnight starting the arrival day, and the website, emails and calendar file
say "any time". Check-out stays by 12:00. The hotel can change either time in Booking rules.

### What 0017 changes

`migrations/0017_pending_changes.sql`: a new table, `reservation_changes`, and its rules. No existing rows change.
A room upgrade or move, or extra nights, that costs more on a paid booking is stored here with its price and only
takes effect when that payment is taken (in the same step). Rows are never deleted; each is decided once (applied
or cancelled); applying one before payment needs the General Manager or Owner and a reason.

### What 0018 changes

`migrations/0018_vat_on_receipts.sql`: adds `hotel_settings.vat_on_receipts` (default 0, off). The rate is kept (7.5%).

### What 0019 changes

`migrations/0019_tax_id.sql`: adds `hotel_settings.tax_id` (empty) and a rule that VAT can't be switched on without it.
Receipts and bills print "TIN …" with the VAT line. **VAT stays off until Tobi confirms the hotel's TIN:**
then enter it in Booking rules and tick "Show VAT on receipts and reports".

### What 0020 changes

`migrations/0020_payment_references.sql` (hardware brief H1, H2). No existing rows change.

| Statement | Effect |
|---|---|
| `ALTER TABLE pos_orders RENAME COLUMN transfer_reference TO payment_reference` | Same data, a name that fits transfers and POS slips. |
| `pos_orders_payment_reference` (replaces `pos_orders_transfer_reference`) | I15: a bar sale by POS/card needs the last 4 digits of the slip; a transfer still needs its reference. |
| `payments_pos_slip` | I16: a desk payment by POS/card needs the slip's last 4 digits (new payments only). |
| Recreate `payments_provider_reference_key` without POS slips | A repeated transfer reference is still refused; POS slips (4 digits) may repeat between genuine payments. Paystack references stay unique. |

### What 0021 changes

`migrations/0021_payment_checks.sql`: a new append-only table, `payment_checks` (interface brief I1). The General
Manager or Owner marks each transfer and POS payment Matches or Not found against the bank statement or terminal
report; one check per payment, never changed or deleted, "Not found" needs a note. Payments are not changed.
No existing rows change. Every existing transfer and POS payment starts in the "to confirm" list.

### What 0022 changes

`migrations/0022_tonight_business_date.sql`: recreates the two room-type capacity triggers
(`reservations_capacity_insert` / `_update`) with one difference. They check nights from the business date
(Lagos time less the 06:00 cut-off) instead of the calendar date. Before 06:00, last night can still be
booked (decision of 25 Nov: a 2am walk-in books and pays for the night they arrive in), and the
database now guards that night's stock too. Between 06:00 and midnight nothing changes. No rows change.

### What 0023 changes

`migrations/0023_no_minimum_rate.sql`: drops the ₦40,000 minimum room rate (the two triggers from 0007).
A room type costs exactly what the hotel sets; the rate must still be above zero. Bookings keep their
agreed rate. No rows change.

### What 0024 changes

`migrations/0024_preferred_room.sql`: a new nullable column, `reservations.preferred_room_id`, the room asked for
when a booking is started from an empty night on the room calendar. Rooms are still assigned on payment (rule I4);
payment gives this room if it's still free, otherwise the usual choice. A trigger refuses a room of another type.
No existing rows change.

### What 0025 changes

`migrations/0025_till_notes_and_rounds.sql`: two new nullable columns. `pos_order_items.note` (up to 60 characters,
"No ice") and `pos_orders.last_round` (JSON: the lines added at the order's latest save, for the till's "Same
again"). Neither changes an amount; prices come from the menu at the time. No existing rows change.

### What 0026 changes

`migrations/0026_first_day.sql`: a new table, `staff_first_day`, for the "Your first day" ticks on the account page
(one row per staff member and job). No money or bookings involved. No existing rows change.

### What 0027 changes

`migrations/0027_self_check.sql`: a new table, `self_check_state`, used by the self-check in the scheduled job to remember
when each alert was last sent (at most once a day per problem) and when the daily checks last ran. Housekeeping only.
No existing rows change.

### Proof that data is kept

On 24 Nov 2026 a read-only export of the live database was loaded into a local SQLite copy. Both migrations were applied to it with foreign keys on, matching D1. Before and after:

- Row counts were the same for every existing table, including activity_log (166), reservations, payments, guests, staff_profiles, rooms, menu_items, stock_items and stock_moves (8). The only new rows are the 2 in `pos_counters`.
- Stock quantities were the same for every item.
- Every stock movement had the same id, item, change, kind, note, staff and date.
- `PRAGMA foreign_key_check` found no problems, and `PRAGMA integrity_check` returned "ok".
- The 176 database tests pass against these migrations.

### Recovery

D1 Time Travel can restore the database to any minute in the last 30 days.

1. Immediately before applying, record the restore point:
   ```
   npx wrangler d1 time-travel info victoria-hotel-db
   ```
   Write the bookmark down (it's also kept in `backups/README.txt`). The bookmark on 24 Nov 2026 at review time was `00000223-00000002-0000512d-39fdbba2dc4eab7037b6d0e7ee21f981`. Take a fresh one on the day.
2. Apply:
   ```
   npx wrangler d1 migrations apply victoria-hotel-db --remote
   ```
3. Check: `npx wrangler d1 migrations list victoria-hotel-db --remote` should show nothing left to apply.
4. If anything is wrong, restore:
   ```
   npx wrangler d1 time-travel restore victoria-hotel-db --bookmark=<the bookmark from step 1>
   ```
   This puts the whole database back to that moment. Anything written after it (bookings, payments) is lost, so restore quickly, or note what came in after the bookmark first. The Worker still running the old version keeps working with the restored database.

Order: apply the migrations **before** deploying the new app version, because the new version needs them. The current live version keeps working on the migrated database, with one exception: recording an expense for "Restaurant & bar" would be refused, because that department is now split. There are 0 expenses on the live site. Deploy straight after migrating so the gap is short.

## 2. Secrets

### What changed in the code

- The build now removes all secrets from the Worker. OpenNext used to copy every `.env` value into it, including the Clerk, Resend and Paystack secret keys. `pnpm cf:build` now strips them and scans the Worker and browser files. If any secret value or key pattern is found, the build fails. The browser files contain only `NEXT_PUBLIC_*` values.
- So in production, these must be **Cloudflare secrets**, or the site loses them on the next deploy:
  `CLERK_SECRET_KEY`, `RESEND_API_KEY`, `PAYSTACK_SECRET_KEY`, `CRON_SECRET`, `VIEW_AS_SECRET`, `RATE_LIMIT_SALT`, `ALERT_WEBHOOK_URL` (if used).
  The Worker already has `CRON_SECRET`, `PAYSTACK_SECRET_KEY`, `RATE_LIMIT_SALT` and `VIEW_AS_SECRET`. **`CLERK_SECRET_KEY`, `RESEND_API_KEY` and `ALERT_WEBHOOK_URL` are new.**

### Rotation (in your own terminal; never paste keys into chat)

1. **Clerk:** in the production instance, go to API keys and create a new secret key, then run `npx wrangler secret put CLERK_SECRET_KEY`. Revoke the old development secret key in the development instance.
2. **Resend:** go to API Keys, create a key with sending access only, and run `npx wrangler secret put RESEND_API_KEY`. Delete the old key.
3. **Paystack (test):** go to Settings → API Keys & Webhooks and generate new test keys, then run `npx wrangler secret put PAYSTACK_SECRET_KEY`. The live key waits for your approval.
4. **Alerts webhook (if used):** run `npx wrangler secret put ALERT_WEBHOOK_URL`.
5. Put the new development keys in `.env.local` for local work only.
6. Check: `npx wrangler secret list` shows the names (never the values).

## 3. Clerk production settings

In the **production** instance for victorialuxuryhotel.com:

1. **Sign-up:** restricted (invitation only). **Password:** at least 10 characters.
2. **Multi-factor:** turn on **Authenticator application** and **Backup codes**. Leave SMS off.
3. **Sessions → Customize session token:** add
   ```json
   { "totp": "{{user.totp_enabled}}" }
   ```
   With this, the app checks two-step sign-in without calling Clerk on every page. Without it, the app still works, but it asks Clerk on every request for these four roles. If Clerk won't accept this line, skip this step.
4. Use the production publishable key in `.env.production.local` as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. This is a public value and is built into the pages.

## 4. Two-step sign-in (Owner, General Manager, Hotel Manager, Finance)

- After the password, these roles must enter a code from an authenticator app. A backup code works if the phone is lost.
- Until they set one up, every page and action sends them to **Two-step sign-in**. The page walks them through adding the app. If they added the app but this session didn't use it, it asks them to sign in again.
- Front desk and restaurant & bar staff are not affected.
- **On hold for testing (decided by Tobi, 25 Nov).** It is enforced only when the Worker has `TWO_STEP_ENFORCED=1` (a plain variable, not a secret). Until then these roles sign in with a password, can still add an app under Manage sign-in, and the owner and general manager see a reminder on the Dashboard.
- **Before go-live:** turn on authenticator apps and backup codes in the Clerk production instance (section 3), then set `TWO_STEP_ENFORCED=1` in the Cloudflare dashboard (or `wrangler.jsonc` vars) and deploy. Check: the reminder is gone and a finance account is asked for its code.
- On a developer's own machine, `TWO_STEP_OPTIONAL=1` (localhost site URL only) still skips it.

## 5. Removing a staff member's access

- **Remove access** sets the account inactive. Every page and every action checks that on each request, so the next click is refused, even in a browser that's already signed in. The same step bans the user in Clerk, which ends all their Clerk sessions.
- If they never signed in, their invitation is cancelled instead.
- **Restore access** lifts the ban. For someone who never signed in, use **Send the invitation again** (the old link stops working).
- Role changes take effect on their next click.

## 6. Roles: what changed

- **Hotel Manager** (new): runs the hotel side. That covers bookings, rooms, rates, room types, booking rules, hall bookings, holding a room longer, and hotel-only reports and activity. Their reports show room income only. They can't see restaurant & bar sales, other departments' income, or staff management.
- **Corrections, refunds and free upgrades:** only the General Manager or the Owner.
- **Finance:** read-only. They can view, filter and download, but can't record, correct, cancel, hold or resolve anything. Action buttons are hidden from them, and the server refuses the actions anyway.
- **No manager can confirm a booking without full payment.** The leftover "Confirm anyway" buttons are gone.

## 7. Waiting for the hotel's confirmation

These are deliberately **not final** in the app:

- **No-show:** the booking closes and the room is released. The payment is neither kept nor refunded automatically; the booking is flagged for the General Manager to decide. The guest-facing policy no longer says a no-show forfeits the booking.
- **Late cancellation:** the 24-hour window is a setting (Booking rules). The share charged inside the window (`late_cancel_fee_pct`) is also a setting. Any refund is flagged for the General Manager, never paid automatically. Confirm the percentage with management before treating it as final.

## Go-live record (26 Nov 2026)

- Time Travel bookmark before the migrations, 16:32 UTC: `000003d8-00000000-0000512f-76939b9dbf2eaf0541e7add39142c7f8`.
  To undo the migrations: `npx wrangler d1 time-travel restore victoria-hotel-db --bookmark=000003d8-00000000-0000512f-76939b9dbf2eaf0541e7add39142c7f8`
  (and redeploy the previous Worker version, `17869f3d-54ed-42e0-963b-e9e3ea8fd655`).
- Migrations 0012–0026 applied to the live database (checksums of 0012 and 0013 matched section 1). Bookings, payments and room types intact.
- Worker version `084478b4-9986-4fac-9af8-ac03e8be7b58` deployed at 100%. Secrets present, no `EMAIL_ALLOWLIST`, two-step on hold (no `TWO_STEP_ENFORCED`).
- Checks: `/api/health` ok; `/`, `/rooms`, `/book`, `/gallery`, `/about` 200; `/app` redirects to sign-in with the live Clerk key; new room rates showing.
- Hotel photos added to the live site (26 Nov, 17:3x UTC): 28 files in the R2 bucket under the app's own keys, and the matching rows (7 page photos, 12 gallery, 9 room type photos with one cover each) plus one activity entry. Worker version `bab7c30e-18c2-47a3-acb4-2bf5d1e2fee2` deployed with the fix that lets stored photos load on Cloudflare (they skip the image optimiser, which can't read R2).
- Still to do: delete the old Clerk secret key (it was exposed); remove the two secrets named after old keys; steps 5–6 below.

## 8. Cutover order (after you've reviewed all of the above)

1. Rotate keys and set the Cloudflare secrets (section 2).
2. Set up the Clerk production instance (section 3). Two-step sign-in stays on hold until you set `TWO_STEP_ENFORCED=1` (section 4); do that before go-live.
3. Record the Time Travel bookmark, then apply 0012 to 0027 (section 1).
4. Build (`pnpm cf:build`; it must report no secrets), upload, compare `wrangler versions view` secrets, remove `EMAIL_ALLOWLIST` if inherited, and deploy.
5. In the app: deactivate the 3 demo staff (they're linked to development Clerk users). Create the first owner with `scripts/create-owner.mts`. Sign in and set up the authenticator app. Then invite the real staff.
6. Remove the demo data from the live site: `npx wrangler d1 execute victoria-hotel-db --remote --file db/demo-live-undo.sql` (switches off the demo extras, the WELCOME10 promo code, demo menu and stock items, and clears the demo room descriptions). Check it first: it only switches things off, it deletes nothing.
7. Run the checks in `docs/deployment-cloudflare.md` → "Checks after each deploy".

## Release 2026-11-27: DevOps, guest website v3, finance access

- Includes: self-check alerts and heartbeat, robots on staging, migration 0027, and contributor PRs #4–#7
  (Windows test/build fixes, cron route kept out of the build, finance read-only booking page, guest website v3).
- Staging first: version `5a647cbc-dd5b-493a-899e-a9fc8cd50d51`, smoke test passed.
- Production database restore point (before 0027): `00000472-00000000-00005130-22d23cd14b6c082df2ad3730285741b5`.
- Previous live version: `bab7c30e-18c2-47a3-acb4-2bf5d1e2fee2`. New live version: `53359e80-7972-4d0d-90de-c1e3550feaf3`.
- Smoke test passed; photos, robots.txt and booking rates checked on the live site.

## Release 2026-11-27 (2): screen help by role

- Every staff page was opened as each of the seven roles: no errors, and no links to a page the role can't open.
  The only gap: Confirm payments, Stock and Daily closing showed finance and the general manager help for a job
  they have no button for. Fixed with a view-only version of that help (no database change).
- Staging `2639c2cf-9894-4f82-8280-c27b62f8375f`, smoke test passed.
- Previous live version: `53359e80-7972-4d0d-90de-c1e3550feaf3`. New live version: `e0129ea1-d506-4cb6-9564-7d011d86c194`. Smoke test passed.

## 0028_card_photos

- **What:** the home page's On site cards become Pool, Lounge, Restaurant and Club (client, 2026-11-27). Adds the
  Lounge and Club photo places; Pool, Lounge, Restaurant and Club hold up to 4 photos each (trigger
  `site_photos_card_limit`), shown split in one frame. Every other place still holds one.
- **How:** `site_photos` is rebuilt (SQLite can't change a CHECK) with every row copied; indexes and the two audit
  triggers are recreated as in 0004.
- **Existing rows:** unchanged. **Previous Worker:** keeps working; uploading to a card place replaces its photos with
  one, as before.

## Release 2026-11-27 (3): client website changes, GM without technical alerts

- Migration 0028 (On site card places). Restore point before it: `000004e2-00000002-00005130-3c21650b772d6ce409cf150a7493689f`.
- Data (by hand, after 0028): 6 photos copied to the Pool (2nd), Lounge (4) and Club (1) places; Standard and Deluxe
  bedroom photos swapped (covers kept); Apartment rate ₦230,000 → ₦280,000 (bookings already made keep their price).
- Staging `82cfe0ac-7f52-442a-8edf-cf400d1c28dc`. Previous live `e0129ea1-d506-4cb6-9564-7d011d86c194`,
  new live `5b426b23-7b33-4bb5-8e10-dde7cb30ad91`. Smoke test passed; home cards, room photos and rates checked live.

## Release 2026-11-27 (4): each role sees only what it acts on

- Dashboard *Anything wrong?* filtered per role (`AUDIENCE` in `self-check.ts`): finance gets money problems, owner and
  GM also the desk's; the data checks go only to the maintainer's alert channel. Two-step testing banner removed.
- No database change. Staging `24751070-47b4-46bd-b7ec-a10dbe609d2c`. Previous live `5b426b23-7b33-4bb5-8e10-dde7cb30ad91`,
  new live `7063df50-a51c-46fe-91dd-23c192dce6e5`. Smoke test passed.

## 0029_stations_pins

- **What:** staff sign-in by name and PIN on a shared station (FUNCTIONALITY.md section 1; agreement, Schedule A).
  New tables `stations`, `staff_sessions` and `pin_attempts`; `staff_profiles.pin_hash` and `pin_must_change`;
  `hotel_settings.idle_lock_till_minutes` (5) and `idle_lock_desk_minutes` (10).
- **Rules in the database:** deactivating someone ends their sessions; revoking a station ends every session on it;
  a station's token and type never change, a revoked station stays revoked, an ended session never restarts; none of
  these rows can be deleted.
- **Secrets:** `PIN_PEPPER` (random, set with `wrangler secret put PIN_PEPPER`) is mixed into every PIN hash. Set it
  before any PIN is created; changing it later makes every PIN invalid (the owner then resets them).
- **Existing rows:** unchanged; nobody has a PIN until the owner sets one. **Previous Worker:** unaffected.

## Step 1a: sign-in by name and PIN (S1, S2, S3)

- The owner or GM sets a computer up as a station in *This station* (desk, bar, restaurant or office). Their own
  Clerk sign-in on it then ends. Staff whose role fits the station tap their name and enter their PIN; the session
  carries their name on everything they do.
- Lock (button or idle: 5 minutes on tills, 10 at the desk) ends the session on the server and shows the name grid
  over the page, so an open order stays. The next person to sign in carries on with it under their own name.
- Only the owner sets or resets PINs (Staff & access → the person → PIN). The person chooses their own at their
  first sign-in. 5 wrong PINs lock that person on that station for 15 minutes; a station pauses after 15 wrong PINs
  in 15 minutes. Lockouts and revoked stations appear in the owner's and GM's *Anything wrong?*.
- Owner, GM and finance keep signing in with Clerk on their own devices; that idle lock is unchanged.
- New permissions (section 14): `pos.void.approve`, `refunds.request`, `stations.manage`, `paylinks.create`,
  `bills.manage`.

## 0030_payment_details

- **What:** payments at the desk and the till (FUNCTIONALITY.md sections 0 and 2). `payments` and `pos_orders` get
  `sender_name`, `slip_last4`, `terminal` and `seen_in_bank_app`; `hotel_settings` gets `bank_name`,
  `bank_account_number`, `bank_account_name` (empty = placeholders) and `terminals` (JSON list, default
  "Front desk terminal", "Bar terminal"). New table `payment_issues` for "declined but the guest was debited".
- **Rules in the database (new rows only):** a transfer needs the reference or the sender's name and the bank-app
  tick; POS needs 4 slip digits and a terminal (desk: `payments_complete_insert` replaced, `payments_pos_slip`
  dropped; till: `pos_orders_payment_reference` replaced). `payment_checks_not_own`: nobody confirms a payment they
  recorded (error `payment_check_own_payment`). A payment issue is closed once, never by its reporter, never deleted.
- **Changed on purpose:** a repeated desk transfer reference is no longer refused by the database; the screens warn
  and ask "Record anyway" (section 2, duplicate guard). Paystack references stay unique.
- **Existing rows:** unchanged. **Previous Worker:** a POS payment from the old screens has no slip column or
  terminal and would be refused, so deploy the Worker straight after the migration.

## Step 1b: payments at the desk (X4, X5) and the till (X6, X7)

- Cash, Transfer or POS / card. Transfer: reference or sender's name, the hotel's bank details (placeholders until
  set in Booking rules → Payment details), and "I've seen ₦X arrive in the hotel's bank app". POS: last 4 slip digits
  and the terminal. Every payment records who took it and gets a numbered receipt.
- **Part payments at the desk** (decided 28 Nov): any payment confirms an unpaid booking so the room isn't released
  with money taken; the rest shows as owed; check-in still needs it paid or a manager's override. Overpaying is
  blocked (cash: record what's owed and give change). A change waiting for payment is still paid in one go.
- "Declined but debited" records nothing and puts the item under Payments to confirm → *Check with the bank* for the
  GM and owner, who close it with the receipt of the payment once the money arrives, or with what the bank said.
- Payments to confirm: your own payment shows "another manager or the owner confirms it".
- Shared staff components restyled to design R1 (Inter, filled navy primary button, 60/44/36px sizes, badges,
  Segmented/Tabs/Chip/KPI tile, ₦ money field). The serif stays on the wordmark only.

## 0031_void_approval

- **What:** `pos_orders.void_approved_by`, `void_reason_code` (rung up wrongly, customer changed mind, item
  unavailable, other) and `void_cash_returned`. Trigger `pos_orders_void_approved`: a new void needs an active
  restaurant & bar manager, GM or owner who isn't the seller, a reason code, and for cash the cash-returned tick
  (error `void_needs_manager`). `pos_orders_payment_frozen`: 0030's payment details can't change once an order is
  paid. **Existing rows:** old voids unchanged. **Previous Worker:** its void (manager only, free-text reason) is
  refused by the new trigger, so deploy the Worker with the migration.

## Step 1c: void with a manager PIN at the counter (X9)

- Any salesperson can start a void from Orders & receipts → the sale → Void sale: reason, note, "cash returned".
  On a station a manager who didn't make the sale picks their name and enters their PIN there; that doesn't change who
  is signed in. Both names go in the log and on the order. Off a station the signed-in manager approves.
- 3 wrong manager PINs refuse the void; the manager sees it in a banner at their next sign-in, and the owner and GM
  in *Anything wrong?*. Stock comes back; the closing's expected cash drops (only paid sales count).

## 0032_front_desk

- **What:** `hotel_settings.walkin_hold_hours` (6); `guest_registrations` (one card per stay; `id_last4` is exactly 4
  letters or digits, never the full number); `reservations.left_owing_by/at/reason`; `refund_requests` (decided
  once, never by the requester, never deleted). Rule I3 (`reservations_paid_before_check_in_out`) is recreated with
  one exception: a check-out a manager leaves owing (same update). **Existing rows:** unchanged. **Previous
  Worker:** unaffected (it never sets the new columns).

## Step 1d: walk-in (X1), check-in with a registration card (X2), check-out (X3)

- **Walk-in** (Today → Walk-in): phone lookup (returning guests fill in), tonight's free room types and ready rooms,
  the registration card, then *Take ₦X and check in*: guest, booking, payment and receipt, room, check-in and card in
  one database write; if anything fails nothing is created, and a room taken by another desk at the same moment gets
  "Room 103 was just taken". *Save without paying* holds the room type for 6 hours (setting `walkin_hold_hours`).
  Phones are stored as +234…
- **Check-in** opens a drawer with the registration card (ID type, ID number, home address, coming from,
  nationality, purpose, house-rules tick), all required. Only the last 4 characters of the ID leave the screen and
  are stored; a returning guest's last card is offered. *Print registration card* prints an A5 card with a
  signature line. Still blocked while money is owed (existing rule I3).
- **Check-out** drawer: charges, paid, balance; *Key returned* (required); the room goes to cleaning; send the receipt
  by Print, Email (opens the staff member's mail app) or WhatsApp (a wa.me link; the server sends nothing). A balance
  must be paid, or a manager with override leaves it owing with a reason. A guest in credit gets *Ask for a refund*
  (limit: paid less the nights used); the GM or owner decides in Approvals (next step); nothing is paid at the desk.

## Step 1e: the till restyled (R2, R3) and the calculator (X8)

- Dark till bar: Victoria, Restaurant | Bar, business day, my sales, Orders, Close my day, who's signed in, Lock (gold,
  on a station). Open orders are a row of chips above the menu (a name tab shows amber); Find an item… with
  Calculator; categories are tabs; items are 4 to a row with price and stock left; best sellers come first on All.
- Order panel: lines, Total, *Table or name* is a dropdown (Bar counter, Table 1–12, Type a name…), then the one
  primary button *Take payment · ₦X* and *Keep order open*; *Cancel this order* (with a reason) when an open order is
  open. Payment (R3): *Take payment · Table 4*, the amount, ← Back to order, Cash | Transfer | POS / card, and
  *Confirm ₦X paid* with "Prints the receipt and opens the cash drawer".
- Calculator: + − × ÷ and C on screen only; it saves nothing and sends nothing (no eval; × and ÷ first).

## Step 1f (part 1): Today (R4) and the shared look

- Today: title, business day, *Find a booking*, Walk-in and the one primary *New booking*; chips for Overdue,
  Arriving, Leaving and To clean; groups with a count and Hide/Show (Overdue, Needs you now, Arriving today, Leaving
  today, In house); each row has initials, "Name · Room", what's happening and the next action. Right column: *Free
  tonight* per room type and *Rooms to clean* with the room numbers.
- Every staff screen picks up the R1 components from step 1b (Inter, filled primary buttons, badges, fields). The
  screen-by-screen layouts for R101–R109, R201–R205 and R301–R305 follow after go-live, most-used first.

## Release 2026-11-28: stations and PINs, payments, void approval, front desk, till and Today

- Migrations 0029–0032. Restore point before them: `00000505-00000000-00005131-ca96121db207b8096785ff354b1864d1`.
- Secret `PIN_PEPPER` set on staging and live (random, never displayed).
- Staging `cf271798-6c83-4f75-8d39-a6269d7ea85f`. Previous live `10fffa0a-3ad4-4fc4-91c9-7d3aed18569b` (the 27 Nov code
  `7063df50` plus the new secret), new live `88491cb0-fba2-423a-9a24-9edf21f2e092`. Smoke test passed on both; a forged
  station cookie is sent to sign-in.
- Rollback: `wrangler versions deploy 10fffa0a-3ad4-4fc4-91c9-7d3aed18569b@100%`. The migrations stay (forward-only);
  the old code ignores the new tables, but its POS payments and voids are refused by the new rules (see 0030/0031).

## 0033_step_two

- **What:** `refund_requests.source` (desk, no_show); `reservations.owing_decided_by/at`, `owing_decision` (agreed,
  chase), `owing_decision_note`; `stock_moves.supplier`, `cost_kobo`; `bills` and `bill_counter` (B-0001…);
  `pay_links` (random code, booking or bill, expiry). Bills and pay links can't be deleted or changed once issued
  (cancel and reissue). **Existing rows:** unchanged. **Previous Worker:** unaffected.

## Step 2: Approvals (X10)

- *Approvals* (GM and owner, `payments.approve`): Waiting · N | Approved | Declined. Refunds asked for at the desk,
  a no-show's unused nights (marking a no-show now puts everything after the first night forward), changes waiting
  for payment, and guests let go owing at check-out. *Review* opens the facts (paid, used, policy) with the amount,
  how it's paid back and a required reason.
- A refund can't be more than what was paid less what was used; the requester can't approve their own. Approving
  writes a refund payment; a refund by transfer appears under Payments to confirm for the other manager. Card bookings
  are refunded by transfer until Paystack refunds are built (step 3).

## Step 2: payment links (X14), the guest's pay page (M14), waiting for a transfer (G12)

- Booking page → *Send a payment link* (front desk and up, `paylinks.create`): makes `/pay/<random code>` for what's
  owed, with a ready message; *Send on WhatsApp* (wa.me), *Send by email* (the staff member's mail app), *Copy link*.
  The server sends nothing. A new link replaces the old one. It ends with the hold for an unpaid booking, after 3 days
  for a part-paid one, or as soon as the booking is paid.
- `/pay/<code>`: the booking, what's owed, the hold time, and *Pay ₦X* through Paystack (same verify and webhook flow).
  A guest without an email gives one first (Paystack needs it). Paid links go to the booking's confirmation.
- Part-paid bookings (a deposit at the desk) can now be paid online too.
- Waiting for your transfer: checks every 10 seconds; "You don't need to pay again"; *Send my booking to WhatsApp*.
- Never release a room with a payment in flight: a hold that ends while an online payment started in the last 2 hours
  is still pending gets 30 minutes more, once, and the booking says why (the desk sees it).
- Company bills (P3) can't be paid by link yet: they're paid at the desk (see the bill step).

## Step 2: company bills (P3)

- *Company bills* (front desk and up, `bills.manage`): choose unpaid bookings, the company, attention and valid-until
  (on or before the first arrival). Numbered B-0001…; lines per room type and extra; the bookings are held until the
  valid-until date, then released by the usual expiry (logged).
- The A4 bill shows bank details from settings (or "Ask the front desk for the account details" while they're empty),
  reference = the bill number, and "This is a bill, not a receipt". *Record payment* splits a payment across the
  bookings in order; each booking gets its own receipt. Bills can't be edited; cancel and make a new one.
- Not yet: paying a bill by online link (bills are paid by transfer or at the desk for now).

## Step 2: owner's phone dashboard (X13)

- *Owner's view* (`/app/owner`, owner only), laid out for a phone and view only: tonight's occupancy, money taken today
  (rooms, bar and restaurant, hall), bar and restaurant today, overdue guests and what they owe, *Anything wrong?*
  (payments to confirm, overdue guests, closings to check, guests in house owing, declined-but-debited, approvals
  waiting, PIN lockouts and revoked stations) and takings for the last 7 days by business date. Refreshes when opened.

## Step 2: sign-in (S1), This station (S3), receipts (P1, P2)

- Staff sign-in: the hotel photo with the wordmark; *Sign in* panel "For managers, and to set up a counter or desk
  computer"; the PIN note for counter staff.
- This station: *This computer* (till opens on, receipt printer, auto-print, dark till) and *Checks* (browser,
  screen size, full screen, connection, silent printing).
- Bar receipt (80 mm) and the A4 room receipt per the designs: the stay, each line, this payment, balance.

## Step 1f/2: the guest website and its phone layout

- Shared: header with the wordmark ("Suites and Apartment · Akure"), page links with the current one underlined,
  *My booking* or the signed-in guest's menu (D4: name, email, Your bookings, Sign out), *Book now*; phone header with
  *Book* and the menu (M3); navy footer (G1, M12). Buttons, fields and badges on the guest site are now the R1 ones
  (Inter, 44px, 8px corners). Booking steps show the site header and no footer.
- Search (G1, G2, M1, D4, D5): Arrive · Leave · Guests · *See rooms*; guests are adults and children (they still go
  to /book as one guest count); on a phone, Dates and Guests open bottom sheets with a month calendar.
- Home (G1, M1): photo hero with the search, room cards, the client's four On site cards with their split photos
  (27 Nov, kept), *Comfort, care and everything on site* with eight tiles. The location/map block moved to Contact.
- Rooms (G2, M4), room page (G3, M5): price box with dates, guests, the price for the nights and *Book this room*;
  *Choose dates* on a phone opens the dates sheet. "About 30 m²" and "Breakfast available" aren't shown: we have no
  such data, so the chips are Sleeps N and the room type's own amenities.
- Booking (G4–G8, M2, M6–M9): steps Room · Your details · Pay · Confirmed; choose a room then *Continue*, with a
  *Your stay* box; month calendar on a phone. The terms tick stays on Your details (the server needs it there), worded
  as in G6. No *Arriving around* field: special requests already ask for the arrival time.
- Confirmed (G7, M8): *Send to WhatsApp* is a wa.me share link with the reference, the dates and the My booking
  link (never the private booking link); nothing is sent by the server.
- Your bookings (G9, M10, M11): Upcoming and Past tabs, photo, status badge, Pay / receipt / Change dates / Cancel.
  Change dates stays (self-service already exists). Sign-in is still by emailed code, so the button says *Email me a
  code*. The header menu has no *Receipts* item: receipts are on each booking.
- Facilities (G10, M12), Contact (G11, M13; map embed, Good to know kept). Emails (E1): every guest email in the new
  card; the confirmation leads with *Manage your booking*. No hero photo in emails (no fixed public image URL).

## Step 1f/2: restaurant & bar, running the hotel, closings review (X11) and deliveries (X12)

- **Orders & receipts (R201):** one row of filters (receipt number, dates, counter, who, method) that reload the list,
  status chips, and a table with receipt, time, counter, items, sold by, method, status badge, amount and Reprint or
  Open. Downloads moved to the page header. The order page and Void sale are unchanged (heading shows the receipt).
- **Daily closing (R202) and Closings review (X11):** salespeople see Close my day in three columns (steps, cash in the
  drawer with an optional note, a large number pad with 00). The count is still blind and the first count is final.
  Managers and viewers see *Daily closings*: To check, Short this week, Over this week, Not closed (yesterday), and
  every closing of the last 14 days with counter, counted, expected, difference (red short, amber over, green nil),
  their note and status. *Mark checked* needs a note when the cash doesn't match; nobody checks their own closing,
  the owner included (the old owner exception is gone; no test needed it). Not closed = sold on a business date and
  no closing by 10:00 the next day. Weekly totals are worked out from the closings (Monday to today), not stored.
  Marking checked needs `pos.manage`; the GM and finance see the review read-only. A manager who also sells opens
  their own count from *Close my day*.
- **Menu (R203):** Add menu item (drawer), Both / Restaurant / Bar, Find an item, one table with a Today badge
  (Available, Off today, Out of stock, Off the menu) and Uses from stock; Edit opens a drawer with the item and its
  stock links.
- **Stock (R204) and Record a delivery (X12):** table with Low at and an OK / Low / Out badge; Adjust (used, damaged,
  count fix, item settings) and Add stock item open drawers; the low-stock banner holds *Record a delivery*. A
  delivery writes a `received` stock move with the supplier and optional cost (`inventory.manage`) and shows
  "Stock goes from X to Y" before saving; recent movements show "Delivery · supplier". Manual "Received" without a
  supplier is no longer offered in Adjust (the server action still accepts it).
- **Sales reports (R205):** Today / 7 days / This month with Earlier month, Both counters and Export to Excel; KPI
  tiles (sales, average order, voids, cash over/short); By day, By method and By salesperson side by side; the
  other tables and the downloads below.
- **Dashboard (R301):** occupancy tonight, taken today, arrivals and overdue tiles; Anything wrong? with a button to
  where each item is dealt with (it now also lists staff who didn't close yesterday, for the owner and GM); Rooms
  right now; Arriving today as a table. Departments, this month's money and recent bookings stay below.
- **Rates & room types (R302), Reports (R303), Booking rules (R304), Staff & access (R305):** tables and tabs as
  designed. Reports keeps Today / 14 days / This month (the domain has no "this week" or custom dates yet) and shows
  Room-nights sold and Rooms received instead of Average rate and RevPAR: those need room revenue earned per night,
  and dividing money received (which includes advance payments) by nights would mislead. Booking rules adds a
  Payment details tab so that form stays. Staff opens *Invite someone* from the header (`?invite=1`).
- Not done: D3 / D3b (till table dropdown and till account menu) live in `till.tsx`, which someone else owns.

## Step 1f/2: front desk screens (R101–R109) and the staff sidebar

- Shared: the page header is the white bar from the designs (22/700 title, one grey line, actions at the right);
  tables use sentence-case grey headings on hairlines; `Section` (card.tsx) is the white card with a heading and a
  count; guest initials are one pale-navy tone.
- Booking page (R102): "VL-XXXX · Guest" with the status badge and dates; Stay (arrive/leave with the hotel's times,
  nights, room, guests, booked), Bill (room nights, extras or discount, each payment as a minus line with its receipt
  and *Correct this payment*, Balance in green or amber) and History as When/What/Who. Right column: *Next step* with
  the one primary button (Take payment, Assign a room, Check in or Check out, from the same rule as before), Change
  dates, Move room, Print bill, No-show, then *Cancel booking* in the danger style; the Guest card below. The change
  forms fold under "Change dates or room" until one of those buttons opens them. Phones keep the bottom bar.
- Bookings (R101): tabs with counts on the page (the existing Upcoming / In house / Awaiting payment / Needs
  attention / All, kept because each is its own query), search, *Any source* and *Any status* dropdowns (D2: a tick
  on the chosen one and Clear; choosing filters at once), then a *Bookings* card with a count and the table
  Reference, Guest, Source, Dates, Room, Status, Total. The status says what the desk needs: Awaiting payment,
  Owes ₦X, Paid, Checked in, Overdue, Checked out, Cancelled (display only). One status at a time, as before.
- New shared `Menu` (src/components/ui/menu.tsx) for the D1/D2 dropdowns.
- Payments (R107): tiles for Taken today, Cash in the drawer, To confirm (count and amount, opens Payments to
  confirm for those who can) and Refunds due; Today | Mine for the front desk (managers keep the list of every
  payment, paged); Cash / Transfer / POS / Online chips that narrow the list on screen; then Time, Receipt, From,
  Method ("Transfer · ref", "POS · slip 4417", "Card online"), Status (Paid, To confirm, Correction) and Amount.
  *Record a payment* opens the existing page (which asks for the booking first). Two read-only additions in
  `payment-list.ts`: a to-confirm flag per payment and the to-confirm / refunds-due totals (tests added).
- Payments to confirm (R108): the "check in the bank app, never on the customer's phone" note; *Check with the bank*
  kept as its own card with a count; tabs *To confirm · N*, *Matched*, *Not found* (the last two are new read-only
  lists of past checks with who checked and when, `checkedPayments`, test added); the table Taken, Method,
  Reference, Taken by, For, Amount with *Not found* then *Matches* at the row's end. The person who recorded a
  payment still sees "You recorded this, so another manager or the owner confirms it." instead of the buttons.
- Rooms (R105): *Room number* in the header jumps to that room; chips *All · N*, *Ready · N*, *To clean · N*,
  *Occupied · N*, *Out of order · N* (links, as before); rooms by floor as tiles with a coloured top edge, the number,
  room type, a state badge, who is in it and when they leave (red when overdue), and on the tile itself *Mark clean*
  for a room to clean or *Back in use* for one out of order. Tapping a room still opens all its actions; their
  wording now matches (Mark clean, Back in use, Mark out of order in the danger style). Arriving is violet.
- Booking side panel (R104): white 400px panel with the reference, guest and status (and phone); the stay and money
  as facts (Arrive, Leave, Room, Source, Total, Paid, Owes, Hold ends); "Owes ₦X. The room is only held until 18:00"
  while a hold runs; overdue, attention and notes as coloured notes; Extend stay and Change room kept; at the foot
  the one large next action (same rule as before), then *Open booking* and *Change dates*. Initials stay beside the
  name (the e2e suite looks for them).
- Calendar (R103): "Every room, night by night" with the one primary *New booking*; *7 nights | 14 nights* (the same
  14-night query; the week view shows the first 7), *← Earlier*, *Today*, *Later →* moving by the nights shown;
  a white grid with ROOM and day columns (today highlighted), the room number in bold with its type, bars in the R1
  colours (Booked navy, In house green, Awaiting payment amber, Overdue red) and the legend under the grid with "Tap
  an empty night to book it". The free-per-type row stays: it is how the desk sees a full night at a glance.
- Guests (R106): "Contact details and stay history"; search; a *Guests* card with Guest (initials, name, email),
  Phone, Stays, Last stay, Total paid and an *Open* button per row. The design's "Most recent first" sort dropdown is
  not added: the list has one order on the server and a sort would be a query change. The guest page uses the same
  white cards, and its bookings card is called *Stays* with a count.
- Hall bookings (R109): an *Upcoming* card with a count and the table When, Event, Booked by, Price, Status (Paid,
  Owes ₦X, Awaiting payment, Enquiry, Cancelled) and, at the row's end, *Take payment* (opens the same payment form
  under the row) or *Open* (the invoice), with Invoice and *Cancel booking* in a ⋯ menu. *New hall booking* is a
  four-column form (Event, Booked by, Date, Guests / From, To, Price with ₦ inside, Phone / Email, Notes) with the
  rule line and *Save hall booking* at the right. Notes is now a one-line field.
- Staff sidebar (D1): navy #0b1f5c, the "Victoria Luxury" wordmark with MANAGEMENT in gold, group headings, plain
  text links (no icons) with the current page in a lighter band; global search and the business day stay. At the
  foot, one account button (initials, name, role) opens the account menu: name and role (and "signed in 09:53" on a
  station), Manage sign-in (personal sign-in only), *This station*, then on a station *Lock screen* and *Switch user*
  (both lock the screen; the next person taps their name), or *Sign out* in red with a personal sign-in. The owner's
  *View as front desk* is in the same menu. The design's "Ctrl L" hint is left out: there is no such shortcut.

## Staging 2026-11-28 (2): step 2 and every screen

- Migration 0033 applied to staging. Staging `592208ea-8e18-49f6-8474-a22467a1b834`; smoke test passed.
- Not yet live. Before live: restore point, apply 0033, upload, deploy, smoke test (procedure in section 4).

## Release 2026-11-28 (2): step 2 and every screen in the new design

- Migration 0033. Restore point before it: `00000544-00000000-00005131-81264884689ef8e976f5168f9c60e28e`.
- Staging `592208ea-8e18-49f6-8474-a22467a1b834`. Previous live `88491cb0-fba2-423a-9a24-9edf21f2e092`, new live
  `557ce088-7910-4b61-bae4-0a2e7b202bd1`. Smoke test passed. Rollback: deploy `88491cb0` (0033 stays; the old code
  ignores its new tables and columns).

## 0034_gaps

- `room_categories.size_sqm` (optional), `reservations.arrival_time` (optional HH:MM), `pay_links.paystack_reference`
  (unique when set). **Existing rows:** unchanged. **Previous Worker:** unaffected.

## Gaps closed: till dropdowns (D3, D3b) and company bills paid online

- Till: *Table or name* lists the tables with "Open · ₦X" where a table has an open order, and *Type a name…*; the
  name in the till bar opens the till menu (name, counter and since when, Lock, Close my day, Orders & receipts,
  Switch user).
- Company bill → *Make a payment link*: one Paystack charge for what's owed on the bill (the payer gives an email),
  split into a payment per booking when it succeeds, each with its own receipt. The printed bill shows the link.
  The scheduled check asks Paystack about the charge once; a charge that doesn't match the bill is flagged on each
  booking for a person to check.

## The staff app on its own address: app.victorialuxuryhotel.com

- `wrangler.jsonc` (live only): custom domain `app.victorialuxuryhotel.com` and `APP_HOST`. Cloudflare creates the
  DNS record and certificate on deploy (the zone is on Cloudflare).
- `src/proxy.ts`: on victorialuxuryhotel.com and www., `/app`, `/login`, `/station`, `/two-step`, `/auth` move to the
  app address (308, same path and query); the app address's `/` opens `/app`. Guest pages, `/pay`, `/api` (Paystack
  callback and webhook), `/media` and the scheduled job are unchanged on both. Off on localhost, staging, workers.dev.
- Staff invitations link to the app address.
- **After the first deploy:** sign in at app.victorialuxuryhotel.com. Clerk's production instance covers subdomains
  of victorialuxuryhotel.com; if Clerk refuses the address, add it under Clerk → Domains / allowed origins. Stations set
  up on the old address need setting up again (their cookie belongs to the old address).

## Step 1f/2: staff screen gaps (Reports, Bookings, Guests, Ctrl L)

- Reports (R303): the period adds *This week* (Monday to today, hotel date) and *Pick dates* (from and to, at most 92
  days, ending today at the latest; checked on the server, with the reason shown when refused). Picked dates travel
  as one `range` (`2026-11-02_2026-11-20`), so tabs, Export to Excel and the income CSV keep them. New tiles
  *Average rate* (ADR) and *RevPAR*, on Money and Occupancy, from nights stayed: each confirmed, checked-in or
  checked-out booking's booked nightly rate × its nights inside the period (early check-outs end as occupancy counts
  them), less that share of its discount; ADR ÷ room-nights sold, RevPAR ÷ (rooms in service × nights). Money
  received stays its own tile, now labelled *Money received*; the old *Rooms received* tile is gone (rooms money
  received is still in By department). DB tests cover a booking over each edge, a discount and an early check-out.
- Bookings (R101): *Past* (checked out or no-show) and *Cancelled* (cancelled or expired) tabs with counts, newest
  first, beside the existing tabs. The status filter (D2) takes several statuses (`status=confirmed,checked_in`);
  ticking keeps the menu open and the list updates when it closes. Unknown statuses are dropped on the server.
- Guests (R106): a sort menu in the card header, *Most recent first* (last stay, or the day added; the default) or
  *Name A–Z*; kept in the address with the search and pages.
- Ctrl L: the design (D1) shows it on *Lock screen* in the account menu, not on booking search. On a shared station
  Ctrl L now locks the screen (keeps the person signed in) and the menu shows "Ctrl L ·" on keyboard computers; with
  a personal sign-in Ctrl L is left to the browser, as there is no lock screen there.

## Release 2026-11-28 (3): gaps, staff app address, staff screen gaps

- **Staging:** 0034 applied (12:58 UTC), version `b0e22a24-7bd8-4e65-b1d6-4c00c632e0c6` (15:27 UTC). Smoke test passed
  (re-checked 21:50 UTC).
- **Live, half done by the GitHub *Production* job:** 0034 applied to the live database at 15:29 UTC, version
  `25a2e83d-51ab-4d51-b1fa-1f2e458df54d` uploaded at 15:30 UTC but **never deployed**. Live still runs `557ce088`, which
  works on the migrated database (0034 only adds optional columns). Smoke test on live passed at 21:50 UTC.
- **Why it stopped:** `app.victorialuxuryhotel.com` doesn't exist yet. `wrangler versions upload` / `versions deploy`
  (what the pipeline uses) never apply route or custom-domain changes; that needs `wrangler triggers deploy`.
  Deploying the new version without the domain would send staff from `/app` and `/login` to an address that doesn't
  answer.
- **Decision (28 Nov, 22:50 Akure):** finish live mid-morning on 29 Nov, when someone can set the stations up again.

### Steps for the morning (live)

```
# 1. Create the app address on the current Worker (old code; on that address it just shows the guest site)
npx wrangler triggers deploy
# 2. Wait for DNS and the certificate
curl -s https://app.victorialuxuryhotel.com/api/health          # until {"ok":true}
# 3. Open https://app.victorialuxuryhotel.com/login in a browser and sign in. If Clerk refuses the address,
#    add it in Clerk → Domains / allowed origins, then try again.
# 4. Build from main with .env.production.local and upload a fresh version (25a2e83d may not match main)
pnpm cf:build                                                    # must say "No secrets in the build output"
npx opennextjs-cloudflare upload                                 # note the Version ID
npx wrangler versions deploy <version>@100% --yes
# 5. Checks
node scripts/smoke.mjs https://victorialuxuryhotel.com live
node scripts/smoke.mjs https://app.victorialuxuryhotel.com live
curl -sI https://victorialuxuryhotel.com/app | grep -i location  # 308 to app.victorialuxuryhotel.com/app
# 6. Set every counter and desk station up again on the new address
```

- No database step: 0034 is already applied (restore point for it is in the GitHub run summary of 28 Nov, 15:29 UTC).
- **Rollback:** `npx wrangler versions deploy 557ce088-7910-4b61-bae4-0a2e7b202bd1@100% --yes`. The app address can
  stay; the old code ignores it.
- **Pipeline fixed:** the *Production* job now runs `wrangler triggers deploy` after `versions deploy`, so domain and
  cron changes in `wrangler.jsonc` reach the live Worker. Staging didn't need it: `opennextjs-cloudflare deploy` is a
  full deploy and applies them.

### Live record (29 Nov 2026, 06:36–07:00 UTC)

- `wrangler triggers deploy` on the live Worker (still `557ce088`): `app.victorialuxuryhotel.com` created as a custom
  domain, alongside the apex, www and the 10-minute schedule. `/api/health` answered on it straight away.
- Clerk: the sign-in page on the app address uses the `pk_live` key, and Clerk's frontend API
  (`clerk.victorialuxuryhotel.com`) accepts requests from the app address (an unknown origin is refused).
- Built from `fa2fa59` (same code as `main` `5459f37`): "No secrets in the build output". New live
  `cd0dee29-00ff-468a-8818-ec2fa55d45d9`, previous `557ce088-7910-4b61-bae4-0a2e7b202bd1`. The stray upload
  `25a2e83d` from the GitHub run was not used. No database step (0034 was already applied).
- Checks: the smoke test passes on the app address, apart from `/`, which sends staff on to `/app` by design.
  On victorialuxuryhotel.com, `/api/health` and every guest page answer 200, and `/app`, `/login`, `/station`
  answer 308 to the app address with the path and query kept. The main domain was checked with curl against
  Cloudflare's resolver, because this Mac's own DNS failed to look up the apex (public DNS was fine).
- **Rollback:** `npx wrangler versions deploy 557ce088-7910-4b61-bae4-0a2e7b202bd1@100% --yes`.
- **Still to do:** sign in once at app.victorialuxuryhotel.com, and set every counter and desk station up again
  there.

## Release 2026-11-30: the hotel logo

- The full logo (`public/brand/logo-full.png`: the V with "Victoria Luxury · Hotel and Apartment") replaces the typed
  "Victoria Luxury" everywhere: website header and footer, staff sidebar (MANAGEMENT under it), till bar, sign-in,
  station, invite and two-step screens, owner's view, guest emails, desk receipts and bills, the A4 room receipt,
  company bill, hall invoice, 80 mm bar receipt and registration card. On navy it sits on a white tile. The website
  header's "SUITES AND APARTMENT · AKURE" line is gone (the logo says "Hotel and Apartment").
- Emails load `<site>/brand/logo-full.png` with "Victoria Luxury" as alt text, so the name still shows with images off.
- Code `cf14842` (on top of `36eae66`, the V mark only; its upload `2c3167f2` was never deployed). No migrations.
- Built by hand ("No secrets in the build output"). Previous live `cd0dee29-00ff-468a-8818-ec2fa55d45d9`, new live
  `e3d09146-013d-4ab3-ba38-6451d60c3697` (30 Nov, about 17:35 Akure).
- Checks: smoke test on app.victorialuxuryhotel.com passes (bar `/`, which sends staff to `/app` by design); guest
  pages and `/api/health` 200 on victorialuxuryhotel.com; `/app` 308 to the app address; the logo loads through the
  image optimiser on both addresses. Header, footer, sidebar, till, sign-in, A4 receipt and the confirmation email
  checked on screen locally; the bar receipt, company bill, hall invoice, registration card and station screen were
  not printed or viewed.
- **Rollback:** `npx wrangler versions deploy cd0dee29-00ff-468a-8818-ec2fa55d45d9@100% --yes`.
- In the website header (52–62 px) and the till bar (44 px) the logo's lettering is very small; the V mark alone
  (`<Logo variant="mark" />`) is the fallback if that reads badly on the real screens.

## Paystack live (1 Dec 2026)

- The hotel's Paystack account is approved. The live secret key was set on the live Worker with
  `wrangler secret put PAYSTACK_SECRET_KEY` (09:16 UTC); Cloudflare rolled out version
  `28e6bf16-eac5-4a08-9be7-8b0cde43d531` (same code as `e3d09146`, new secret). Staging keeps its test key.
- With an `sk_live_` key the app always calls the real Paystack API (`PAYSTACK_BASE_URL` is ignored).
- Checks after the change: `/api/health`, `/` and `/book` 200; smoke test passes on the app address; the webhook
  refuses an unsigned request (401).
- **Exposed keys, still open:** two Worker secrets are *named* after keys: `sk_live_C6Ej…` (a live Paystack secret
  key) and `re_Z496…` (a Resend API key). Names aren't hidden, so both keys count as exposed. To do: roll the Paystack
  live key and set the new one (`wrangler secret put PAYSTACK_SECRET_KEY --env=""`); roll the Resend key the same way;
  then `wrangler secret delete "<name>" --env=""` for both. If `sk_live_C6Ej…` is the key set today, payments keep
  working only until it's rolled, so set the new key straight after rolling.
- **Still to confirm:** the live webhook URL in Paystack (`https://victorialuxuryhotel.com/api/webhooks/paystack`),
  and one small real payment end to end (Paystack dashboard, booking paid, receipt, email), refunded in the dashboard.
