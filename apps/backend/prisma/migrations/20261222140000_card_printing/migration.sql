-- CreateEnum
CREATE TYPE "ReprintReason" AS ENUM ('PRINT_DEFECT', 'PRINTER_JAM', 'CARD_STOCK_DEFECT', 'DAMAGED_BEFORE_HANDOVER', 'DATA_CORRECTION', 'VERSION_CHANGED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LicenceEventType" ADD VALUE 'CARD_PRINTED';
ALTER TYPE "LicenceEventType" ADD VALUE 'CARD_COLLECTED';
ALTER TYPE "LicenceEventType" ADD VALUE 'CARD_REPRINT_AUTHORIZED';

-- AlterTable
ALTER TABLE "Driver" ADD COLUMN     "bloodGroup" TEXT,
ADD COLUMN     "photoCapturedAt" TIMESTAMP(3),
ADD COLUMN     "photoRef" TEXT,
ADD COLUMN     "signatureCapturedAt" TIMESTAMP(3),
ADD COLUMN     "signatureRef" TEXT;

-- AlterTable
ALTER TABLE "LicenceApplication" ADD COLUMN     "printCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "printerId" TEXT;

-- CreateTable
CREATE TABLE "CardReprint" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "licenceId" TEXT NOT NULL,
    "oldSerial" TEXT NOT NULL,
    "oldCardVersion" INTEGER NOT NULL,
    "newCardVersion" INTEGER NOT NULL,
    "reasonCode" "ReprintReason" NOT NULL,
    "note" TEXT,
    "authorizedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CardReprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CardStockBatch" (
    "id" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "prefix" TEXT NOT NULL DEFAULT '',
    "serialFrom" INTEGER NOT NULL,
    "serialTo" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CardStockBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CardReprint_oldSerial_key" ON "CardReprint"("oldSerial");

-- CreateIndex
CREATE INDEX "CardReprint_licenceId_idx" ON "CardReprint"("licenceId");

-- CreateIndex
CREATE INDEX "CardReprint_applicationId_idx" ON "CardReprint"("applicationId");

-- CreateIndex
CREATE INDEX "CardStockBatch_region_idx" ON "CardStockBatch"("region");

-- CreateIndex
CREATE INDEX "CardStockBatch_prefix_idx" ON "CardStockBatch"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "LicenceApplication_cardSerial_key" ON "LicenceApplication"("cardSerial");

