import { Router } from 'express';
import prisma from '../../config/database.js';
import { authenticate } from '../../middlewares/auth.js';
import { authorize } from '../../middlewares/authorize.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { success } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/AppError.js';
import { logActivity } from '../../services/activity.service.js';
import { materializeLeaseSchedule } from '../../services/rentReceipt.service.js';
import {
  assertUnitBuildingAccess,
  unitBuildingFilter,
} from '../../services/access.service.js';
import { formatDateOnly, parseDateOnly } from '../../utils/dateOnly.js';

const router = Router();
router.use(authenticate);

const tenantInclude = {
  unit: {
    include: {
      building: { select: { id: true, code: true, name: true } },
      floor: { select: { id: true, name: true, level: true } },
    },
  },
};

function serialize(t) {
  if (!t) return t;
  return {
    ...t,
    leaseStart: formatDateOnly(t.leaseStart) || t.leaseStart,
    leaseEnd: t.leaseEnd ? formatDateOnly(t.leaseEnd) || t.leaseEnd : null,
    monthlyRent: Number(t.monthlyRent),
    discount: Number(t.discount),
    rentFreeMonths: Number(t.rentFreeMonths || 0),
    rentDueDay: t.rentDueDay ?? null,
    registeredAt: t.createdAt,
  };
}

router.get(
  '/',
  authorize('tenants:read'),
  asyncHandler(async (req, res) => {
    const data = await prisma.tenant.findMany({
      where: {
        deletedAt: null,
        ...unitBuildingFilter(req.user.buildingIds),
      },
      include: tenantInclude,
      orderBy: { createdAt: 'desc' },
    });
    return success(res, data.map(serialize));
  }),
);

router.post(
  '/',
  authorize('tenants:create'),
  asyncHandler(async (req, res) => {
    const {
      fullName,
      phone,
      idNumber,
      nationality,
      gender,
      emergencyContact,
      identityDocument,
      identityDocumentName,
      unitId,
      monthlyRent,
      discount = 0,
      leaseStart,
      leaseEnd,
      rentFreeMonths = 0,
      rentDueDay,
    } = req.body || {};

    if (!fullName || !phone || !idNumber || !unitId || !leaseStart) {
      throw new AppError('fullName, phone, idNumber, unitId, and leaseStart are required', 400);
    }
    const startDate = parseDateOnly(leaseStart);
    if (!startDate) throw new AppError('leaseStart must be a valid date (YYYY-MM-DD)', 400);
    const endDate = leaseEnd ? parseDateOnly(leaseEnd) : null;
    if (leaseEnd && !endDate) throw new AppError('leaseEnd must be a valid date (YYYY-MM-DD)', 400);

    const unit = await prisma.unit.findFirst({
      where: { id: unitId, deletedAt: null },
    });
    if (!unit) throw new AppError('Unit not found', 404);
    await assertUnitBuildingAccess(req.user, unit.id, req.user.buildingIds);
    if (unit.usage !== 'APARTMENT') {
      throw new AppError('Tenants can only be assigned to apartment units', 400);
    }
    if (unit.status !== 'AVAILABLE') {
      throw new AppError(`Unit is ${unit.status.toLowerCase()} and cannot be rented`, 400);
    }

    const rent = monthlyRent !== undefined ? monthlyRent : unit.monthlyRent;
    const disc = discount !== undefined ? discount : unit.discount;

    const tenant = await prisma.$transaction(async (tx) => {
      const created = await tx.tenant.create({
        data: {
          fullName: String(fullName).trim(),
          phone: String(phone).trim(),
          idNumber: String(idNumber).trim(),
          nationality: nationality || null,
          gender: gender ? String(gender).toUpperCase() : null,
          emergencyContact: emergencyContact || null,
          identityDocument: identityDocument ? String(identityDocument).trim() : null,
          identityDocumentName: identityDocumentName
            ? String(identityDocumentName).trim()
            : null,
          unitId,
          monthlyRent: rent,
          discount: disc,
          leaseStart: startDate,
          leaseEnd: endDate,
          rentFreeMonths: Math.max(0, Number(rentFreeMonths) || 0),
          rentDueDay: rentDueDay != null && rentDueDay !== '' ? Number(rentDueDay) : null,
          status: 'ACTIVE',
        },
        include: tenantInclude,
      });

      await tx.unit.update({
        where: { id: unitId },
        data: { status: 'OCCUPIED' },
      });

      await materializeLeaseSchedule(tx, {
        kind: 'TENANT',
        lease: { ...created, payments: [] },
        tenantId: created.id,
        businessId: null,
        unitId,
      });

      await logActivity({
        tx,
        entityType: 'TENANT',
        entityId: created.id,
        unitId,
        action: 'LEASE_CREATED',
        summary: `Lease created for ${created.fullName} commencing ${formatDateOnly(startDate)}`,
        meta: {
          leaseStart: formatDateOnly(startDate),
          leaseEnd: endDate ? formatDateOnly(endDate) : null,
          registeredAt: created.createdAt,
          monthlyRent: Number(rent),
          rentFreeMonths: Number(created.rentFreeMonths || 0),
        },
        actorId: req.user.id,
      });

      return created;
    });

    return success(res, serialize(tenant), 201);
  }),
);

