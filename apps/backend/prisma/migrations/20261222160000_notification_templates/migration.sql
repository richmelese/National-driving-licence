-- AlterTable
ALTER TABLE "Driver" ADD COLUMN     "email" TEXT;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "subject" TEXT,
ADD COLUMN     "template" TEXT;

-- CreateTable
CREATE TABLE "NotificationTemplate" (
    "key" TEXT NOT NULL,
    "smsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailEnabled" BOOLEAN NOT NULL DEFAULT true,
    "smsBody" TEXT NOT NULL,
    "emailSubject" TEXT NOT NULL,
    "emailBody" TEXT NOT NULL,
    "style" TEXT NOT NULL DEFAULT 'OFFICIAL',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "NotificationTemplate_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "NotificationSetting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "senderName" TEXT NOT NULL DEFAULT 'Ministry of Logistics',
    "smsSignature" TEXT NOT NULL DEFAULT 'MoL',
    "supportPhone" TEXT NOT NULL DEFAULT '',
    "emailFooter" TEXT NOT NULL DEFAULT 'This is an automatic message from the National Driver Licensing & Window Tint Permit System. Please do not reply.',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "NotificationSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notification_template_idx" ON "Notification"("template");

