-- Per-installment rent payment history for statements / receipts.
CREATE TABLE IF NOT EXISTS "MonthlyPaymentEvent" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "monthlyPaymentId" UUID NOT NULL,
  "tenantId" UUID,
  "businessId" UUID,
  "month" TEXT NOT NULL,
  "amount" DECIMAL(12, 2) NOT NULL,
  "paymentDate" TIMESTAMP(3) NOT NULL,
  "method" "PaymentMethod",
  "reference" TEXT,
  "receivedByName" TEXT,
  "agentName" TEXT,
  "officeMpesaNumber" TEXT,
  "receiptNumber" TEXT,
  "notes" TEXT,
  "recordedById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MonthlyPaymentEvent_monthlyPaymentId_fkey"
    FOREIGN KEY ("monthlyPaymentId") REFERENCES "MonthlyPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MonthlyPaymentEvent_recordedById_fkey"
    FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "MonthlyPaymentEvent_monthlyPaymentId_idx" ON "MonthlyPaymentEvent"("monthlyPaymentId");
CREATE INDEX IF NOT EXISTS "MonthlyPaymentEvent_tenantId_idx" ON "MonthlyPaymentEvent"("tenantId");
CREATE INDEX IF NOT EXISTS "MonthlyPaymentEvent_businessId_idx" ON "MonthlyPaymentEvent"("businessId");
CREATE INDEX IF NOT EXISTS "MonthlyPaymentEvent_month_idx" ON "MonthlyPaymentEvent"("month");
CREATE INDEX IF NOT EXISTS "MonthlyPaymentEvent_paymentDate_idx" ON "MonthlyPaymentEvent"("paymentDate");

-- Backfill one event per existing paid month so statements keep current totals.
INSERT INTO "MonthlyPaymentEvent" (
  "id",
  "monthlyPaymentId",
  "tenantId",
  "businessId",
  "month",
  "amount",
  "paymentDate",
  "method",
  "reference",
  "receivedByName",
  "agentName",
  "officeMpesaNumber",
  "receiptNumber",
  "notes",
  "recordedById",
  "createdAt"
)
SELECT
  gen_random_uuid(),
  mp."id",
  mp."tenantId",
  mp."businessId",
  mp."month",
  mp."amountPaid",
  COALESCE(mp."paymentDate", mp."updatedAt", mp."createdAt"),
  mp."method",
  mp."reference",
  mp."receivedByName",
  mp."agentName",
  mp."officeMpesaNumber",
  mp."receiptNumber",
  mp."notes",
  mp."recordedById",
  COALESCE(mp."paymentDate", mp."updatedAt", mp."createdAt")
FROM "MonthlyPayment" mp
WHERE mp."amountPaid" > 0
  AND NOT EXISTS (
    SELECT 1 FROM "MonthlyPaymentEvent" e WHERE e."monthlyPaymentId" = mp."id"
  );
