# Apartment lease vs invoice dates

**Purpose:** Explain how residential (apartment) leases create rent periods and invoices, and why the **lease start date** often looks different from the **date on the invoice**.

**Verdict:** For a correctly entered lease, the system **is in sync**. The mismatch staff notice is usually **comparing two different date fields** (lease commencement vs invoice issue date / billing month), not a broken link between lease and invoice. Wrong or ambiguous lease entry can still produce the wrong first month.

---

## 1. What “in sync” means in this product

| Field | Meaning | Where you see it |
|-------|---------|------------------|
| **Lease commencement (`leaseStart`)** | Day the tenancy starts | Apartments form, tenant list, statement header (“Lease commencement …”) |
| **Billing period (`MonthlyPayment.month`)** | Rent month as `YYYY-MM` (e.g. `2025-03`) | Payment schedule rows, invoice/receipt **Period** line |
| **Due date** | Day rent is due that month (normally the same **day-of-month** as `leaseStart`) | Schedule “Due” column; optional “Due date” on PDF |
| **Invoice / receipt date** | When the PDF was issued, or the **payment date** if already paid | Top of invoice/receipt PDF (“Invoice date” / “Receipt date”) |

These are **not** the same field. Comparing lease start **day** to invoice **issue date** will almost always look “wrong” even when billing is correct.

---

## 2. How an apartment lease is entered

**UI:** Apartments → Register Tenant (or Edit).

Required:

- Tenant identity (name, phone, ID)
- Apartment unit (`usage = APARTMENT`, status Available)
- **Lease start (commencement)** — date picker (`YYYY-MM-DD`)
- Monthly rent (and optional discount, rent-free months, lease end)

**API:** `POST /tenants` stores:

```text
leaseStart = new Date(leaseStart)   // from the date string the user typed
```

Then immediately runs **`materializeLeaseSchedule`**, which creates `MonthlyPayment` rows for each billable month.

**Source of truth for billing months:** `Tenant.leaseStart`  
Registration time (`createdAt`) is **not** used to pick the first rent month.

---

## 3. How rent months are generated (backend)

Engine: `backend/src/services/leaseSchedule.service.js`  
Timezone for month keys: **`Africa/Nairobi`**.

Rules:

1. **First billable month** = calendar month of `leaseStart` in Nairobi  
   - Example: start `2025-03-15` → first period `2025-03`
2. **Open-ended lease** → periods from that month through the **current** Nairobi month
3. **Lease with end date** → end is **exclusive** for billing  
   - Example: `2025-01-01` → `2026-01-01` = **12** months (Jan–Dec 2025), not 13
4. **Due day** = `rentDueDay` if set, otherwise the **day-of-month** of `leaseStart`  
   - Example: start on the 15th → every month due on the 15th (clamped for short months)
5. **Rent-free months** = first N months from commencement are `RENT_FREE` (`amountDue = 0`), not “paid”
6. **No mid-month pro-rata** — starting on the 15th still creates a **full** obligation for that month

Persisted rows: `MonthlyPayment` with `tenantId`, `month`, `amountDue`, `amountPaid`, `status`.

---

## 4. How invoices / receipts attach to the lease

| Document | Typical trigger | `billingPeriod` | “Invoice/Receipt date” on PDF |
|----------|-----------------|-----------------|-------------------------------|
| **Rent invoice** | Staff print/download for a month | That month (`YYYY-MM` or label like `Mar 2025`) | **Today** (or payment date if provided) — **not** lease start |
| **Rent receipt** | After a payment is recorded | Same month as the payment row | Payment date, else document `createdAt` |

Payment → receipt wiring (`payments` module):

- `billingPeriod: payment.month`
- Amounts taken from that `MonthlyPayment` row

So:

- Lease start **15 Mar 2025**
- First schedule row / invoice **period** → **Mar 2025** (due **15 Mar**)
- If staff print the invoice on **29 Nov 2025**, PDF **Invoice date** → **29 Nov 2025**

That is expected behaviour, not desync.

Statement PDFs additionally print **Lease commencement** from `leaseStart` so staff can check both on one document.

---

## 5. Is the system out of sync, or is the user entering the wrong lease?

### Usually in sync (correct entry)

If staff entered the real move-in / contract start:

- First `MonthlyPayment.month` matches the **month** of `leaseStart` (Nairobi)
- Due dates use that day-of-month
- Invoice **period** matches the schedule month
- Invoice **date** is issue/payment day → **different on purpose**

### User entry mistakes that look like “invoice vs lease mismatch”

| Mistake | What happens |
|---------|----------------|
| Lease start set to **today** (registration day) instead of real commencement | First invoice month = registration month, not contract month |
| Lease start set to **1st of month** when tenant moved mid-month | Due day becomes 1st; period still that month (full rent) |
| Lease start set to **payment / invoice print day** | Schedule and invoices follow that wrong start |
| Lease **end** entered as inclusive last day instead of anniversary exclusive end | Extra or missing month at the end of a 12‑month term |
| Confusing **registeredAt / createdAt** with lease start | UI may show registration elsewhere; billing still uses `leaseStart` |

