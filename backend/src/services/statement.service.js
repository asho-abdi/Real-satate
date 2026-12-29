import prisma from '../config/database.js';
import { asNumber } from '../utils/paymentMethod.js';
import { commercialTypeFromUsage } from '../utils/commercialType.js';
import { formatDateOnly } from '../utils/dateOnly.js';
import { serializeSaleLease } from '../utils/leaseTerm.js';
import {
  dueDateForMonth,
  resolveDueDay,
} from './leaseSchedule.service.js';
import {
  loadLeaseParty,
  materializeLeaseSchedule,
} from './rentReceipt.service.js';
import { parseUsdKesRate } from '../utils/currency.js';
import {
  kesAmountToSaleCurrency,
  normalizeSaleCurrency,
} from '../utils/saleCurrency.js';

function monthLabel(yyyyMm) {
  const [y, m] = String(yyyyMm || '').split('-').map(Number);
  if (!y || !m) return String(yyyyMm || '');
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function push(lines, row) {
  lines.push(row);
}

function lineTime(d) {
  if (!d) return 0;
  return new Date(d).getTime();
}

function endOfDay(to) {
  return to.getTime() + 86400000 - 1;
}

function inDisplayRange(d, from, to) {
  const t = lineTime(d);
  if (from && t < from.getTime()) return false;
  if (to && t > endOfDay(to)) return false;
  return true;
}

function commercialRentDescription(unit, month) {
  const ct = commercialTypeFromUsage(unit?.usage, unit?.commercialType);
  const label = ct === 'OFFICE' ? 'Office' : 'Shop';
  return `Commercial rent (${label}) (${month})`;
}

function moneyLabel(amount) {
  return Number(amount || 0).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function pushRentPaymentCredits(lines, payment, dueDate, label, eventsByPaymentId) {
  const rentFree = Boolean(payment.isRentFree) || payment.status === 'RENT_FREE';
  if (rentFree || !(asNumber(payment.amountPaid) > 0)) return;

  const due = asNumber(payment.amountDue);
  const paidTotal = asNumber(payment.amountPaid);
  const remaining = Math.max(0, Number((due - paidTotal).toFixed(2)));
  const monthIsPartial = payment.status === 'PARTIAL' || remaining > 0.009;
  const events = eventsByPaymentId.get(payment.id) || [];

  const pushCredit = ({ date, amount, method, reference, sourceType, sourceId, installment }) => {
    const credit = asNumber(amount);
    if (!(credit > 0)) return;
    const isPartialLine = monthIsPartial || installment || credit + 0.009 < due;
    let description;
    if (payment.isAdvance) {
      description = `Advance rent allocated (${label})`;
    } else if (isPartialLine) {
      description = remaining > 0.009
        ? `Partial payment received (${label}) · ${moneyLabel(credit)} of ${moneyLabel(due)} · ${moneyLabel(remaining)} remaining`
        : `Partial payment received (${label}) · ${moneyLabel(credit)}`;
    } else {
      description = `Payment received (${label})`;
    }
    push(lines, {
      date: date || payment.paymentDate || dueDate,
      description,
      type: payment.isAdvance ? 'ADVANCE_PAYMENT' : 'PAYMENT',
      debit: 0,
      credit,
      method: method || payment.method || null,
      reference: reference || payment.reference || payment.receiptNumber || null,
      sourceType,
      sourceId,
      status: monthIsPartial ? 'PARTIAL' : payment.status,
      isPartial: isPartialLine,
      amountDue: due,
      remaining,
    });
  };

  if (events.length) {
    const eventTotal = Number(
      events.reduce((sum, event) => sum + asNumber(event.amount), 0).toFixed(2),
    );
    for (const event of events) {
      pushCredit({
        date: event.paymentDate,
        amount: event.amount,
        method: event.method,
        reference: event.reference || event.receiptNumber,
        sourceType: 'MONTHLY_PAYMENT_EVENT',
        sourceId: event.id,
        installment: events.length > 1 || monthIsPartial,
      });
    }
    // Keep statement totals correct if event history is incomplete.
    const gap = Number((paidTotal - eventTotal).toFixed(2));
    if (gap > 0.009) {
      pushCredit({
        date: payment.paymentDate || dueDate,
        amount: gap,
        method: payment.method,
        reference: payment.reference || payment.receiptNumber,
        sourceType: 'MONTHLY_PAYMENT',
        sourceId: payment.id,
        installment: true,
      });
    }
    return;
  }

  pushCredit({
    date: payment.paymentDate || dueDate,
    amount: paidTotal,
    method: payment.method,
    reference: payment.reference || payment.receiptNumber,
    sourceType: 'MONTHLY_PAYMENT',
    sourceId: payment.id,
    installment: monthIsPartial,
  });
}

async function loadPaymentEvents({ tenantId, businessId }) {
  const where = tenantId ? { tenantId } : { businessId };
  const events = await prisma.monthlyPaymentEvent.findMany({
    where,
    orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
  });
  const byPaymentId = new Map();
  for (const event of events) {
    const list = byPaymentId.get(event.monthlyPaymentId) || [];
    list.push(event);
    byPaymentId.set(event.monthlyPaymentId, list);
  }
  return byPaymentId;
}

/** Prepaid cash on rent receipts that has not yet been allocated to a month. */
async function pushUnallocatedPrepaidCredits(lines, { tenantId, businessId }) {
  const where = tenantId ? { tenantId } : { businessId };
  const receipts = await prisma.rentReceipt.findMany({
    where,
    include: { allocations: true },
    orderBy: { paymentDate: 'asc' },
  });
  for (const receipt of receipts) {
    const allocated = asNumber(
      (receipt.allocations || []).reduce((sum, a) => sum + asNumber(a.amount), 0),
    );
    const unallocated = Math.max(0, Number((asNumber(receipt.amount) - allocated).toFixed(2)));
    if (!(unallocated > 0.009)) continue;
    push(lines, {
      date: receipt.paymentDate || receipt.createdAt,
      description: `Prepaid rent credit (unallocated) · ${moneyLabel(unallocated)} available`,
      type: 'PREPAYMENT_CREDIT',
      debit: 0,
      credit: unallocated,
      method: receipt.method,
      reference: receipt.reference || receipt.receiptNumber,
      sourceType: 'RENT_RECEIPT',
      sourceId: receipt.id,
      isPartial: false,
      isPrepaidCredit: true,
    });
  }
}

function formatUnit(unit) {
  if (!unit) return null;
  const commercialType = commercialTypeFromUsage(unit.usage, unit.commercialType);
  return {
    id: unit.id,
    roomNumber: unit.roomNumber,
    usage: unit.usage,
    unitType: unit.unitType,
    commercialType,
    building: unit.building
      ? { id: unit.building.id, name: unit.building.name, code: unit.building.code }
      : null,
    floor: unit.floor ? { id: unit.floor.id, name: unit.floor.name, level: unit.floor.level } : null,
  };
}

function finalizeStatement(lines, filters) {
  const from = filters.from ? new Date(filters.from) : null;
  const to = filters.to ? new Date(filters.to) : null;

  lines.sort((a, b) => lineTime(a.date) - lineTime(b.date));

  let balance = 0;
  let liabilityHeld = 0;
  const withBalance = lines.map((line) => {
    if (line.isLiability) {
      if (line.type === 'SECURITY_DEPOSIT') liabilityHeld += line.credit;
      if (line.type === 'DEPOSIT_REFUND') liabilityHeld -= line.debit;
      if (line.type === 'DEPOSIT_DEDUCTION') liabilityHeld -= line.credit;
      return { ...line, balance: Number(balance.toFixed(2)), liabilityHeld: Number(liabilityHeld.toFixed(2)) };
    }
    balance += line.debit - line.credit;
    return { ...line, balance: Number(balance.toFixed(2)), liabilityHeld: Number(liabilityHeld.toFixed(2)) };
  });

  let openingBalance = 0;
  if (from) {
    for (const line of withBalance) {
      if (lineTime(line.date) >= from.getTime()) break;
      if (!line.isLiability) {
        openingBalance += line.debit - line.credit;
      }
    }
    openingBalance = Number(openingBalance.toFixed(2));
  }

  let closingBalance = 0;
  let depositsHeld = 0;
  for (const line of withBalance) {
    if (to && lineTime(line.date) > endOfDay(to)) break;
    if (!line.isLiability) closingBalance = line.balance;
    depositsHeld = line.liabilityHeld;
  }
  closingBalance = Number(closingBalance.toFixed(2));
  depositsHeld = Number(Math.max(0, depositsHeld).toFixed(2));

  let display = withBalance.filter((line) => inDisplayRange(line.date, from, to));

  if (filters.type) {
    const types = String(filters.type)
      .split(',')
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    if (types.length) {
      display = display.filter((line) => types.includes(line.type));
    }
  }
  if (filters.method) {
    const m = String(filters.method).toUpperCase();
    display = display.filter(
      (line) => !(line.credit > 0 && line.method && String(line.method).toUpperCase() !== m),
    );
  }

  if (from) {
    display.unshift({
      date: from,
      description: 'Opening balance',
      type: 'OPENING',
      debit: 0,
      credit: 0,
      method: null,
      reference: null,
      sourceType: null,
      sourceId: null,
      balance: openingBalance,
      liabilityHeld: depositsHeld,
      isOpening: true,
    });
  }

  const periodLines = display.filter((l) => !l.isOpening);
  const totalDebit = Number(
    periodLines.reduce((s, l) => s + (l.isLiability ? 0 : l.debit), 0).toFixed(2),
  );
  const totalCredit = Number(
    periodLines.reduce((s, l) => s + (l.isLiability ? 0 : l.credit), 0).toFixed(2),
  );
  const creditBalance = Number(Math.max(0, -closingBalance).toFixed(2));
  const partialPaymentTotal = Number(
    periodLines
      .filter((l) => l.isPartial && !l.isLiability)
      .reduce((s, l) => s + (Number(l.credit) || 0), 0)
      .toFixed(2),
  );

  return {
    lines: display,
    summary: {
      openingBalance,
      totalDebit,
      totalCredit,
      closingBalance,
      outstandingBalance: closingBalance,
      depositsHeld,
      creditBalance,
      partialPaymentTotal,
    },
  };
}

/**
 * Build a chronological tenant/customer statement from existing ledgers.
 * party: { tenantId } | { businessId } | { shopSaleId }
 */
export async function buildStatement(party, filters = {}) {
  let customer = null;
  let unit = null;
  let statementCurrency = 'KES';
  const lines = [];

  if (party.tenantId) {
    // Materialize historical obligations from leaseStart before reading the ledger.
    const partyLoaded = await loadLeaseParty(prisma, { tenantId: party.tenantId });
    await prisma.$transaction((tx) => materializeLeaseSchedule(tx, partyLoaded));

    const tenant = await prisma.tenant.findFirst({
      where: { id: party.tenantId, deletedAt: null },
      include: { unit: { include: { building: true, floor: true } } },
    });
    if (!tenant) return null;
    customer = {
      id: tenant.id,
      name: tenant.fullName,
      phone: tenant.phone,
      type: 'tenant',
      leaseStart: tenant.leaseStart,
      leaseEnd: tenant.leaseEnd,
      registeredAt: tenant.createdAt,
      rentFreeMonths: Number(tenant.rentFreeMonths || 0),
      monthlyRent: asNumber(tenant.monthlyRent) - asNumber(tenant.discount),
    };
    unit = tenant.unit;

    const payments = await prisma.monthlyPayment.findMany({
      where: { tenantId: tenant.id },
      orderBy: { month: 'asc' },
    });
    const eventsByPaymentId = await loadPaymentEvents({ tenantId: tenant.id });
    const dueDay = resolveDueDay(tenant.leaseStart, tenant.rentDueDay);
    for (const p of payments) {
      const dueDate = formatDateOnly(dueDateForMonth(p.month, dueDay));
      const label = monthLabel(p.month);
      const rentFree = Boolean(p.isRentFree) || p.status === 'RENT_FREE';
      const dueAmt = rentFree ? 0 : asNumber(p.amountDue);
      const paidAmt = asNumber(p.amountPaid);
      const remAmt = Math.max(0, Number((dueAmt - paidAmt).toFixed(2)));
      const partialRent = !rentFree && (p.status === 'PARTIAL' || (paidAmt > 0 && remAmt > 0.009));
      push(lines, {
        date: dueDate,
        description: rentFree
          ? `Rent-free concession (${label})`
          : partialRent
            ? `Monthly rent (${label}) · partially paid · ${moneyLabel(remAmt)} remaining`
            : `Monthly rent (${label})`,
        type: rentFree ? 'RENT_FREE' : 'RENT',
        debit: dueAmt,
        credit: 0,
        method: null,
        reference: null,
        sourceType: 'MONTHLY_PAYMENT',
        sourceId: p.id,
        status: rentFree ? 'RENT_FREE' : p.status,
        isPartial: partialRent,
        remaining: remAmt,
      });
      pushRentPaymentCredits(lines, p, dueDate, label, eventsByPaymentId);
    }

    const charges = await prisma.leaseCharge.findMany({
      where: { tenantId: tenant.id, deletedAt: null },
      orderBy: { chargeDate: 'asc' },
    });
    for (const c of charges) {
      push(lines, {
        date: c.chargeDate,
        description: c.description || c.category,
        type: c.category === 'MAINTENANCE' ? 'MAINTENANCE' : 'OTHER_CHARGE',
        debit: asNumber(c.amountDue),
        credit: 0,
        method: null,
        reference: null,
        sourceType: 'LEASE_CHARGE',
        sourceId: c.id,
      });
      if (asNumber(c.amountPaid) > 0) {
        push(lines, {
          date: c.chargeDate,
          description: `Payment — ${c.description || c.category}`,
          type: 'PAYMENT',
          debit: 0,
          credit: asNumber(c.amountPaid),
          method: c.method,
          reference: c.reference || c.receiptNumber,
          sourceType: 'LEASE_CHARGE',
          sourceId: c.id,
        });
      }
    }

    const deposits = await prisma.securityDeposit.findMany({
      where: { tenantId: tenant.id, deletedAt: null },
      include: { transactions: { orderBy: { createdAt: 'asc' } } },
    });
    for (const d of deposits) {
      for (const t of d.transactions) {
        if (t.type === 'RECEIVED') {
          push(lines, {
            date: t.createdAt,
            description: 'Security deposit received (held)',
            type: 'SECURITY_DEPOSIT',
            debit: 0,
            credit: asNumber(t.amount),
            method: t.method,
            reference: t.reference,
            sourceType: 'SECURITY_DEPOSIT',
            sourceId: d.id,
            isLiability: true,
          });
        } else if (t.type === 'RETURN') {
          push(lines, {
            date: t.createdAt,
            description: 'Security deposit refund',
            type: 'DEPOSIT_REFUND',
            debit: asNumber(t.amount),
            credit: 0,
            method: t.method,
            reference: t.reference,
            sourceType: 'SECURITY_DEPOSIT',
            sourceId: d.id,
            isLiability: true,
          });
        } else if (t.type === 'DEDUCTION') {
          push(lines, {
            date: t.createdAt,
            description: t.notes || 'Security deposit deduction',
            type: 'DEPOSIT_DEDUCTION',
            debit: 0,
            credit: asNumber(t.amount),
            method: null,
            reference: t.reference,
            sourceType: 'SECURITY_DEPOSIT',
            sourceId: d.id,
            isLiability: true,
          });
        }
      }
    }
    await pushUnallocatedPrepaidCredits(lines, { tenantId: tenant.id });
  } else if (party.businessId) {
    const partyLoaded = await loadLeaseParty(prisma, { businessId: party.businessId });
    await prisma.$transaction((tx) => materializeLeaseSchedule(tx, partyLoaded));

    const business = await prisma.business.findFirst({
      where: { id: party.businessId, deletedAt: null },
      include: { unit: { include: { building: true, floor: true } } },
    });
    if (!business) return null;
    customer = {
      id: business.id,
      name: business.businessName,
      phone: business.phone,
      contactName: business.contactName,
      type: 'business',
      leaseStart: business.leaseStart,
      leaseEnd: business.leaseEnd,
      registeredAt: business.createdAt,
      rentFreeMonths: Number(business.rentFreeMonths || 0),
      gracePeriodMonths: Number(business.gracePeriodMonths || 0),
      monthlyRent: asNumber(business.monthlyRent) - asNumber(business.discount),
    };
    unit = business.unit;

    const payments = await prisma.monthlyPayment.findMany({
      where: { businessId: business.id },
      orderBy: { month: 'asc' },
    });
    const eventsByPaymentId = await loadPaymentEvents({ businessId: business.id });
    const dueDay = resolveDueDay(business.leaseStart, business.rentDueDay);
    for (const p of payments) {
      const dueDate = formatDateOnly(dueDateForMonth(p.month, dueDay));
      const label = monthLabel(p.month);
      const rentFree = Boolean(p.isRentFree) || p.status === 'RENT_FREE';
      const dueAmt = rentFree ? 0 : asNumber(p.amountDue);
      const paidAmt = asNumber(p.amountPaid);
      const remAmt = Math.max(0, Number((dueAmt - paidAmt).toFixed(2)));
      const partialRent = !rentFree && (p.status === 'PARTIAL' || (paidAmt > 0 && remAmt > 0.009));
      push(lines, {
        date: dueDate,
        description: rentFree
          ? `Rent-free concession (${label})`
          : partialRent
            ? `${commercialRentDescription(unit, label)} · partially paid · ${moneyLabel(remAmt)} remaining`
            : commercialRentDescription(unit, label),
        type: rentFree ? 'RENT_FREE' : 'RENT',
        debit: dueAmt,
        credit: 0,
        method: null,
        reference: null,
        sourceType: 'MONTHLY_PAYMENT',
        sourceId: p.id,
        status: rentFree ? 'RENT_FREE' : p.status,
        isPartial: partialRent,
        remaining: remAmt,
      });
      pushRentPaymentCredits(lines, p, dueDate, label, eventsByPaymentId);
    }

    const charges = await prisma.leaseCharge.findMany({
      where: { businessId: business.id, deletedAt: null },
      orderBy: { chargeDate: 'asc' },
    });
    for (const c of charges) {
      push(lines, {
        date: c.chargeDate,
        description: c.description || c.category,
        type: c.category === 'MONTHLY_CHARGE' ? 'MAINTENANCE' : 'OTHER_CHARGE',
        debit: asNumber(c.amountDue),
        credit: 0,
        method: null,
        reference: null,
        sourceType: 'LEASE_CHARGE',
        sourceId: c.id,
      });
      if (asNumber(c.amountPaid) > 0) {
        push(lines, {
          date: c.chargeDate,
          description: `Payment — ${c.description || c.category}`,
          type: 'PAYMENT',
          debit: 0,
          credit: asNumber(c.amountPaid),
          method: c.method,
          reference: c.reference || c.receiptNumber,
          sourceType: 'LEASE_CHARGE',
          sourceId: c.id,
        });
      }
    }

    const deposits = await prisma.securityDeposit.findMany({
      where: { businessId: business.id, deletedAt: null },
      include: { transactions: { orderBy: { createdAt: 'asc' } } },
    });
    for (const d of deposits) {
      for (const t of d.transactions) {
        if (t.type === 'RECEIVED') {
          push(lines, {
            date: t.createdAt,
            description: 'Security deposit received (held)',
            type: 'SECURITY_DEPOSIT',
            debit: 0,
            credit: asNumber(t.amount),
            method: t.method,
            reference: t.reference,
            sourceType: 'SECURITY_DEPOSIT',
            sourceId: d.id,
            isLiability: true,
          });
        } else if (t.type === 'RETURN') {
          push(lines, {
            date: t.createdAt,
            description: 'Security deposit refund',
            type: 'DEPOSIT_REFUND',
            debit: asNumber(t.amount),
            credit: 0,
            method: t.method,
            reference: t.reference,
            sourceType: 'SECURITY_DEPOSIT',
            sourceId: d.id,
            isLiability: true,
          });
        } else if (t.type === 'DEDUCTION') {
          push(lines, {
            date: t.createdAt,
            description: t.notes || 'Security deposit deduction',
            type: 'DEPOSIT_DEDUCTION',
            debit: 0,
            credit: asNumber(t.amount),
            method: null,
            reference: t.reference,
            sourceType: 'SECURITY_DEPOSIT',
            sourceId: d.id,
            isLiability: true,
          });
        }
      }
    }
    await pushUnallocatedPrepaidCredits(lines, { businessId: business.id });
  } else if (party.shopSaleId) {
    const sale = await prisma.shopSale.findFirst({
      where: { id: party.shopSaleId, deletedAt: null },
      include: {
        unit: { include: { building: true, floor: true } },
        salePayments: { where: { reversedAt: null }, orderBy: { paymentDate: 'asc' } },
      },
    });
    if (!sale) return null;
    const lease = serializeSaleLease(sale);
    customer = {
      id: sale.id,
      name: sale.buyerName,
      phone: sale.phone,
      type: 'buyer',
      leaseStart: lease.leaseStart,
      leaseEnd: lease.leaseEnd,
      gracePeriodMonths: lease.gracePeriodMonths,
    };
    unit = sale.unit;
    const saleCurrency = normalizeSaleCurrency(sale.currency, sale.unit);
    statementCurrency = saleCurrency;
    const rateRow = await prisma.setting.findUnique({ where: { key: 'currency.usdKesRate' } });
    const usdKesRate = parseUsdKesRate(rateRow?.value);

    push(lines, {
      date: sale.saleDate,
      description: 'Shop purchase / sale amount',
      type: 'SALE',
      debit: asNumber(sale.salePrice),
      credit: 0,
      method: null,
      reference: null,
      sourceType: 'SHOP_SALE',
      sourceId: sale.id,
    });
    for (const sp of sale.salePayments) {
      push(lines, {
        date: sp.paymentDate,
        description: String(sp.comment || '').startsWith('Corrected by ')
          ? `Sale payment received (${sp.comment})`
          : 'Sale payment received',
        type: 'PAYMENT',
        debit: 0,
        credit: asNumber(sp.amount),
        method: sp.method,
        reference: sp.reference || sp.receiptNumber,
        sourceType: 'SHOP_SALE_PAYMENT',
        sourceId: sp.id,
      });
    }

    const charges = await prisma.leaseCharge.findMany({
      where: { unitId: sale.unitId, deletedAt: null, businessId: null, tenantId: null },
      orderBy: { chargeDate: 'asc' },
    });
    for (const c of charges) {
      push(lines, {
        date: c.chargeDate,
        description: c.description || 'Owner service fee',
        type: 'MAINTENANCE',
        debit: kesAmountToSaleCurrency(c.amountDue, saleCurrency, usdKesRate),
        credit: 0,
        method: null,
        reference: null,
        sourceType: 'LEASE_CHARGE',
        sourceId: c.id,
      });
      if (asNumber(c.amountPaid) > 0) {
        push(lines, {
          date: c.chargeDate,
          description: `Payment — ${c.description || c.category}`,
          type: 'PAYMENT',
          debit: 0,
          credit: kesAmountToSaleCurrency(c.amountPaid, saleCurrency, usdKesRate),
          method: c.method,
          reference: c.reference || c.receiptNumber,
          sourceType: 'LEASE_CHARGE',
          sourceId: c.id,
        });
      }
    }
  } else {
    return null;
  }

  const { lines: displayLines, summary } = finalizeStatement(lines, filters);

  return {
    customer,
    unit: formatUnit(unit),
    currency: statementCurrency,
    lines: displayLines,
    summary,
  };
}
