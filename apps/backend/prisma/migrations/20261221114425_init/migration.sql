-- CreateEnum
CREATE TYPE "Role" AS ENUM ('MOL_ADMIN', 'LICENSING_OFFICER', 'TRAINING_INSTITUTION', 'EXAMINER', 'HEALTH_FACILITY', 'REGIONAL_SCREENER', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER', 'MEDICAL_BOARD', 'TINT_INSTALLER', 'INSPECTION_STATION', 'TRAFFIC_POLICE', 'APPLICANT');

-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('MINISTRY', 'REGIONAL_BUREAU', 'LICENSING_AUTHORITY', 'TRAINING_INSTITUTION', 'TEST_CENTRE', 'HEALTH_FACILITY', 'HOSPITAL_MEDICAL_BOARD', 'POLICE_COMMISSION', 'FOREIGN_AFFAIRS_PROTOCOL', 'APPOINTING_INSTITUTION', 'TINT_INSTALLER', 'INSPECTION_STATION');

-- CreateEnum
CREATE TYPE "VehicleUse" AS ENUM ('PRIVATE', 'GOVERNMENT', 'DIPLOMATIC', 'INTERNATIONAL_ORGANIZATION', 'POLICE', 'PUBLIC_TRANSPORT', 'TAXI', 'CONTRACT', 'GOODS');

-- CreateEnum
CREATE TYPE "Sex" AS ENUM ('MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "IdentityVerification" AS ENUM ('FAYDA', 'MANUAL_EXCEPTION');

-- CreateEnum
CREATE TYPE "TestType" AS ENUM ('WRITTEN', 'PRACTICAL');

-- CreateEnum
CREATE TYPE "LicenceStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "GrantStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "LicenceEventType" AS ENUM ('ISSUED', 'CATEGORY_ADDED', 'RENEWED', 'REPLACED', 'SUSPENDED', 'REINSTATED', 'REVOKED', 'CONVERTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "LegacyLegalBasis" AS ENUM ('REG_362_1961', 'PROC_600_2000', 'PROC_1074_2010');

-- CreateEnum
CREATE TYPE "LegacyVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'SUSPICIOUS', 'FORGED', 'CONVERTED');

-- CreateEnum
CREATE TYPE "TintPermitType" AS ENUM ('APPOINTEE', 'DIPLOMATIC', 'MEDICAL', 'SECURITY', 'SPECIAL_CASE');

-- CreateEnum
CREATE TYPE "TintStatus" AS ENUM ('AWAITING_MEDICAL_BOARD', 'PENDING_SCREENING', 'PENDING_REVIEW', 'PENDING_DECISION', 'AWAITING_PAYMENT', 'AWAITING_MEASUREMENT', 'ACTIVE', 'REJECTED', 'EXPIRED', 'TERMINATED');

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "OrganizationType" NOT NULL,
    "region" TEXT,
    "registrationNumber" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "region" TEXT,
    "organizationId" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Counter" (
    "name" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "role" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT,
    "entityId" TEXT,
    "details" JSONB,
    "ip" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vehicle" (
    "id" TEXT NOT NULL,
    "plateNumber" TEXT NOT NULL,
    "chassisNumber" TEXT NOT NULL,
    "engineNumber" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL,
    "use" "VehicleUse" NOT NULL,
    "region" TEXT,
    "boloValidUntil" TIMESTAMP(3),
    "tintExempt" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Driver" (
    "id" TEXT NOT NULL,
    "ndin" TEXT NOT NULL,
    "faydaRefHash" TEXT,
    "faydaLast4" TEXT,
    "identityVerification" "IdentityVerification" NOT NULL DEFAULT 'FAYDA',
    "alternateIdNumber" TEXT,
    "fullName" TEXT NOT NULL,
    "fullNameAm" TEXT,
    "dateOfBirth" TIMESTAMP(3) NOT NULL,
    "sex" "Sex" NOT NULL,
    "phone" TEXT,
    "region" TEXT,
    "educationLevel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Driver_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingRecord" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "institutionId" TEXT,
    "category" TEXT NOT NULL,
    "hours" INTEGER NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearnerPermit" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LearnerPermit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestResult" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "type" "TestType" NOT NULL,
    "score" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "examinerId" TEXT NOT NULL,
    "testCentre" TEXT,
    "evidenceRef" TEXT,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalResult" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "healthGroup" INTEGER NOT NULL,
    "fit" BOOLEAN NOT NULL,
    "codes" TEXT[],
    "facilityId" TEXT,
    "examinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MedicalResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Licence" (
    "id" TEXT NOT NULL,
    "licenceNumber" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "status" "LicenceStatus" NOT NULL DEFAULT 'ACTIVE',
    "issuingAuthorityId" TEXT,
    "region" TEXT,
    "firstIssuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "noviceUntil" TIMESTAMP(3),
    "cardVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Licence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LicenceCategoryGrant" (
    "id" TEXT NOT NULL,
    "licenceId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "trailerEndorsement" BOOLEAN NOT NULL DEFAULT false,
    "codes" TEXT[],
    "status" "GrantStatus" NOT NULL DEFAULT 'ACTIVE',
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "legacyLicenceId" TEXT,

    CONSTRAINT "LicenceCategoryGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LicenceEvent" (
    "id" TEXT NOT NULL,
    "licenceId" TEXT NOT NULL,
    "type" "LicenceEventType" NOT NULL,
    "reason" TEXT,
    "actorId" TEXT,
    "data" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LicenceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegacyLicence" (
    "id" TEXT NOT NULL,
    "legacyNumber" TEXT NOT NULL,
    "legalBasis" "LegacyLegalBasis" NOT NULL,
    "legacyCategory" TEXT NOT NULL,
    "holderName" TEXT NOT NULL,
    "driverId" TEXT,
    "issuingAuthorityId" TEXT,
    "region" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "isProfessional" BOOLEAN NOT NULL DEFAULT false,
    "isTanker" BOOLEAN NOT NULL DEFAULT false,
    "restrictions" TEXT,
    "status" "LegacyVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "flaggedAt" TIMESTAMP(3),
    "investigationDueAt" TIMESTAMP(3),
    "scheduleYear" INTEGER NOT NULL DEFAULT 1,
    "appointmentAt" TIMESTAMP(3),
    "convertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegacyLicence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegacyConversionRule" (
    "id" TEXT NOT NULL,
    "legalBasis" "LegacyLegalBasis" NOT NULL,
    "legacyCategory" TEXT NOT NULL,
    "newCategory" TEXT NOT NULL,
    "restrictionCode" TEXT,
    "note" TEXT,

    CONSTRAINT "LegacyConversionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TintPermit" (
    "id" TEXT NOT NULL,
    "applicationNumber" TEXT NOT NULL,
    "permitNumber" TEXT,
    "type" "TintPermitType" NOT NULL,
    "status" "TintStatus" NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "holderId" TEXT NOT NULL,
    "applicantOrgId" TEXT,
    "submittedById" TEXT,
    "region" TEXT NOT NULL,
    "justification" TEXT NOT NULL,
    "groundEndsAt" TIMESTAMP(3),
    "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMP(3),
    "screenedById" TEXT,
    "screeningNote" TEXT,
    "recommendedById" TEXT,
    "recommendation" TEXT,
    "decidedById" TEXT,
    "decisionReason" TEXT,
    "decisionSignature" TEXT,
    "decidedAt" TIMESTAMP(3),
    "feeAmount" DECIMAL(12,2),
    "paymentRef" TEXT,
    "paidAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "terminatedReason" TEXT,
    "migratedFromPaper" BOOLEAN NOT NULL DEFAULT false,
    "paperPermitRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TintPermit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TintPermitDriver" (
    "permitId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,

    CONSTRAINT "TintPermitDriver_pkey" PRIMARY KEY ("permitId","driverId")
);

-- CreateTable
CREATE TABLE "TintDocument" (
    "id" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storageRef" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TintDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalBoardConfirmation" (
    "id" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "hospitalId" TEXT,
    "confirmedById" TEXT NOT NULL,
    "confirmed" BOOLEAN NOT NULL,
    "findingsEnc" TEXT,
    "validUntil" TIMESTAMP(3),
    "signature" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MedicalBoardConfirmation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VltMeasurement" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "permitId" TEXT,
    "position" TEXT NOT NULL,
    "measured" DOUBLE PRECISION NOT NULL,
    "required" DOUBLE PRECISION NOT NULL,
    "pass" BOOLEAN NOT NULL,
    "meterSerial" TEXT NOT NULL,
    "meterCalibratedAt" TIMESTAMP(3) NOT NULL,
    "calibrationCertRef" TEXT,
    "place" TEXT NOT NULL,
    "measuredById" TEXT NOT NULL,
    "measuredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VltMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TintViolation" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "permitId" TEXT,
    "officerId" TEXT NOT NULL,
    "measurementId" TEXT,
    "sanctionStep" INTEGER NOT NULL,
    "place" TEXT NOT NULL,
    "notes" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TintViolation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TintPermitEvent" (
    "id" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "fromStatus" "TintStatus",
    "toStatus" "TintStatus" NOT NULL,
    "actorId" TEXT,
    "note" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TintPermitEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_plateNumber_key" ON "Vehicle"("plateNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_chassisNumber_key" ON "Vehicle"("chassisNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Driver_ndin_key" ON "Driver"("ndin");

-- CreateIndex
CREATE UNIQUE INDEX "Driver_faydaRefHash_key" ON "Driver"("faydaRefHash");

-- CreateIndex
CREATE UNIQUE INDEX "Licence_licenceNumber_key" ON "Licence"("licenceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Licence_driverId_key" ON "Licence"("driverId");

-- CreateIndex
CREATE UNIQUE INDEX "LicenceCategoryGrant_licenceId_category_key" ON "LicenceCategoryGrant"("licenceId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "LegacyLicence_legalBasis_legacyNumber_issuingAuthorityId_key" ON "LegacyLicence"("legalBasis", "legacyNumber", "issuingAuthorityId");

-- CreateIndex
CREATE UNIQUE INDEX "LegacyConversionRule_legalBasis_legacyCategory_newCategory_key" ON "LegacyConversionRule"("legalBasis", "legacyCategory", "newCategory");

-- CreateIndex
CREATE UNIQUE INDEX "TintPermit_applicationNumber_key" ON "TintPermit"("applicationNumber");

-- CreateIndex
CREATE UNIQUE INDEX "TintPermit_permitNumber_key" ON "TintPermit"("permitNumber");

-- CreateIndex
CREATE INDEX "TintPermit_vehicleId_status_idx" ON "TintPermit"("vehicleId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalBoardConfirmation_permitId_key" ON "MedicalBoardConfirmation"("permitId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingRecord" ADD CONSTRAINT "TrainingRecord_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnerPermit" ADD CONSTRAINT "LearnerPermit_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestResult" ADD CONSTRAINT "TestResult_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalResult" ADD CONSTRAINT "MedicalResult_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Licence" ADD CONSTRAINT "Licence_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LicenceCategoryGrant" ADD CONSTRAINT "LicenceCategoryGrant_licenceId_fkey" FOREIGN KEY ("licenceId") REFERENCES "Licence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LicenceEvent" ADD CONSTRAINT "LicenceEvent_licenceId_fkey" FOREIGN KEY ("licenceId") REFERENCES "Licence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegacyLicence" ADD CONSTRAINT "LegacyLicence_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintPermit" ADD CONSTRAINT "TintPermit_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintPermit" ADD CONSTRAINT "TintPermit_holderId_fkey" FOREIGN KEY ("holderId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintPermitDriver" ADD CONSTRAINT "TintPermitDriver_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "TintPermit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintPermitDriver" ADD CONSTRAINT "TintPermitDriver_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintDocument" ADD CONSTRAINT "TintDocument_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "TintPermit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalBoardConfirmation" ADD CONSTRAINT "MedicalBoardConfirmation_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "TintPermit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VltMeasurement" ADD CONSTRAINT "VltMeasurement_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VltMeasurement" ADD CONSTRAINT "VltMeasurement_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "TintPermit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintViolation" ADD CONSTRAINT "TintViolation_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintViolation" ADD CONSTRAINT "TintViolation_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "TintPermit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TintPermitEvent" ADD CONSTRAINT "TintPermitEvent_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "TintPermit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
