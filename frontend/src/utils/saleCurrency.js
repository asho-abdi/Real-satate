import { formatCurrency, getUsdKesRate } from './format.js';

export function isGShopUnit(unit = {}) {
  const usage = String(
    unit.usageRaw || unit.usage || unit.commercialType || '',
  ).toUpperCase();
  const room = String(unit.roomNumber || unit.unitNumber || '').trim();
  const shop = usage === 'SHOP' || usage === 'SHOP UNIT';
  return shop && /^G/i.test(room);
}

export function saleCurrencyForUnit(unit = {}) {
  return isGShopUnit(unit) ? 'USD' : 'KES';
}

export function saleCurrencyOf(sale = {}) {
  const raw = String(sale.currency || '').toUpperCase();
  if (raw === 'USD' || raw === 'KES') return raw;
  return saleCurrencyForUnit(sale.unit || sale);
}

export function formatSaleMoney(amount, currency) {
  return formatCurrency(amount, String(currency || 'KES').toUpperCase() === 'USD' ? 'USD' : undefined);
}

export function listingSalePriceForDeal(unit, dealType) {
  const price = Number(unit?.salePrice || 0);
  if (String(dealType).toUpperCase() !== 'SALE' || !isGShopUnit(unit) || !(price > 0)) {
    return price;
  }
  if (price < 200000) return price;
  const rate = getUsdKesRate() || 130;
  return Math.round((price / rate) * 100) / 100;
}
