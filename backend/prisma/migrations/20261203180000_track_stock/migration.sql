-- "Controlar stock" por producto. Lo que se pesa (frutas y verduras del mercado) no se controla por defecto:
-- las compras del mercado no se registran, así que su stock no se descuenta ni genera avisos.
ALTER TABLE "Product" ADD COLUMN "trackStock" BOOLEAN NOT NULL DEFAULT true;
UPDATE "Product" SET "trackStock" = false WHERE "saleType" = 'WEIGHT';
