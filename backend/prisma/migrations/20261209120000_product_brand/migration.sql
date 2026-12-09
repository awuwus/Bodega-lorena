-- Marca y compañía del producto (se llenan al escanear con Open Food Facts o a mano).
ALTER TABLE "Product" ADD COLUMN "brand" TEXT;
ALTER TABLE "Product" ADD COLUMN "manufacturer" TEXT;