### Real technical caveats (can cause day shift, not random months)

1. **Date-only strings + browser timezone**  
   Stored UTC midnight (`2025-03-01T00:00:00.000Z`) formatted with the browser’s local zone can show **previous calendar day** outside East Africa. Backend month keys use Nairobi; UI `formatDate` uses the browser zone.
2. **Frontend schedule fallback** (if API schedule fails) uses the browser’s local month/day helpers — can disagree with Nairobi. Prefer the API schedule path.
3. **No pro-rata** — mid-month start still bills the whole commencement month; that can feel “wrong” commercially even though code is consistent.

---

## 6. How to verify one apartment lease quickly

For tenant `T`:

1. Read `leaseStart`, `leaseEnd`, `rentDueDay`, `rentFreeMonths` on `Tenant`.
2. List `MonthlyPayment` where `tenantId = T`, ordered by `month`.
3. Check:
   - First `month` === Nairobi month of `leaseStart`
   - No gaps from start through current month (open-ended) or through exclusive end
   - Unpaid/paid amounts match net rent (except rent-free)
4. Open invoice/receipt PDF:
   - **Period** should match the payment row’s month
   - **Invoice date** may be today / payment day — do **not** expect it to equal `leaseStart`

Example SQL (production DB):

```sql
SELECT t."fullName", t."leaseStart", t."leaseEnd", t."rentDueDay", t."rentFreeMonths",
       p.month, p."amountDue", p."amountPaid", p.status
FROM "Tenant" t
JOIN "MonthlyPayment" p ON p."tenantId" = t.id
WHERE t."deletedAt" IS NULL
  AND t."fullName" ILIKE '%NAME%'
ORDER BY p.month;
```

---

## 7. Staff guidance (short)

1. Enter **contract / move-in commencement** as Lease start — not “today” and not “invoice print day”.
2. Expect the **first rent month** to be that commencement month (full month).
3. On the PDF, trust **Period** for “which rent month”; treat **Invoice date** as “when this paper was issued”.
4. For 12‑month terms, set lease end to the **anniversary date** (exclusive), e.g. start `2025-01-01`, end `2026-01-01`.
5. Use Statements to see commencement + ledger together if something looks off.

---

## 8. Code map

| Concern | Location |
|---------|----------|
| Create apartment lease + first schedule | `backend/src/modules/tenants/routes.js` |
| Month keys, due days, exclusive end | `backend/src/services/leaseSchedule.service.js` |
| Upsert `MonthlyPayment` rows | `backend/src/services/rentReceipt.service.js` → `materializeLeaseSchedule` |
| Payment → receipt `billingPeriod` | `backend/src/modules/payments/routes.js` |
| PDF invoice/receipt dates | `backend/src/utils/financePdf.js` |
| Apartments UI date fields | `frontend/src/pages/apartments/Apartments.jsx` |
| Schedule / print UI | `frontend/src/components/rentals/PaymentCalendar.jsx` |
| Date string mapping | `frontend/src/utils/labels.js` → `isoDate` (slice `YYYY-MM-DD`) |

---

## 9. Known issue: lease start edited after schedule created

If staff create a lease with start **1 Jun**, the system creates a June rent row. If they later edit commencement to **1 Jul**, older code left the unpaid June row in place. The statement then showed **Lease commencement 1 Jul** while still listing **Jun** rent.

**Fix (current code):**

- Lease create/update stores commencement with **date-only** parsing (`YYYY-MM-DD` → noon UTC).
- `materializeLeaseSchedule` → `pruneObsoleteUnpaidPayments` removes unpaid months outside the current lease window after a terms change.
- Unpaid obsolete `MONTHLY_INVOICE` docs for those months are voided with the charge; **receipts / paid docs / paid rent rows are never removed**.
- Opening a statement rematerializes the schedule, so orphan unpaid months are cleaned safely.
- Frontend `formatDate` / `isoDate` use the Nairobi calendar day so the displayed commencement matches the entered date.

**Production cleanup (SAHAWAT TRAVEL AGENCY / Office27A):** obsolete unpaid `2026-06` rent (`KES 40,000`) and unpaid invoice `INV-2026-00018` removed after verifying `amountPaid = 0`, no allocations, and lease start `2026-07-01`. Remaining Jul–Nov paid periods kept; outstanding `0.00`.

Example requiring manual review only when money was collected on a pre-start month (paid rows are kept on purpose).

---

## 10. Conclusion

- Lease entry and invoice **billing periods are designed to stay in sync** via `leaseStart` → `MonthlyPayment.month` → document `billingPeriod`.
- Seeing a different **invoice date** than **lease start** is normal.
- If the **wrong month** appears on the invoice period after a commencement correction, rematerialize (edit/save terms or open statement) so unpaid orphans before the new start are pruned.
