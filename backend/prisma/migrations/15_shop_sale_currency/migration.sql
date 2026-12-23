-- G-shop sales can be stored in USD; other sales remain KES.
ALTER TABLE "ShopSale"
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'KES';
