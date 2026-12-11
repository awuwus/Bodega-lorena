-- Deudas anotadas a mano (lo que ya debían en el cuaderno). No mueven la caja.
-- CreateTable
CREATE TABLE "CustomerCharge" (
    "id" SERIAL NOT NULL,
    "customerId" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "userId" INTEGER,

    CONSTRAINT "CustomerCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerCharge_customerId_createdAt_idx" ON "CustomerCharge"("customerId", "createdAt");

-- AddForeignKey
ALTER TABLE "CustomerCharge" ADD CONSTRAINT "CustomerCharge_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCharge" ADD CONSTRAINT "CustomerCharge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