router.patch(
  '/:id',
  authorize('tenants:update'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.tenant.findFirst({
      where: { id: req.params.id, deletedAt: null },
    });
    if (!existing) throw new AppError('Tenant not found', 404);
    await assertUnitBuildingAccess(req.user, existing.unitId, req.user.buildingIds);

    const {
      fullName,
      phone,
      idNumber,
      nationality,
      gender,
      emergencyContact,
      identityDocument,
      identityDocumentName,
      monthlyRent,
      discount,
      leaseStart,
      leaseEnd,
      rentFreeMonths,
      rentDueDay,
      status,
      adjustmentReason,
    } = req.body || {};

    const termsChanged =
      monthlyRent !== undefined ||
      discount !== undefined ||
      leaseStart !== undefined ||
      leaseEnd !== undefined ||
      rentFreeMonths !== undefined ||
      rentDueDay !== undefined;

    let nextLeaseStart;
    let nextLeaseEnd;
    if (leaseStart !== undefined) {
      nextLeaseStart = parseDateOnly(leaseStart);
      if (!nextLeaseStart) throw new AppError('leaseStart must be a valid date (YYYY-MM-DD)', 400);
    }
    if (leaseEnd !== undefined) {
      if (leaseEnd === null || leaseEnd === '') nextLeaseEnd = null;
      else {
        nextLeaseEnd = parseDateOnly(leaseEnd);
        if (!nextLeaseEnd) throw new AppError('leaseEnd must be a valid date (YYYY-MM-DD)', 400);
      }
    }

    const tenant = await prisma.tenant.update({
      where: { id: existing.id },
      data: {
        ...(fullName !== undefined && { fullName: String(fullName).trim() }),
        ...(phone !== undefined && { phone: String(phone).trim() }),
        ...(idNumber !== undefined && { idNumber: String(idNumber).trim() }),
        ...(nationality !== undefined && { nationality }),
        ...(gender !== undefined && { gender: gender ? String(gender).toUpperCase() : null }),
        ...(emergencyContact !== undefined && { emergencyContact }),
        ...(identityDocument !== undefined && {
          identityDocument: identityDocument ? String(identityDocument).trim() : null,
        }),
        ...(identityDocumentName !== undefined && {
          identityDocumentName: identityDocumentName
            ? String(identityDocumentName).trim()
            : null,
        }),
        ...(monthlyRent !== undefined && { monthlyRent }),
        ...(discount !== undefined && { discount }),
        ...(leaseStart !== undefined && { leaseStart: nextLeaseStart }),
        ...(leaseEnd !== undefined && { leaseEnd: nextLeaseEnd }),
        ...(rentFreeMonths !== undefined && {
          rentFreeMonths: Math.max(0, Number(rentFreeMonths) || 0),
        }),
        ...(rentDueDay !== undefined && {
          rentDueDay: rentDueDay != null && rentDueDay !== '' ? Number(rentDueDay) : null,
        }),
        ...(status !== undefined && { status: String(status).toUpperCase() }),
      },
      include: tenantInclude,
    });

    if (termsChanged) {
      await prisma.$transaction(async (tx) => {
        const full = await tx.tenant.findFirst({
          where: { id: existing.id },
          include: { payments: true, rentReceipts: { include: { allocations: true } } },
        });
        await materializeLeaseSchedule(tx, {
          kind: 'TENANT',
          lease: full,
          tenantId: existing.id,
          businessId: null,
          unitId: existing.unitId,
        });
        await logActivity({
          tx,
          entityType: 'TENANT',
          entityId: existing.id,
          unitId: existing.unitId,
          action: 'LEASE_TERMS_UPDATED',
          summary: `Lease terms updated for ${existing.fullName}`,
          meta: {
            previous: {
              leaseStart: formatDateOnly(existing.leaseStart),
              leaseEnd: formatDateOnly(existing.leaseEnd) || null,
              monthlyRent: Number(existing.monthlyRent),
              rentFreeMonths: Number(existing.rentFreeMonths || 0),
            },
            next: {
              leaseStart: formatDateOnly(tenant.leaseStart),
              leaseEnd: formatDateOnly(tenant.leaseEnd) || null,
              monthlyRent: Number(tenant.monthlyRent),
              rentFreeMonths: Number(tenant.rentFreeMonths || 0),
            },
            reason: adjustmentReason || null,
          },
          actorId: req.user.id,
        });
      });
    }

    if (status && String(status).toUpperCase() === 'ENDED') {
      await prisma.unit.update({
        where: { id: existing.unitId },
        data: { status: 'AVAILABLE' },
      });
    }

    return success(res, serialize(tenant));
  }),
);

export default router;
