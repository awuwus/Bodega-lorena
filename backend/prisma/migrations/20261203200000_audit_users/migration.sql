-- Auditoría: quién movió dinero o mercadería (egresos, compras, mermas, abonos y verificación de Yape/Plin).
-- AlterTable
ALTER TABLE "CashMovement" ADD COLUMN     "userId" INTEGER;

-- AlterTable
ALTER TABLE "CustomerPayment" ADD COLUMN     "userId" INTEGER;

-- AlterTable
ALTER TABLE "SalePayment" ADD COLUMN     "verifiedById" INTEGER;

-- AlterTable
ALTER TABLE "StockEntry" ADD COLUMN     "userId" INTEGER;

-- AlterTable
ALTER TABLE "WasteRecord" ADD COLUMN     "userId" INTEGER;

-- AddForeignKey
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WasteRecord" ADD CONSTRAINT "WasteRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

