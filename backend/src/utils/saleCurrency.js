/** G-shop sales are priced in USD; rent and owner service fees stay in KES. */

export function isGShopUnit(unit = {}) {
  const usage = String(unit.usage || unit.commercialType || '').toUpperCase();
  const room = String(unit.roomNumber || unit.unitNumber || '').trim();
  return usage === 'SHOP' && /^G/i.test(room);
}

export function saleCurrencyForUnit(unit = {}) {
  return isGShopUnit(unit) ? 'USD' : 'KES';
}

export function normalizeSaleCurrency(value, unit) {
  const raw = String(value || '').toUpperCase();
  if (raw === 'USD' || raw === 'KES') return raw;
  return saleCurrencyForUnit(unit);
}

export function saleAmountToKes(amount, currency, usdKesRate) {
  const n = Number(amount) || 0;
  if (String(currency || 'KES').toUpperCase() !== 'USD') return n;
  const rate = Number(usdKesRate);
  const r = Number.isFinite(rate) && rate > 0 ? rate : 130;
  return Math.round(n * r * 100) / 100;
}

export function kesAmountToSaleCurrency(amount, currency, usdKesRate) {
  const n = Number(amount) || 0;
  if (String(currency || 'KES').toUpperCase() !== 'USD') return n;
  const rate = Number(usdKesRate);
  const r = Number.isFinite(rate) && rate > 0 ? rate : 130;
  return Math.round((n / r) * 100) / 100;
}

/** Convert a KES catalog sale price back to USD when it was stored via the dual-rate field. */
export function catalogSalePriceToUsd(amount, usdKesRate = 130) {
  const n = Number(amount) || 0;
  if (n <= 0) return n;
  if (n < 200000) return Math.round(n * 100) / 100;
  const rates = [Number(usdKesRate) || 130, 130, 129.5];
  for (const rate of rates) {
    if (!(rate > 0)) continue;
    const usd = n / rate;
    if (Math.abs(usd - Math.round(usd)) < 0.02) return Math.round(usd);
  }
  const fallback = Number(usdKesRate) > 0 ? Number(usdKesRate) : 130;
  return Math.round((n / fallback) * 100) / 100;
}
