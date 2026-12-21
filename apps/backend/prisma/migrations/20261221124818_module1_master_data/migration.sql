-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "accreditationNo" TEXT,
ADD COLUMN     "accreditationNote" TEXT,
ADD COLUMN     "accreditedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TrainingRecord" ADD COLUMN     "certificateNumber" TEXT,
ADD COLUMN     "instructorName" TEXT,
ADD COLUMN     "practicalHours" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "theoryHours" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CategoryRule" (
    "category" TEXT NOT NULL,
    "vehicles" TEXT NOT NULL,
    "minAge" INTEGER NOT NULL,
    "healthGroup" INTEGER NOT NULL,
    "minEducation" TEXT NOT NULL,
    "minExperienceYears" INTEGER NOT NULL DEFAULT 0,
    "requires" TEXT[],
    "includes" TEXT[],
    "allowsTrailerEndorsement" BOOLEAN NOT NULL DEFAULT false,
    "minTheoryHours" INTEGER NOT NULL DEFAULT 0,
    "minPracticalHours" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "CategoryRule_pkey" PRIMARY KEY ("category")
);

-- CreateTable
CREATE TABLE "LicenceCodeDef" (
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "medical" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LicenceCodeDef_pkey" PRIMARY KEY ("code")
);
