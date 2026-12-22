-- CreateEnum
CREATE TYPE "TestOutcome" AS ENUM ('PASS', 'FAIL', 'INCOMPLETE');

-- AlterTable
ALTER TABLE "TestResult" ADD COLUMN     "outcome" "TestOutcome" NOT NULL DEFAULT 'FAIL',
ADD COLUMN     "remarks" TEXT;

-- CreateIndex
CREATE INDEX "TestResult_driverId_category_type_idx" ON "TestResult"("driverId", "category", "type");


-- Backfill: existing results follow their pass/fail decision.
UPDATE "TestResult" SET "outcome" = 'PASS' WHERE "passed" = true;
