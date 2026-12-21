-- CreateEnum
CREATE TYPE "ComplaintLevel" AS ENUM ('LICENSING_AUTHORITY', 'REGIONAL_BUREAU', 'MINISTRY');

-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('OPEN', 'RESOLVED', 'ESCALATED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ForeignLicenceKind" AS ENUM ('CONVERSION', 'VISITOR');

-- CreateEnum
CREATE TYPE "ForeignLicenceStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED', 'CONVERTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LicenceEventType" ADD VALUE 'PENALTY';
ALTER TYPE "LicenceEventType" ADD VALUE 'RETEST_REQUIRED';
ALTER TYPE "LicenceEventType" ADD VALUE 'RETEST_CLEARED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Role" ADD VALUE 'MOFA_PROTOCOL';
ALTER TYPE "Role" ADD VALUE 'POLICE_COMMISSION';
ALTER TYPE "Role" ADD VALUE 'APPOINTING_INSTITUTION';

-- AlterTable
ALTER TABLE "Driver" ADD COLUMN     "mergedIntoId" TEXT;

-- AlterTable
ALTER TABLE "LegacyLicence" ADD COLUMN     "graceReason" TEXT,
ADD COLUMN     "graceUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Licence" ADD COLUMN     "retestReason" TEXT,
ADD COLUMN     "retestRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TintPermit" ADD COLUMN     "institutionRequestRef" TEXT,
ADD COLUMN     "securityAssessmentEnc" TEXT;

-- AlterTable
ALTER TABLE "TintViolation" ADD COLUMN     "driverId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "professionalLicenceExpiresAt" TIMESTAMP(3),
ADD COLUMN     "professionalLicenceNo" TEXT;

-- CreateTable
CREATE TABLE "PenaltyRecord" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "licenceNumber" TEXT,
    "plateNumber" TEXT,
    "offenceCode" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "serious" BOOLEAN NOT NULL DEFAULT false,
    "place" TEXT,
    "officerId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'POLICE',
    "tintViolationId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PenaltyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Complaint" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "subjectRef" TEXT,
    "complainantName" TEXT NOT NULL,
    "complainantPhone" TEXT,
    "description" TEXT NOT NULL,
    "region" TEXT,
    "level" "ComplaintLevel" NOT NULL,
    "status" "ComplaintStatus" NOT NULL DEFAULT 'OPEN',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Complaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplaintEvent" (
    "id" TEXT NOT NULL,
    "complaintId" TEXT NOT NULL,
    "level" "ComplaintLevel" NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "actorId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComplaintEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ForeignLicence" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "licenceNumber" TEXT NOT NULL,
    "foreignCategories" TEXT[],
    "mappedCategories" TEXT[],
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "kind" "ForeignLicenceKind" NOT NULL,
    "entryDate" TIMESTAMP(3),
    "visitorValidUntil" TIMESTAMP(3),
    "status" "ForeignLicenceStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "convertedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ForeignLicence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InternationalDrivingPermit" (
    "id" TEXT NOT NULL,
    "permitNumber" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "licenceNumber" TEXT NOT NULL,
    "categories" TEXT[],
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "issuedById" TEXT,

    CONSTRAINT "InternationalDrivingPermit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Question" (
    "id" TEXT NOT NULL,
    "category" TEXT,
    "text" TEXT NOT NULL,
    "textAm" TEXT,
    "options" TEXT[],
    "correctIndex" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WrittenTestSession" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "questionIds" TEXT[],
    "answers" INTEGER[],
    "score" INTEGER,
    "passed" BOOLEAN,
    "examinerId" TEXT NOT NULL,
    "testCentre" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "testResultId" TEXT,

    CONSTRAINT "WrittenTestSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiClient" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "region" TEXT,
    "organizationId" TEXT,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiClient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoryMapping" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "nationalCategory" TEXT NOT NULL,
    "codes" TEXT[],
    "note" TEXT,

    CONSTRAINT "CategoryMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "entity" TEXT,
    "entityId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PenaltyRecord_driverId_at_idx" ON "PenaltyRecord"("driverId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_number_key" ON "Complaint"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ForeignLicence_country_licenceNumber_key" ON "ForeignLicence"("country", "licenceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "InternationalDrivingPermit_permitNumber_key" ON "InternationalDrivingPermit"("permitNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ApiClient_keyHash_key" ON "ApiClient"("keyHash");

-- CreateIndex
CREATE UNIQUE INDEX "CategoryMapping_source_sourceCode_key" ON "CategoryMapping"("source", "sourceCode");

-- AddForeignKey
ALTER TABLE "PenaltyRecord" ADD CONSTRAINT "PenaltyRecord_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_complaintId_fkey" FOREIGN KEY ("complaintId") REFERENCES "Complaint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForeignLicence" ADD CONSTRAINT "ForeignLicence_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternationalDrivingPermit" ADD CONSTRAINT "InternationalDrivingPermit_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WrittenTestSession" ADD CONSTRAINT "WrittenTestSession_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
