-- Exam merge: managed topics, richer questions, blueprint quotas, kiosk sessions (autosave,
-- flags, violations, server-side expiry), practical grading sheet.

-- CreateEnum
CREATE TYPE "QuestionOptionLayout" AS ENUM ('LIST', 'GRID');

-- CreateEnum
CREATE TYPE "WrittenTestStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'TIMED_OUT', 'TERMINATED', 'VOID');

-- CreateEnum
CREATE TYPE "ProctorViolationType" AS ENUM ('FULLSCREEN_EXIT', 'TAB_HIDDEN', 'WINDOW_BLUR', 'PHONE_DETECTED', 'FACE_ABSENT', 'MULTIPLE_PEOPLE', 'CAMERA_OFF', 'SCREENSHOT_KEY');

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "code" TEXT,
ADD COLUMN     "explanation" TEXT,
ADD COLUMN     "optionImages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "optionLayout" "QuestionOptionLayout" NOT NULL DEFAULT 'LIST',
ADD COLUMN     "points" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "TestResult" ADD COLUMN     "gradingSheet" JSONB;

-- AlterTable
ALTER TABLE "TestSession" ADD COLUMN     "cameraProctoring" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "maxViolations" INTEGER NOT NULL DEFAULT 5;

-- AlterTable (expiresAt is back-filled below before it becomes NOT NULL)
ALTER TABLE "WrittenTestSession" ADD COLUMN     "cameraRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "durationMinutes" INTEGER NOT NULL DEFAULT 45,
ADD COLUMN     "endReason" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "language" TEXT NOT NULL DEFAULT 'en',
ADD COLUMN     "maxViolations" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "passMark" INTEGER NOT NULL DEFAULT 80,
ADD COLUMN     "status" "WrittenTestStatus" NOT NULL DEFAULT 'IN_PROGRESS',
ADD COLUMN     "topicBreakdown" JSONB,
ADD COLUMN     "violationCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "QuestionTopic" (
    "code" TEXT NOT NULL,
    "codePrefix" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "description" JSONB,
    "icon" TEXT,
    "color" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionTopic_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "WrittenTestAnswer" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "selected" INTEGER,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WrittenTestAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WrittenTestViolation" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "type" "ProctorViolationType" NOT NULL,
    "detail" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WrittenTestViolation_pkey" PRIMARY KEY ("id")
);

-- ───────────── Data migration ─────────────

-- 1. National topics (names only in the languages we have; the UI falls back to English).
INSERT INTO "QuestionTopic" ("code", "codePrefix", "name", "description", "icon", "color", "order") VALUES
  ('ROAD_SIGNS', 'SIGNS',
   '{"en":"Road signs and signals","am":"የመንገድ ምልክቶችና ማሳወቂያዎች","om":"Asxaa fi Mallattoolee Daandii","ti":"ናይ መንገዲ ምልክታትን ምልክታትን"}',
   '{"en":"Regulatory, warning, priority and information signs; road markings; traffic lights.","am":"የቁጥጥር፣ የማስጠንቀቂያ እና የቅድሚያ የመንገድ ምልክቶች።","om":"Mallattoolee seeraa, akeekkachiisaa fi dursa daandii.","ti":"ናይ ምቁጽጻር፡ መተሓሳሰቢን ቅድሚትን ናይ መንገዲ ምልክታት።"}',
   'sign', 'sky', 1),
  ('TRAFFIC_RULES', 'RULES',
   '{"en":"Traffic rules and right of way","am":"የትራፊክ ደንቦችና ቅድሚያ የመስጠት መብት","om":"Seera Tiraafikaa fi Mirga Dursi Kennuu","ti":"ሕግታት ትራፊክን መሰል ቅድሚትን"}',
   '{"en":"Speed limits, lane discipline, intersections, overtaking, parking.","am":"የፍጥነት ወሰን፣ የመስመር ዲሲፕሊን እና የመስቀለኛ መንገድ ደንቦች።","om":"Dangeffama ariitii, sirna sararaa fi seera qaxxaamuraa.","ti":"ወሰን ፍጥነት፡ ስርዓት መስመርን ሕግታት መስቀላዊ መንገዲን።"}',
   'book', 'violet', 2),
  ('SAFETY_MECHANICS', 'SAFETY',
   '{"en":"Vehicle mechanics and safety","am":"የተሽከርካሪ ሜካኒክስና ደህንነት","om":"Makaaniksii fi Nageenya Konkolaataa","ti":"ሜካኒክስ ተሽከርካሪን ድሕንነትን"}',
   '{"en":"Braking systems, preventive maintenance, tyres, loads and safe driving.","am":"የፍሬን ስርዓቶች፣ የቅድመ ጥገና እና የጎማ ደህንነት።","om":"Sirna firiinii, suphaa dursaa fi nageenya gommaa.","ti":"ስርዓት ፍሬን፡ ቅድመ ምክልኻል ጽገናን ድሕንነት ጎማን።"}',
   'wrench', 'amber', 3),
  ('FIRST_AID', 'AID',
   '{"en":"First aid and accident procedure","am":"የመጀመሪያ ህክምና እርዳታ"}',
   '{"en":"Securing an accident scene, calling for help, basic first aid."}',
   'heart', 'rose', 4),
  ('GENERAL', 'GEN',
   '{"en":"General knowledge","am":"አጠቃላይ ዕውቀት"}',
   '{"en":"Starter questions not yet classified into a national topic."}',
   'book', 'slate', 5)
