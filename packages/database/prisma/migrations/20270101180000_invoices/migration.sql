-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'STORNO');

-- CreateEnum
CREATE TYPE "InvoiceState" AS ENUM ('PENDING', 'ISSUED', 'UNKNOWN', 'VOID');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "city" TEXT,
ADD COLUMN     "county" TEXT,
ADD COLUMN     "isVatPayer" BOOLEAN;

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "clientName" TEXT NOT NULL,
    "kind" "InvoiceKind" NOT NULL DEFAULT 'INVOICE',
    "state" "InvoiceState" NOT NULL DEFAULT 'PENDING',
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "series" TEXT NOT NULL,
    "number" TEXT,
    "issueDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "period" DATE,
    "contractIds" UUID[],
    "lines" JSONB NOT NULL,
    "mentions" TEXT,
    "total" DECIMAL(14,2) NOT NULL,
    "paidAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "isPaid" BOOLEAN NOT NULL DEFAULT false,
    "paymentsCheckedAt" TIMESTAMP(3),
    "documentUrl" TEXT,
    "emailedTo" TEXT,
    "emailedAt" TIMESTAMP(3),
    "reversesId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_skips" (
    "contractId" UUID NOT NULL,
    "period" DATE NOT NULL,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "userId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_skips_pkey" PRIMARY KEY ("contractId","period","isDemo")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_reversesId_key" ON "invoices"("reversesId");

-- CreateIndex
CREATE INDEX "invoices_clientId_period_idx" ON "invoices"("clientId", "period");

-- CreateIndex
CREATE INDEX "invoices_isDemo_issueDate_idx" ON "invoices"("isDemo", "issueDate");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_isDemo_series_number_key" ON "invoices"("isDemo", "series", "number");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_skips" ADD CONSTRAINT "billing_skips_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_skips" ADD CONSTRAINT "billing_skips_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

