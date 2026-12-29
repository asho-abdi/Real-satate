import { Prisma } from '@prisma/client';
import { AppError } from '../utils/AppError.js';
import { formatDateOnly, formatLongDateOnly, parseDateOnly } from '../utils/dateOnly.js';
import { labelPaymentMethod } from '../utils/paymentMethod.js';
import { nextDocumentNumber } from './documentNumber.service.js';

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const dec = (v) => new Prisma.Decimal(String(round2(v)));

/**
 * Validate a correction request against the payment being reversed.
 * A corrected amount of 0 reverses the payment without re-posting it.
 */
export function parseCorrection(body, { amount, paymentDate, maxAmount }) {
  const reason = String(body?.reason || '').trim();
  if (!reason) throw new AppError('Enter a reason for the credit note', 400);

  const originalAmount = round2(amount);
  const rawAmount = body?.amount === undefined || body?.amount === '' ? originalAmount : Number(body.amount);
  if (!Number.isFinite(rawAmount) || rawAmount < 0) {
    throw new AppError('Corrected amount must be zero or more', 400);
  }
  const correctedAmount = round2(rawAmount);
  if (correctedAmount > round2(maxAmount) + 0.001) {
    throw new AppError(`Corrected amount cannot exceed ${round2(maxAmount)}`, 400);
  }

  const correctedDate = body?.paymentDate ? parseDateOnly(body.paymentDate) : parseDateOnly(paymentDate || new Date());
  if (!correctedDate) throw new AppError('Corrected date must be a valid date (YYYY-MM-DD)', 400);

  const sameDate = formatDateOnly(correctedDate) === formatDateOnly(paymentDate);
  if (correctedAmount === originalAmount && sameDate) {
    throw new AppError('Change the amount or the date before issuing a credit note', 400);
  }

  return { reason, originalAmount, correctedAmount, correctedDate };
}

export async function issueCreditNote(tx, opts) {
  const {
    originalAmount,
    originalDate,
    originalReceipt,
    correctedAmount,
    correctedDate,
    reason,
    currency = 'KES',
  } = opts;
  const money = (v) =>
    `${currency} ${round2(v).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const number = await nextDocumentNumber(tx, 'CREDIT_NOTE');
  const ref = originalReceipt ? ` ${originalReceipt}` : '';
  const description = `Reversal of payment${ref} of ${money(originalAmount)} dated ${formatLongDateOnly(originalDate)}`;
  const outcome =
    correctedAmount > 0
      ? `Re-posted as ${money(correctedAmount)} dated ${formatLongDateOnly(correctedDate)}.`
      : 'Payment reversed in full.';

  return tx.financeDocument.create({
    data: {
      type: 'CREDIT_NOTE',
      number,
      tenantId: opts.tenantId || null,
      businessId: opts.businessId || null,
      shopSaleId: opts.shopSaleId || null,
      unitId: opts.unitId || null,
      customerName: String(opts.customerName || 'Customer').trim(),
      customerPhone: opts.customerPhone || null,
      description,
      billingPeriod: opts.billingPeriod || null,
      amount: dec(originalAmount),
      previousBalance: dec(0),
      currentCharges: dec(originalAmount),
      amountPaid: dec(correctedAmount),
      remainingBalance: dec(opts.remainingBalance),
      method: opts.method || null,
      reference: originalReceipt || null,
      paymentDate: new Date(),
      notes: `Reason: ${reason}\n${outcome}`,
      sourceType: opts.sourceType,
      sourceId: opts.sourceId,
      meta: {
        currency,
        methodLabel: opts.method ? labelPaymentMethod(opts.method) : null,
        originalAmount: round2(originalAmount),
        originalDate: formatDateOnly(originalDate) || null,
        originalReceipt: originalReceipt || null,
        correctedAmount: round2(correctedAmount),
        correctedDate: correctedAmount > 0 ? formatDateOnly(correctedDate) : null,
        reason,
        ...(opts.meta || {}),
      },
      createdById: opts.createdById || null,
    },
  });
}

export function serializeCreditNote(doc) {
  const meta = doc.meta && typeof doc.meta === 'object' ? doc.meta : {};
  return {
    id: doc.id,
    number: doc.number,
    createdAt: doc.createdAt,
    originalAmount: Number(meta.originalAmount ?? doc.amount),
    originalDate: meta.originalDate || null,
    correctedAmount: Number(meta.correctedAmount ?? doc.amountPaid ?? 0),
    correctedDate: meta.correctedDate || null,
    reason: meta.reason || '',
  };
}
