/**
 * Development seed: organizations, one user per role, and sample vehicles.
 * All demo users share the password below — development only.
 */
import { DEFAULT_FEES } from '@dms/shared';
import { OrganizationType, PrismaClient, Role, VehicleUse } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { seedExamContent } from './seed-exam';

const prisma = new PrismaClient();
const DEMO_PASSWORD = 'Password123!';

async function org(name: string, type: OrganizationType, region?: string, registrationNumber?: string) {
  const existing = await prisma.organization.findFirst({ where: { name } });
  return existing ?? prisma.organization.create({ data: { name, type, region, registrationNumber } });
}

async function main() {
  const mol = await org('Ministry of Logistics', OrganizationType.MINISTRY);
  const aaBureau = await org('Addis Ababa Transport Bureau', OrganizationType.REGIONAL_BUREAU, 'Addis Ababa');
  const aaLicensing = await org('Addis Ababa Driver and Vehicle Licensing Authority', OrganizationType.LICENSING_AUTHORITY, 'Addis Ababa');
  const school = await org('Demo Driving School', OrganizationType.TRAINING_INSTITUTION, 'Addis Ababa');
  const testCentre = await org('Addis Ababa Independent Test Centre', OrganizationType.TEST_CENTRE, 'Addis Ababa');
  const clinic = await org('Demo Recognized Health Facility', OrganizationType.HEALTH_FACILITY, 'Addis Ababa');
  const board = await org('Demo Public Hospital Medical Board', OrganizationType.HOSPITAL_MEDICAL_BOARD, 'Addis Ababa');
  // Demo accreditation (Module 1): institutions must be accredited before they can submit records.
  const accreditedUntil = new Date();
  accreditedUntil.setFullYear(accreditedUntil.getFullYear() + 3);
  for (const [o, no] of [[school, 'ACC-TI-0001'], [testCentre, 'ACC-TC-0001'], [clinic, 'ACC-HF-0001'], [board, 'ACC-MB-0001']] as const) {
    await prisma.organization.update({ where: { id: o.id }, data: { accreditationNo: no, accreditedUntil } });
  }
  const police = await org('Addis Ababa Police Commission', OrganizationType.POLICE_COMMISSION, 'Addis Ababa');
  const installer = await org('Demo Registered Tint Installer', OrganizationType.TINT_INSTALLER, 'Addis Ababa', 'TI-0001');
  const station = await org('Demo Inspection Station', OrganizationType.INSPECTION_STATION, 'Addis Ababa', 'IS-0001');
  const mofa = await org('Ministry of Foreign Affairs — Protocol', OrganizationType.FOREIGN_AFFAIRS_PROTOCOL);
  const fedPolice = await org('Federal Police Commission', OrganizationType.POLICE_COMMISSION);
  const appointing = await org('Demo Appointing Institution', OrganizationType.APPOINTING_INSTITUTION);

  const users: [string, string, Role, string | undefined, string][] = [
    ['admin@mol.gov.et', 'System Administrator', Role.MOL_ADMIN, undefined, mol.id],
    ['licensing@aa.gov.et', 'Licensing Officer (AA)', Role.LICENSING_OFFICER, 'Addis Ababa', aaLicensing.id],
    ['school@demo.et', 'Training Institution', Role.TRAINING_INSTITUTION, 'Addis Ababa', school.id],
    ['examiner@demo.et', 'Licensed Examiner', Role.EXAMINER, 'Addis Ababa', testCentre.id],
    ['health@demo.et', 'Health Facility', Role.HEALTH_FACILITY, 'Addis Ababa', clinic.id],
    ['screener@aa.gov.et', 'Regional Screener (AA)', Role.REGIONAL_SCREENER, 'Addis Ababa', aaBureau.id],
    ['reviewer@mol.gov.et', 'MoL Reviewer', Role.MOL_REVIEWER, undefined, mol.id],
    ['lead@mol.gov.et', 'Lead Executive', Role.LEAD_EXECUTIVE, undefined, mol.id],
    ['minister@mol.gov.et', 'Minister / State Minister', Role.MINISTER, undefined, mol.id],
    ['board@demo.et', 'Hospital Medical Board', Role.MEDICAL_BOARD, 'Addis Ababa', board.id],
    ['installer@demo.et', 'Tint Installer', Role.TINT_INSTALLER, 'Addis Ababa', installer.id],
    ['station@demo.et', 'Inspection Station', Role.INSPECTION_STATION, 'Addis Ababa', station.id],
    ['police@aa.gov.et', 'Traffic Police Officer', Role.TRAFFIC_POLICE, 'Addis Ababa', police.id],
    ['applicant@demo.et', 'Applicant', Role.APPLICANT, 'Addis Ababa', aaBureau.id],
    ['protocol@mofa.gov.et', 'MoFA Protocol Officer', Role.MOFA_PROTOCOL, undefined, mofa.id],
    ['commission@police.gov.et', 'Police Commission Officer', Role.POLICE_COMMISSION, undefined, fedPolice.id],
    ['appointing@demo.et', 'Appointing Institution Officer', Role.APPOINTING_INSTITUTION, 'Addis Ababa', appointing.id],
    // Portal specification roles (§3).
    ['approver@aa.gov.et', 'Licensing Approver (AA)', Role.LICENSING_APPROVER, 'Addis Ababa', aaLicensing.id],
    ['printer@aa.gov.et', 'Card Printing Operator (AA)', Role.CARD_PRINTER, 'Addis Ababa', aaLicensing.id],
    ['legacy@aa.gov.et', 'Legacy Records Officer (AA)', Role.LEGACY_OFFICER, 'Addis Ababa', aaLicensing.id],
    ['tcmanager@demo.et', 'Test Centre Manager', Role.TEST_CENTRE_MANAGER, 'Addis Ababa', testCentre.id],
    ['invigilator@demo.et', 'Written Test Invigilator', Role.INVIGILATOR, 'Addis Ababa', testCentre.id],
    ['regional@aa.gov.et', 'Regional Bureau Supervisor (AA)', Role.REGIONAL_SUPERVISOR, 'Addis Ababa', aaBureau.id],
    ['supervisor@mol.gov.et', 'Ministry Licensing Supervisor', Role.LICENSING_SUPERVISOR, undefined, mol.id],
    ['masterdata@mol.gov.et', 'Master Data Manager', Role.MASTER_DATA_MANAGER, undefined, mol.id],
    ['masterdata2@mol.gov.et', 'Master Data Manager (second)', Role.MASTER_DATA_MANAGER, undefined, mol.id],
    ['author@mol.gov.et', 'Question Author', Role.QUESTION_AUTHOR, undefined, mol.id],
    ['qreviewer@mol.gov.et', 'Question Reviewer', Role.QUESTION_REVIEWER, undefined, mol.id],
    ['auditor@mol.gov.et', 'Auditor', Role.AUDITOR, undefined, mol.id],
    ['analyst@mol.gov.et', 'Analyst', Role.ANALYST, undefined, mol.id],
    ['policesup@aa.gov.et', 'Traffic Police Supervisor', Role.POLICE_SUPERVISOR, 'Addis Ababa', police.id],
    ['orgadmin@demo.et', 'Test Centre Administrator', Role.ORG_ADMIN, 'Addis Ababa', testCentre.id],
  ];
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const [email, fullName, role, region, organizationId] of users) {
    await prisma.user.upsert({ where: { email }, update: {}, create: { email, fullName, role, region, organizationId, passwordHash } });
  }
  // The demo examiner holds a valid examiner licence (§5.4.2).
  const examinerExpiry = new Date();
  examinerExpiry.setFullYear(examinerExpiry.getFullYear() + 2);
  await prisma.user.update({ where: { email: 'examiner@demo.et' }, data: { professionalLicenceNo: 'EXL-AA-0001', professionalLicenceExpiresAt: examinerExpiry, examinerApprovedAt: new Date() } });
  // Demo officer ID for the police app (PIN is set by the officer).
  await prisma.user.update({ where: { email: 'police@aa.gov.et' }, data: { officerId: 'AA-POL-0001' } });
  // Default fee schedule (amounts to be set by the Ministry).
  await prisma.feeSchedule.createMany({ data: Object.entries(DEFAULT_FEES).map(([code, f]) => ({ code, ...f })), skipDuplicates: true });

  // Exam topics and sample sign / picture questions (W10.4).
  await seedExamContent(prisma);
  // Starter national question bank (replace with the official bank).
  if ((await prisma.question.count()) === 0) {
    const q: [string, string[], number, string | null][] = [
      ['What does a red traffic light mean?', ['Stop and wait behind the stop line', 'Slow down and proceed', 'Proceed if the road is clear', 'Sound the horn and proceed'], 0, null],
      ['What must you do at a pedestrian crossing when someone is crossing?', ['Stop and let them cross', 'Sound the horn', 'Drive around them', 'Speed up to pass first'], 0, null],
      ['What is the blood-alcohol limit for a novice driver?', ['Zero', '0.05%', '0.08%', 'There is no limit'], 0, null],
      ['When must you use dipped headlights?', ['From dusk to dawn and in poor visibility', 'Only in rain', 'Only on highways', 'Never inside towns'], 0, null],
      ['Who has priority at an uncontrolled junction?', ['Traffic coming from the right', 'The faster vehicle', 'The larger vehicle', 'Traffic coming from the left'], 0, null],
      ['What should you do before changing lanes?', ['Check mirrors and blind spot, then signal', 'Signal only', 'Brake firmly', 'Sound the horn'], 0, null],
      ['What is the safe following distance in good conditions?', ['At least a two-second gap', 'One car length', 'Half a second', 'As close as possible'], 0, null],
      ['What does a solid white line in the centre of the road mean?', ['Do not cross or overtake', 'Overtaking allowed', 'Parking allowed', 'Bus lane'], 0, null],
      ['When may you use a hand-held phone while driving?', ['Never', 'At low speed', 'On empty roads', 'When stopped at a red light'], 0, null],
      ['What should you do when an ambulance with sirens approaches?', ['Move aside safely and let it pass', 'Speed up', 'Stop in the middle of the road', 'Ignore it'], 0, null],
      ['Seat belts must be worn by:', ['The driver and all passengers', 'Only the driver', 'Only front passengers', 'Only on highways'], 0, null],
      ['What does a triangular sign with a red border indicate?', ['A warning', 'A mandatory instruction', 'Information', 'End of restriction'], 0, null],
      ['A tyre with tread below the legal limit must be:', ['Replaced before driving', 'Inflated more', 'Used only in towns', 'Swapped to the rear'], 0, null],
      ['What is the main cause of skidding?', ['Excessive speed for the conditions', 'Using the horn', 'Driving slowly', 'Using indicators'], 0, null],
      ['When parking on a hill facing downhill, turn the wheels:', ['Towards the kerb', 'Away from the kerb', 'Straight ahead', 'It does not matter'], 0, null],
      ['Goods vehicles must not exceed:', ['The maximum permitted mass on the registration', 'The engine size', 'Two tonnes', 'Any weight at night'], 0, 'C1'],
      ['Before driving a bus, the driver must check:', ['Doors, emergency exits and passenger safety equipment', 'Only the radio', 'Only fuel', 'Nothing'], 0, 'D1'],
      ['Motorcycle riders must wear:', ['An approved helmet', 'A cap', 'Sunglasses only', 'Nothing in town'], 0, 'A1'],
    ];
    await prisma.question.createMany({ data: q.map(([text, options, correctIndex, category]) => ({ text, options, correctIndex, category })) });
  }
  // The starter questions (no author) are live; authored questions go through review (W10.4).
  await prisma.question.updateMany({ where: { authorId: null, status: 'DRAFT' }, data: { status: 'APPROVED', active: true } });
  // Sample test blueprint (W10.4): B2 draws 12 general questions, 45 minutes, pass mark 80%.
  await prisma.testBlueprint.upsert({ where: { category: 'B2' }, update: {}, create: { category: 'B2', topics: [{ topic: 'GENERAL', count: 12 }], timeMinutes: 45, passMark: 80 } });
  // Sample sessions at the demo test centre (DL3), created once.
  const tcManager = await prisma.user.findUnique({ where: { email: 'tcmanager@demo.et' } });
  if (tcManager && (await prisma.testSession.count({ where: { testCentreId: testCentre.id } })) === 0) {
    const at = (days: number, hour: number) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + days);
      d.setUTCHours(hour, 0, 0, 0);
      return d;
    };
    await prisma.testSession.createMany({
      data: [
        { testCentreId: testCentre.id, type: 'WRITTEN', category: null, startsAt: at(1, 6), durationMinutes: 60, seats: 30, language: 'en', room: 'CBT-1', createdById: tcManager.id },
        { testCentreId: testCentre.id, type: 'WRITTEN', category: null, startsAt: at(2, 6), durationMinutes: 60, seats: 30, language: 'am', room: 'CBT-1', createdById: tcManager.id },
        { testCentreId: testCentre.id, type: 'PRACTICAL', category: 'B2', startsAt: at(3, 5), durationMinutes: 240, seats: 8, language: 'en', room: 'Yard A', createdById: tcManager.id },
      ],
    });
  }

  // Data standardization (§5.1): sample regional codes mapped to national categories.
  const mappings: [string, string, string, string[]][] = [
    ['OROMIA-DMS', 'AUTO', 'B2', []],
    ['OROMIA-DMS', 'TAXI-1', 'B2', []],
    ['OROMIA-DMS', 'HEAVY-1', 'C1', []],
    ['AMHARA-DMS', 'PRIVATE', 'B2', []],
    ['AMHARA-DMS', 'MOTOR', 'A3', []],
  ];
  for (const [source, sourceCode, nationalCategory, codes] of mappings) {
    await prisma.categoryMapping.upsert({ where: { source_sourceCode: { source, sourceCode } }, update: {}, create: { source, sourceCode, nationalCategory, codes, note: 'Demo mapping — confirm with the regional bureau' } });
  }

  // Annex 3 conversion tables are not in the concept note: these rows are PLACEHOLDERS so the
  // conversion workflow can be exercised. Replace them with Tables ሀ, ለ and ሐ of the directive.
  if ((await prisma.legacyConversionRule.count()) === 0) {
    await prisma.legacyConversionRule.createMany({
      data: [
        { legalBasis: 'PROC_600_2000', legacyCategory: 'AUTOMOBILE', newCategory: 'B2', note: 'PLACEHOLDER — replace with Annex 3 Table ለ' },
        { legalBasis: 'PROC_600_2000', legacyCategory: 'MOTORCYCLE', newCategory: 'A3', note: 'PLACEHOLDER — replace with Annex 3 Table ለ' },
        { legalBasis: 'PROC_1074_2010', legacyCategory: 'PUBLIC_1', newCategory: 'D1', note: 'PLACEHOLDER — replace with Annex 3 Table ሐ' },
        { legalBasis: 'PROC_1074_2010', legacyCategory: 'DRY_CARGO_1', newCategory: 'C1', note: 'PLACEHOLDER — replace with Annex 3 Table ሐ' },
        { legalBasis: 'REG_362_1961', legacyCategory: 'GRADE_3', newCategory: 'B2', restrictionCode: '79(legacy)', note: 'PLACEHOLDER — replace with Annex 3 Table ሀ' },
      ],
    });
  }

  const nextYear = new Date();
  nextYear.setFullYear(nextYear.getFullYear() + 1);
  const vehicles = [
    { plateNumber: 'AA3-A12345', chassisNumber: 'CH-DEMO-0001', engineNumber: 'EN-0001', ownerName: 'Demo Government Office', use: VehicleUse.GOVERNMENT },
    { plateNumber: 'AA2-B54321', chassisNumber: 'CH-DEMO-0002', engineNumber: 'EN-0002', ownerName: 'Demo Private Owner', use: VehicleUse.PRIVATE },
    { plateNumber: 'AA1-T00001', chassisNumber: 'CH-DEMO-0003', engineNumber: 'EN-0003', ownerName: 'Demo Taxi Association', use: VehicleUse.TAXI },
    { plateNumber: 'CD-00123', chassisNumber: 'CH-DEMO-0004', engineNumber: 'EN-0004', ownerName: 'Demo Embassy', use: VehicleUse.DIPLOMATIC },
    { plateNumber: 'POL-0007', chassisNumber: 'CH-DEMO-0005', engineNumber: 'EN-0005', ownerName: 'Federal Police Commission', use: VehicleUse.POLICE },
  ];
  for (const v of vehicles) {
    await prisma.vehicle.upsert({ where: { plateNumber: v.plateNumber }, update: {}, create: { ...v, region: 'Addis Ababa', boloValidUntil: nextYear } });
  }

  // VLT meter register (W10.2): demo meters with a valid National Metrology Institute calibration.
  const calibratedAt = new Date();
  calibratedAt.setMonth(calibratedAt.getMonth() - 2);
  const calibrationValidUntil = new Date(calibratedAt);
  calibrationValidUntil.setMonth(calibrationValidUntil.getMonth() + 12);
  const meters: [string, string, string][] = [
    ['VLT-1', station.id, 'NMI-CAL-DEMO-0001'],
    ['VLT-I1', installer.id, 'NMI-CAL-DEMO-0002'],
    ['VLT-P1', police.id, 'NMI-CAL-DEMO-0003'],
  ];
  for (const [serialNumber, organizationId, certificateRef] of meters) {
    await prisma.vltMeter.upsert({ where: { serialNumber }, update: {}, create: { serialNumber, organizationId, certificateRef, model: 'Demo VLT meter', calibratedAt, calibrationValidUntil } });
  }

  console.log(`Seeded ${users.length} users (password: ${DEMO_PASSWORD}) and ${vehicles.length} vehicles.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
