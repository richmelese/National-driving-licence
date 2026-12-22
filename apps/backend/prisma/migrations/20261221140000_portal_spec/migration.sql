-- CreateEnum
CREATE TYPE "QuestionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'RETIRED');

-- CreateEnum
CREATE TYPE "TestSessionStatus" AS ENUM ('SCHEDULED', 'OPEN', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TestBookingStatus" AS ENUM ('BOOKED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApplicationType" AS ENUM ('NEW_CATEGORY', 'RENEWAL', 'REPLACEMENT', 'LEGACY_CONVERSION', 'FOREIGN_CONVERSION');

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('APPLIED', 'ELIGIBLE', 'APPROVED', 'PRINTED', 'COLLECTED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'APPLIED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Role" ADD VALUE 'LICENSING_APPROVER';
ALTER TYPE "Role" ADD VALUE 'CARD_PRINTER';
ALTER TYPE "Role" ADD VALUE 'LEGACY_OFFICER';
ALTER TYPE "Role" ADD VALUE 'TEST_CENTRE_MANAGER';
ALTER TYPE "Role" ADD VALUE 'INVIGILATOR';
ALTER TYPE "Role" ADD VALUE 'REGIONAL_SUPERVISOR';
ALTER TYPE "Role" ADD VALUE 'LICENSING_SUPERVISOR';
ALTER TYPE "Role" ADD VALUE 'MASTER_DATA_MANAGER';
ALTER TYPE "Role" ADD VALUE 'QUESTION_AUTHOR';
ALTER TYPE "Role" ADD VALUE 'QUESTION_REVIEWER';
ALTER TYPE "Role" ADD VALUE 'AUDITOR';
ALTER TYPE "Role" ADD VALUE 'ANALYST';
ALTER TYPE "Role" ADD VALUE 'POLICE_SUPERVISOR';
ALTER TYPE "Role" ADD VALUE 'ORG_ADMIN';

-- AlterEnum
ALTER TYPE "TintStatus" ADD VALUE 'RETURNED_FOR_CORRECTION';

-- AlterTable
ALTER TABLE "LegacyLicence" ADD COLUMN     "appointmentSlotId" TEXT;

-- AlterTable
ALTER TABLE "PenaltyRecord" ADD COLUMN     "clientRef" TEXT;

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "authorId" TEXT,
ADD COLUMN     "imageUrl" TEXT,
ADD COLUMN     "legalSource" TEXT,
ADD COLUMN     "retiredReason" TEXT,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewerId" TEXT,
ADD COLUMN     "status" "QuestionStatus" NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "timesCorrect" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "timesShown" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "topic" TEXT NOT NULL DEFAULT 'GENERAL',
ADD COLUMN     "translations" JSONB,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "TintPermit" ADD COLUMN     "correctionNote" TEXT,
ADD COLUMN     "overdueNotifiedFor" "TintStatus";

-- AlterTable
ALTER TABLE "TintViolation" ADD COLUMN     "clientRef" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "driverId" TEXT,
ADD COLUMN     "examinerApprovedAt" TIMESTAMP(3),
ADD COLUMN     "examinerApprovedById" TEXT,
ADD COLUMN     "extraRoles" "Role"[] DEFAULT ARRAY[]::"Role"[],
ADD COLUMN     "lastSeenAt" TIMESTAMP(3),
ADD COLUMN     "officerId" TEXT,
ADD COLUMN     "otpAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "otpExpiresAt" TIMESTAMP(3),
ADD COLUMN     "otpHash" TEXT,
ADD COLUMN     "pinHash" TEXT;

-- CreateTable
CREATE TABLE "TestBlueprint" (
    "category" TEXT NOT NULL,
    "topics" JSONB NOT NULL,
    "timeMinutes" INTEGER NOT NULL DEFAULT 45,
    "passMark" INTEGER NOT NULL DEFAULT 80,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TestBlueprint_pkey" PRIMARY KEY ("category")
);

-- CreateTable
CREATE TABLE "TestSession" (
    "id" TEXT NOT NULL,
    "testCentreId" TEXT NOT NULL,
    "type" "TestType" NOT NULL,
    "category" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "seats" INTEGER NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "room" TEXT,
    "status" "TestSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestBooking" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" "TestBookingStatus" NOT NULL DEFAULT 'BOOKED',
    "bookedById" TEXT NOT NULL,
    "checkedInAt" TIMESTAMP(3),
    "checkedInById" TEXT,
    "examinerId" TEXT,
    "writtenSessionId" TEXT,
    "testResultId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LicenceApplication" (
    "id" TEXT NOT NULL,
    "applicationNumber" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "type" "ApplicationType" NOT NULL,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'APPLIED',
    "categories" TEXT[],
    "trailerEndorsement" BOOLEAN NOT NULL DEFAULT false,
    "codes" TEXT[],
    "region" TEXT,
    "eligibility" JSONB,
    "replaceReason" TEXT,
    "legacyLicenceId" TEXT,
    "foreignLicenceId" TEXT,
    "feeAmount" INTEGER NOT NULL DEFAULT 0,
    "paymentRef" TEXT,
    "paidAt" TIMESTAMP(3),
    "openedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedReason" TEXT,
    "licenceId" TEXT,
    "cardVersion" INTEGER,
    "printedById" TEXT,
    "printedAt" TIMESTAMP(3),
    "cardSerial" TEXT,
    "collectedAt" TIMESTAMP(3),
    "handedOverById" TEXT,
    "handoverNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LicenceApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeeSchedule" (
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeeSchedule_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "MasterDataChange" (
    "id" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "previous" JSONB,
    "reason" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "status" "ChangeStatus" NOT NULL DEFAULT 'PENDING',
    "proposedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MasterDataChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoryRuleVersion" (
    "id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validTo" TIMESTAMP(3),
    "changeId" TEXT,

    CONSTRAINT "CategoryRuleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppointmentSlot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'LEGACY_CONVERSION',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "booked" INTEGER NOT NULL DEFAULT 0,
    "scheduleYear" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppointmentSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VltMeter" (
    "id" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "model" TEXT,
    "calibratedAt" TIMESTAMP(3) NOT NULL,
    "calibrationValidUntil" TIMESTAMP(3) NOT NULL,
    "certificateRef" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VltMeter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TestSession_testCentreId_startsAt_idx" ON "TestSession"("testCentreId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "TestBooking_sessionId_driverId_key" ON "TestBooking"("sessionId", "driverId");

-- CreateIndex
CREATE UNIQUE INDEX "LicenceApplication_applicationNumber_key" ON "LicenceApplication"("applicationNumber");

-- CreateIndex
CREATE INDEX "LicenceApplication_status_region_idx" ON "LicenceApplication"("status", "region");

-- CreateIndex
CREATE INDEX "LicenceApplication_driverId_idx" ON "LicenceApplication"("driverId");

-- CreateIndex
CREATE INDEX "CategoryRuleVersion_category_validFrom_idx" ON "CategoryRuleVersion"("category", "validFrom");

-- CreateIndex
CREATE INDEX "AppointmentSlot_organizationId_startsAt_idx" ON "AppointmentSlot"("organizationId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "VltMeter_serialNumber_key" ON "VltMeter"("serialNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PenaltyRecord_clientRef_key" ON "PenaltyRecord"("clientRef");

-- CreateIndex
CREATE UNIQUE INDEX "TintViolation_clientRef_key" ON "TintViolation"("clientRef");

-- CreateIndex
CREATE UNIQUE INDEX "User_driverId_key" ON "User"("driverId");

-- CreateIndex
CREATE UNIQUE INDEX "User_officerId_key" ON "User"("officerId");

-- AddForeignKey
ALTER TABLE "TestBooking" ADD CONSTRAINT "TestBooking_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TestSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Existing questions were already live; existing examiners were already authorised.
UPDATE "Question" SET "status" = 'APPROVED' WHERE "active" = true;
UPDATE "Question" SET "status" = 'RETIRED' WHERE "active" = false;
UPDATE "User" SET "examinerApprovedAt" = NOW() WHERE "role" = 'EXAMINER' AND "professionalLicenceNo" IS NOT NULL;