ON CONFLICT ("code") DO NOTHING;

-- 2. Every free-text topic already used by questions or blueprints becomes a topic record (data kept as is).
INSERT INTO "QuestionTopic" ("code", "codePrefix", "name", "order", "active")
SELECT t.topic,
       left(regexp_replace(upper(t.topic), '[^A-Z0-9]', '', 'g'), 12),
       jsonb_build_object('en', initcap(replace(t.topic, '_', ' '))),
       100,
       EXISTS (SELECT 1 FROM "Question" q WHERE q.topic = t.topic AND q.status <> 'RETIRED')
FROM (
  SELECT DISTINCT topic FROM "Question"
  UNION
  SELECT DISTINCT e->>'topic' FROM "TestBlueprint" b, jsonb_array_elements(b.topics) e WHERE e->>'topic' IS NOT NULL
) t
WHERE t.topic NOT IN (SELECT "code" FROM "QuestionTopic")
ON CONFLICT ("code") DO NOTHING;

-- 3. Human codes for existing questions: Q-<prefix>-001, numbered per topic by age.
UPDATE "Question" q
SET "code" = 'Q-' || t."codePrefix" || '-' || lpad(x.rn::text, 3, '0')
FROM (SELECT id, topic, row_number() OVER (PARTITION BY topic ORDER BY "createdAt", id) AS rn FROM "Question") x
JOIN "QuestionTopic" t ON t."code" = x.topic
WHERE q.id = x.id AND q."code" IS NULL;

-- 4. Blueprint topic shares: add percentage = count / total (rounded) to each topic entry.
UPDATE "TestBlueprint" b
SET topics = (
  SELECT COALESCE(jsonb_agg(e || jsonb_build_object('percentage', round(100.0 * (e->>'count')::int / NULLIF(tot.total, 0)))), '[]'::jsonb)
  FROM jsonb_array_elements(b.topics) e,
       (SELECT sum((x->>'count')::int) AS total FROM jsonb_array_elements(b.topics) x) tot
)
WHERE jsonb_typeof(b.topics) = 'array';

-- 5. Written test sessions: snapshot the rules, set the server-side deadline and the status.
UPDATE "WrittenTestSession" w SET
  "durationMinutes" = COALESCE((SELECT b."timeMinutes" FROM "TestBlueprint" b WHERE b.category = w.category), 45),
  "passMark" = COALESCE((SELECT b."passMark" FROM "TestBlueprint" b WHERE b.category = w.category), 80),
  "language" = COALESCE((SELECT s.language FROM "TestBooking" k JOIN "TestSession" s ON s.id = k."sessionId" WHERE k."writtenSessionId" = w.id LIMIT 1), 'en');
UPDATE "WrittenTestSession" SET "expiresAt" = "startedAt" + make_interval(mins => "durationMinutes");
-- Unsubmitted tests that already expired predate autosave (no answers were stored): void, never graded.
UPDATE "WrittenTestSession" SET
  "status" = CASE WHEN "submittedAt" IS NOT NULL THEN 'SUBMITTED'::"WrittenTestStatus" WHEN "expiresAt" < now() THEN 'VOID'::"WrittenTestStatus" ELSE 'IN_PROGRESS'::"WrittenTestStatus" END,
  "endReason" = CASE WHEN "submittedAt" IS NULL AND "expiresAt" < now() THEN 'Abandoned before answers were autosaved (exam merge migration)' ELSE NULL END;
ALTER TABLE "WrittenTestSession" ALTER COLUMN "expiresAt" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "QuestionTopic_codePrefix_key" ON "QuestionTopic"("codePrefix");

-- CreateIndex
CREATE UNIQUE INDEX "WrittenTestAnswer_sessionId_questionId_key" ON "WrittenTestAnswer"("sessionId", "questionId");

-- CreateIndex
CREATE INDEX "WrittenTestViolation_sessionId_idx" ON "WrittenTestViolation"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "Question_code_key" ON "Question"("code");

-- CreateIndex
CREATE INDEX "Question_topic_status_idx" ON "Question"("topic", "status");

-- CreateIndex
CREATE INDEX "WrittenTestSession_status_expiresAt_idx" ON "WrittenTestSession"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "Question" ADD CONSTRAINT "Question_topic_fkey" FOREIGN KEY ("topic") REFERENCES "QuestionTopic"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WrittenTestAnswer" ADD CONSTRAINT "WrittenTestAnswer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "WrittenTestSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WrittenTestViolation" ADD CONSTRAINT "WrittenTestViolation_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "WrittenTestSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
