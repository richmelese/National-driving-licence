/**
 * Built-in catalogue of every message the system sends. Each entry is the default text; the national
 * administrator can override the wording, the e-mail style and which channels are used
 * (NotificationTemplate rows). Placeholders are written {{variable}}.
 */

export type NotificationStyle = 'OFFICIAL' | 'FRIENDLY' | 'URGENT' | 'MINIMAL';
export const NOTIFICATION_STYLES: NotificationStyle[] = ['OFFICIAL', 'FRIENDLY', 'URGENT', 'MINIMAL'];

export type Audience = 'Driver' | 'Permit holder' | 'Complainant' | 'Staff';

export interface TemplateDef {
  key: string;
  group: string;
  name: string;
  /** When the message is sent. */
  trigger: string;
  audience: Audience;
  /** Variables the text may use, with a sample value for the preview. */
  vars: Record<string, string>;
  sms: string;
  emailSubject: string;
  email: string;
  style: NotificationStyle;
  /** Which channels are on by default. */
  channels: { sms: boolean; email: boolean };
  /** Security messages (one-time codes) cannot be switched off. */
  required?: boolean;
}

/** Always available in every template. */
export const COMMON_VARS: Record<string, string> = {
  name: 'Selam Tesfaye',
  senderName: 'Ministry of Logistics',
  supportPhone: '+251 11 000 0000',
  today: '2026-12-22',
};

const both = { sms: true, email: true };
const smsOnly = { sms: true, email: false };
const emailOnly = { sms: false, email: true };

export const TEMPLATES: TemplateDef[] = [
  // ───────── Licence status ─────────
  {
    key: 'licence.suspended', group: 'Licence', name: 'Licence suspended', audience: 'Driver', style: 'URGENT', channels: both,
    trigger: 'A licensing officer or the penalty system suspends a licence.',
    vars: { licenceNumber: 'DL-2019-0000040', reason: '12 penalty points within 12 months', until: '2027-03-22' },
    sms: 'Your driving licence {{licenceNumber}} is SUSPENDED until {{until}}. Reason: {{reason}}. Do not drive during this period.',
    emailSubject: 'Your driving licence {{licenceNumber}} is suspended',
    email: 'Dear {{name}},\n\nYour driving licence {{licenceNumber}} has been suspended until {{until}}.\n\nReason: {{reason}}\n\nYou must not drive any vehicle while the licence is suspended. Driving during a suspension is an offence.\n\nIf you believe this decision is wrong, you may file a complaint with the licensing authority.',
  },
  {
    key: 'licence.revoked', group: 'Licence', name: 'Licence revoked', audience: 'Driver', style: 'URGENT', channels: both,
    trigger: 'A licence is revoked (cancelled for good).',
    vars: { licenceNumber: 'DL-2019-0000040', reason: 'Court order' },
    sms: 'Your driving licence {{licenceNumber}} has been REVOKED. Reason: {{reason}}. You may no longer drive with it.',
    emailSubject: 'Your driving licence {{licenceNumber}} has been revoked',
    email: 'Dear {{name}},\n\nYour driving licence {{licenceNumber}} has been revoked.\n\nReason: {{reason}}\n\nThe licence can no longer be used. To drive again you must apply for a new licence when the law allows it.\n\nIf you believe this decision is wrong, you may file a complaint with the licensing authority.',
  },
  {
    key: 'licence.reinstated', group: 'Licence', name: 'Licence reinstated', audience: 'Driver', style: 'FRIENDLY', channels: both,
    trigger: 'A suspended licence is made active again.',
    vars: { licenceNumber: 'DL-2019-0000040', reason: 'Suspension period completed' },
    sms: 'Good news: your driving licence {{licenceNumber}} is ACTIVE again. You may drive.',
    emailSubject: 'Your driving licence {{licenceNumber}} is active again',
    email: 'Dear {{name}},\n\nYour driving licence {{licenceNumber}} is active again and you may drive.\n\nNote: {{reason}}\n\nDrive safely.',
  },
  {
    key: 'licence.expiry_reminder', group: 'Licence', name: 'Renewal reminder', audience: 'Driver', style: 'FRIENDLY', channels: both,
    trigger: 'Nightly, 30 days before a licence category expires.',
    vars: { licenceNumber: 'DL-2019-0000040', category: 'B2', expiresAt: '2027-01-21', days: '30' },
    sms: 'Reminder: your {{category}} licence category ({{licenceNumber}}) expires on {{expiresAt}}. Please renew at a licensing office with a valid medical certificate.',
    emailSubject: 'Reminder: your {{category}} licence expires on {{expiresAt}}',
    email: 'Dear {{name}},\n\nYour {{category}} licence category on licence {{licenceNumber}} expires on {{expiresAt}} — in {{days}} days.\n\nTo renew, visit a licensing office with your Fayda ID and a valid medical certificate. Renewing on time avoids a late-renewal test.',
  },
  {
    key: 'licence.tint_driver_status', group: 'Licence', name: 'Driver on tint permit lost licence', audience: 'Permit holder', style: 'URGENT', channels: smsOnly,
    trigger: 'A driver named on an active tint permit is suspended or revoked.',
    vars: { permitNumber: 'TP-2026-000012', licenceNumber: 'DL-2019-0000040', status: 'SUSPENDED' },
    sms: 'A driver named on tint permit {{permitNumber}} (licence {{licenceNumber}}) is now {{status}} and may not drive the vehicle.',
    emailSubject: 'A driver on tint permit {{permitNumber}} is {{status}}',
    email: 'Dear {{name}},\n\nThe driving licence {{licenceNumber}} of a driver named on your tint permit {{permitNumber}} is now {{status}}.\n\nThis person may not drive the vehicle until the licence is active again.',
  },

  // ───────── Applications and cards ─────────
  {
    key: 'application.received', group: 'Application', name: 'Application received', audience: 'Driver', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'A licensing officer opens an application.',
    vars: { applicationNumber: 'APP-2026-000231', type: 'renewal' },
    sms: 'Your {{type}} application {{applicationNumber}} was received. We will inform you of the decision.',
    emailSubject: 'Application {{applicationNumber}} received',
    email: 'Dear {{name}},\n\nWe have received your {{type}} application {{applicationNumber}}.\n\nIt will now be checked and decided by a licensing approver. We will tell you the result.',
  },
  {
    key: 'application.approved', group: 'Application', name: 'Application approved', audience: 'Driver', style: 'FRIENDLY', channels: both,
    trigger: 'A licensing approver approves an application.',
    vars: { applicationNumber: 'APP-2026-000231', type: 'renewal', licenceNumber: 'DL-2019-0000040' },
    sms: 'Your {{type}} application {{applicationNumber}} was APPROVED (licence {{licenceNumber}}). We will tell you when the card is ready for collection.',
    emailSubject: 'Application {{applicationNumber}} approved',
    email: 'Dear {{name}},\n\nCongratulations — your {{type}} application {{applicationNumber}} has been approved.\n\nLicence number: {{licenceNumber}}\n\nYour card will now be printed. We will send another message when it is ready for collection.',
  },
  {
    key: 'application.rejected', group: 'Application', name: 'Application rejected', audience: 'Driver', style: 'OFFICIAL', channels: both,
    trigger: 'A licensing approver rejects an application.',
    vars: { applicationNumber: 'APP-2026-000231', type: 'renewal', reason: 'Medical certificate has expired' },
    sms: 'Your {{type}} application {{applicationNumber}} was rejected: {{reason}}. You may complain to the licensing authority.',
    emailSubject: 'Decision on application {{applicationNumber}}',
    email: 'Dear {{name}},\n\nYour {{type}} application {{applicationNumber}} was not approved.\n\nReason: {{reason}}\n\nYou may correct the problem and apply again, or file a complaint with the licensing authority if you disagree.',
  },
  {
    key: 'application.card_ready', group: 'Application', name: 'Card ready for collection', audience: 'Driver', style: 'FRIENDLY', channels: both,
    trigger: 'The card printer prints the licence card.',
    vars: { applicationNumber: 'APP-2026-000231', licenceNumber: 'DL-2019-0000040' },
    sms: 'Your licence card ({{licenceNumber}}, application {{applicationNumber}}) is ready for collection. Bring your Fayda ID.',
    emailSubject: 'Your licence card is ready for collection',
    email: 'Dear {{name}},\n\nYour licence card {{licenceNumber}} (application {{applicationNumber}}) is printed and ready for collection.\n\nPlease bring your Fayda ID to the licensing office. Only you can collect the card.',
  },
  {
    key: 'application.card_collected', group: 'Application', name: 'Card collected', audience: 'Driver', style: 'MINIMAL', channels: smsOnly,
    trigger: 'The card is handed over to the driver.',
    vars: { licenceNumber: 'DL-2019-0000040', date: '2026-12-22' },
    sms: 'Your licence card {{licenceNumber}} was collected on {{date}}. If you did not collect it, contact the licensing office.',
    emailSubject: 'Licence card {{licenceNumber}} collected',
    email: 'Dear {{name}},\n\nYour licence card {{licenceNumber}} was collected on {{date}}.\n\nIf you did not collect it yourself, contact the licensing office immediately.',
  },

  // ───────── Tests ─────────
  {
    key: 'test.booked', group: 'Tests', name: 'Test booked', audience: 'Driver', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'A candidate is booked into a written or practical test session.',
    vars: { testType: 'Written', category: 'B2', when: 'Tue 23 Dec 2026, 09:00', centre: 'Addis Ababa Test Centre', room: 'room 2', language: 'Amharic' },
    sms: '{{testType}} test ({{category}}) booked: {{when}}, {{centre}} {{room}}, language {{language}}. Bring your Fayda ID.',
    emailSubject: 'Your {{testType}} test is booked for {{when}}',
    email: 'Dear {{name}},\n\nYour {{testType}} test for category {{category}} is booked.\n\nWhen: {{when}}\nWhere: {{centre}} {{room}}\nLanguage: {{language}}\n\nPlease arrive 30 minutes early and bring your Fayda ID.',
  },
  {
    key: 'test.reminder', group: 'Tests', name: 'Test tomorrow reminder', audience: 'Driver', style: 'FRIENDLY', channels: smsOnly,
    trigger: 'Every evening at 18:00, for tests booked the next day.',
    vars: { testType: 'Practical', category: 'B2', when: 'Tue 23 Dec 2026, 09:00', centre: 'Addis Ababa Test Centre' },
    sms: 'Reminder: your {{testType}} test ({{category}}) is tomorrow, {{when}}, at {{centre}}. Bring your Fayda ID.',
    emailSubject: 'Reminder: your {{testType}} test is tomorrow',
    email: 'Dear {{name}},\n\nThis is a reminder that your {{testType}} test for category {{category}} is tomorrow.\n\nWhen: {{when}}\nWhere: {{centre}}\n\nBring your Fayda ID. Good luck!',
  },
  {
    key: 'test.session_cancelled', group: 'Tests', name: 'Test session cancelled', audience: 'Driver', style: 'URGENT', channels: smsOnly,
    trigger: 'A test centre cancels a session that had candidates booked.',
    vars: { testType: 'written', when: 'Tue 23 Dec 2026, 09:00', centre: 'Addis Ababa Test Centre', reason: 'Power outage' },
    sms: 'Your {{testType}} test on {{when}} at {{centre}} is cancelled: {{reason}}. Please book another session.',
    emailSubject: 'Your test on {{when}} is cancelled',
    email: 'Dear {{name}},\n\nWe are sorry — your {{testType}} test on {{when}} at {{centre}} has been cancelled.\n\nReason: {{reason}}\n\nThis does not count as an attempt. Please book another session.',
  },
  {
    key: 'test.written_passed', group: 'Tests', name: 'Written test passed', audience: 'Driver', style: 'FRIENDLY', channels: smsOnly,
    trigger: 'A candidate passes the written test.',
    vars: { category: 'B2', score: '86', passMark: '80' },
    sms: 'Written test {{category}}: PASSED - {{score}}% (pass mark {{passMark}}%). You may now book the practical test.',
    emailSubject: 'You passed the written test ({{category}})',
    email: 'Dear {{name}},\n\nCongratulations — you passed the written test for category {{category}} with {{score}}% (pass mark {{passMark}}%).\n\nYou may now book the practical test.',
  },
  {
    key: 'test.written_failed', group: 'Tests', name: 'Written test not passed', audience: 'Driver', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'A candidate does not pass the written test.',
    vars: { category: 'B2', score: '64', passMark: '80', how: '' },
    sms: 'Written test {{category}}: NOT PASSED - {{score}}% (pass mark {{passMark}}%){{how}}. You may book a re-test.',
    emailSubject: 'Written test result ({{category}})',
    email: 'Dear {{name}},\n\nYou did not pass the written test for category {{category}}: {{score}}% (pass mark {{passMark}}%){{how}}.\n\nYou may book a re-test.',
  },
  {
    key: 'test.practical_passed', group: 'Tests', name: 'Practical test passed', audience: 'Driver', style: 'FRIENDLY', channels: smsOnly,
    trigger: 'A candidate passes the practical test.',
    vars: { category: 'B2', score: '82' },
    sms: 'Practical test {{category}}: PASSED (score {{score}}). You may now apply for your licence.',
    emailSubject: 'You passed the practical test ({{category}})',
    email: 'Dear {{name}},\n\nCongratulations — you passed the practical driving test for category {{category}} (score {{score}}).\n\nYou may now apply for your licence at a licensing office.',
  },
  {
    key: 'test.practical_failed', group: 'Tests', name: 'Practical test not passed', audience: 'Driver', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'A candidate does not pass the practical test.',
    vars: { category: 'B2', score: '55' },
    sms: 'Practical test {{category}}: NOT PASSED (score {{score}}). You may book a re-test.',
    emailSubject: 'Practical test result ({{category}})',
    email: 'Dear {{name}},\n\nYou did not pass the practical driving test for category {{category}} (score {{score}}).\n\nYou may book a re-test.',
  },
  {
    key: 'test.practical_incomplete', group: 'Tests', name: 'Practical test not completed', audience: 'Driver', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'A practical test is stopped for a reason that is not the candidate’s fault.',
    vars: { category: 'B2', reason: 'Vehicle breakdown' },
    sms: 'Practical test {{category}} could not be completed: {{reason}}. This does not count as a failed attempt; please book another session.',
    emailSubject: 'Practical test ({{category}}) not completed',
    email: 'Dear {{name}},\n\nYour practical test for category {{category}} could not be completed.\n\nReason: {{reason}}\n\nThis does not count as a failed attempt. Please book another session.',
  },

  // ───────── Window tint ─────────
  {
    key: 'tint.returned', group: 'Window tint', name: 'Tint application returned', audience: 'Permit holder', style: 'URGENT', channels: both,
    trigger: 'A screener returns a tint application for correction (SMS to the holder, e-mail to the submitter).',
    vars: { applicationNumber: 'TNT-2026-000045', note: 'Medical certificate is not signed', dueDate: '2026-12-29' },
    sms: 'Tint application {{applicationNumber}} was returned for correction: {{note}}. Correct and resubmit by {{dueDate}}.',
    emailSubject: 'Tint application {{applicationNumber}} needs correction',
    email: 'Hello,\n\nTint application {{applicationNumber}} was returned for correction.\n\nWhat to fix: {{note}}\n\nPlease correct and resubmit it by {{dueDate}}, or it will be closed.',
  },
  {
    key: 'tint.approved', group: 'Window tint', name: 'Tint application approved', audience: 'Permit holder', style: 'FRIENDLY', channels: smsOnly,
    trigger: 'The decision maker approves a tint application.',
    vars: { applicationNumber: 'TNT-2026-000045' },
    sms: 'Tint permit {{applicationNumber}} approved. Please pay within 7 days.',
    emailSubject: 'Tint application {{applicationNumber}} approved',
    email: 'Dear {{name}},\n\nYour tint permit application {{applicationNumber}} has been approved.\n\nPlease pay the permit fee within 7 days so the permit can be issued.',
  },
  {
    key: 'tint.not_approved', group: 'Window tint', name: 'Tint application not approved', audience: 'Permit holder', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'The decision maker refuses a tint application.',
    vars: { applicationNumber: 'TNT-2026-000045' },
    sms: 'Tint permit {{applicationNumber}} was not approved.',
    emailSubject: 'Decision on tint application {{applicationNumber}}',
    email: 'Dear {{name}},\n\nYour tint permit application {{applicationNumber}} was not approved.\n\nYou may file a complaint with the Ministry if you disagree.',
  },
  {
    key: 'tint.issued', group: 'Window tint', name: 'Tint permit issued', audience: 'Permit holder', style: 'FRIENDLY', channels: both,
    trigger: 'A tint permit is issued after payment.',
    vars: { permitNumber: 'TP-2026-000012', expiresAt: '2027-12-22' },
    sms: 'Tint permit {{permitNumber}} issued, valid until {{expiresAt}}.',
    emailSubject: 'Tint permit {{permitNumber}} issued',
    email: 'Dear {{name}},\n\nYour window tint permit {{permitNumber}} has been issued and is valid until {{expiresAt}}.\n\nKeep the certificate in the vehicle; traffic police can verify it by its QR code.',
  },
  {
    key: 'tint.ended', group: 'Window tint', name: 'Tint permit ended', audience: 'Permit holder', style: 'URGENT', channels: smsOnly,
    trigger: 'A tint permit is revoked or ended early.',
    vars: { permitNumber: 'TP-2026-000012', reason: 'Medical condition no longer applies' },
    sms: 'Tint permit {{permitNumber}} has been ended: {{reason}}',
    emailSubject: 'Tint permit {{permitNumber}} has ended',
    email: 'Dear {{name}},\n\nYour window tint permit {{permitNumber}} has been ended.\n\nReason: {{reason}}\n\nThe tint must be removed unless a new permit is issued.',
  },
  {
    key: 'tint.expiry_reminder', group: 'Window tint', name: 'Tint permit expiry reminder', audience: 'Permit holder', style: 'FRIENDLY', channels: smsOnly,
    trigger: 'Nightly, a set number of days before a tint permit expires.',
    vars: { permitNumber: 'TP-2026-000012', days: '30', expiresAt: '2027-01-21' },
    sms: 'Tint permit {{permitNumber}} expires in {{days}} days ({{expiresAt}}).',
    emailSubject: 'Tint permit {{permitNumber}} expires on {{expiresAt}}',
    email: 'Dear {{name}},\n\nYour window tint permit {{permitNumber}} expires in {{days}} days, on {{expiresAt}}.\n\nApply for a renewal in time if you still need it.',
  },

  // ───────── Complaints and penalties ─────────
  {
    key: 'complaint.received', group: 'Complaints', name: 'Complaint received', audience: 'Complainant', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'A complaint is registered.',
    vars: { number: 'CMP-2026-000019', dueDate: '2027-01-05' },
    sms: 'Complaint {{number}} received. A decision is due by {{dueDate}}.',
    emailSubject: 'Complaint {{number}} received',
    email: 'Dear {{name}},\n\nWe have received your complaint {{number}}.\n\nA decision is due by {{dueDate}}. We will inform you of the outcome.',
  },
  {
    key: 'complaint.decided', group: 'Complaints', name: 'Complaint decided', audience: 'Complainant', style: 'OFFICIAL', channels: smsOnly,
    trigger: 'A decision is recorded on a complaint.',
    vars: { number: 'CMP-2026-000019', decision: 'Upheld — the fee will be refunded' },
    sms: 'Decision on complaint {{number}}: {{decision}}. If you disagree you may escalate it.',
    emailSubject: 'Decision on complaint {{number}}',
    email: 'Dear {{name}},\n\nA decision has been made on your complaint {{number}}.\n\nDecision: {{decision}}\n\nIf you disagree, you may escalate it to the next level.',
  },
  {
    key: 'penalty.recorded', group: 'Penalties', name: 'Offence recorded', audience: 'Driver', style: 'URGENT', channels: smsOnly,
    trigger: 'Traffic police record an offence with penalty points.',
    vars: { description: 'Speeding 20 km/h over the limit', points: '3', total: '7', months: '12' },
    sms: 'Offence recorded: {{description}} ({{points}} points). Total in {{months}} months: {{total}}.',
    emailSubject: 'Offence recorded on your licence',
    email: 'Dear {{name}},\n\nAn offence has been recorded on your driving licence.\n\nOffence: {{description}}\nPoints: {{points}}\nTotal in the last {{months}} months: {{total}}\n\nToo many points lead to suspension of the licence.',
  },

  // ───────── Staff alerts ─────────
  {
    key: 'staff.account_created', group: 'Staff', name: 'Staff account created', audience: 'Staff', style: 'OFFICIAL', channels: emailOnly,
    trigger: 'The administrator creates a user account.',
    vars: { email: 'officer@aa.gov.et', role: 'L1 Licensing officer' },
    sms: 'Your account {{email}} ({{role}}) was created. Sign in with the password given by your administrator.',
    emailSubject: 'Your account has been created',
    email: 'Dear {{name}},\n\nAn account has been created for you in the National Driver Licensing & Window Tint Permit System.\n\nSign-in e-mail: {{email}}\nRole: {{role}}\n\nYour administrator will give you the first password. You will be asked to change it when you sign in.',
  },
  {
    key: 'staff.tint_overdue', group: 'Staff', name: 'Tint application overdue', audience: 'Staff', style: 'URGENT', channels: emailOnly,
    trigger: 'Hourly, when a tint application passes its deadline at a stage.',
    vars: { applicationNumber: 'TNT-2026-000045', stage: 'pending screening', dueDate: '2026-12-20' },
    sms: 'Tint application {{applicationNumber}} is overdue at {{stage}} (due {{dueDate}}). Please act on it now.',
    emailSubject: 'Overdue: tint application {{applicationNumber}}',
    email: 'Hello {{name}},\n\nTint application {{applicationNumber}} is overdue at {{stage}} (due {{dueDate}}).\n\nPlease act on it now.',
  },
  {
    key: 'staff.tint_overdue_supervisor', group: 'Staff', name: 'Tint overdue — supervisor', audience: 'Staff', style: 'URGENT', channels: emailOnly,
    trigger: 'Same as above, sent to the supervisor of the responsible role.',
    vars: { applicationNumber: 'TNT-2026-000045', stage: 'pending screening', dueDate: '2026-12-20', responsible: 'regional screener' },
    sms: 'Tint application {{applicationNumber}} is overdue at {{stage}} (due {{dueDate}}). Follow up with the responsible {{responsible}}.',
    emailSubject: 'Supervisor alert: {{applicationNumber}} is overdue',
    email: 'Hello {{name}},\n\nTint application {{applicationNumber}} is overdue at {{stage}} (due {{dueDate}}).\n\nSupervisor alert: please follow up with the responsible {{responsible}}.',
  },
  {
    key: 'staff.tint_volume_alert', group: 'Staff', name: 'Unusual tint volume', audience: 'Staff', style: 'URGENT', channels: emailOnly,
    trigger: 'Medical or special-case tint applications pass the 30-day threshold.',
    vars: { count: '26', permitType: 'medical', threshold: '25' },
    sms: 'Alert: {{count}} {{permitType}} tint applications in the last 30 days (threshold {{threshold}}).',
    emailSubject: 'Alert: unusual number of {{permitType}} tint applications',
    email: 'Hello {{name}},\n\n{{count}} {{permitType}} tint applications were made in the last 30 days (threshold {{threshold}}).\n\nPlease review them for possible abuse.',
  },
  {
    key: 'staff.legacy_forged', group: 'Staff', name: 'Forged legacy licence seized', audience: 'Staff', style: 'URGENT', channels: emailOnly,
    trigger: 'A legacy licence is marked as forged.',
    vars: { legacyNumber: 'AA-1998-55321', legalBasis: 'Proclamation 600/2008', holderName: 'Abebe Kebede', region: 'Addis Ababa', note: '' },
    sms: 'FORGED legacy licence {{legacyNumber}} (holder {{holderName}}, {{region}}) was seized.',
    emailSubject: 'Forged legacy licence {{legacyNumber}} seized',
    email: 'Hello {{name}},\n\nLegacy licence {{legacyNumber}} ({{legalBasis}}, holder {{holderName}}, {{region}}) was found to be FORGED and was seized.\n\n{{note}}',
  },
  {
    key: 'staff.institution_status', group: 'Staff', name: 'Institution suspended / reinstated', audience: 'Staff', style: 'OFFICIAL', channels: emailOnly,
    trigger: 'The Ministry suspends or reinstates a training institution or test centre.',
    vars: { orgName: 'Abay Driving School', action: 'suspended', reason: 'Expired accreditation' },
    sms: '{{orgName}} has been {{action}} by the Ministry of Logistics: {{reason}}',
    emailSubject: '{{orgName}} has been {{action}}',
    email: 'Hello {{name}},\n\n{{orgName}} has been {{action}} by the Ministry of Logistics.\n\nReason: {{reason}}',
  },

  // ───────── Security codes ─────────
  {
    key: 'security.signin_code', group: 'Security', name: 'Sign-in code', audience: 'Staff', style: 'MINIMAL', channels: emailOnly, required: true,
    trigger: 'A user signs in and two-step verification asks for a code.',
    vars: { code: '483920', minutes: '10' },
    sms: 'Your sign-in code is {{code}}. It expires in {{minutes}} minutes. Never share it.',
    emailSubject: 'Your sign-in code: {{code}}',
    email: 'Your sign-in code is {{code}}.\n\nIt expires in {{minutes}} minutes. Never share it with anyone, including staff.',
  },
  {
    key: 'security.fayda_code', group: 'Security', name: 'Fayda one-time code', audience: 'Driver', style: 'MINIMAL', channels: smsOnly, required: true,
    trigger: 'A licensing officer starts Fayda verification of a person.',
    vars: { code: '271604' },
    sms: 'Fayda: your one-time code is {{code}}. It expires in 5 minutes. Share it only with the licensing officer registering you.',
    emailSubject: 'Fayda one-time code',
    email: 'Your Fayda one-time code is {{code}}.\n\nIt expires in 5 minutes. Share it only with the licensing officer registering you.',
  },
];

export const TEMPLATE_BY_KEY = new Map(TEMPLATES.map((t) => [t.key, t]));

/** Replaces {{var}} with its value; unknown placeholders become empty. */
export function fill(text: string, vars: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{\{\s*([a-zA-Z][\w]*)\s*\}\}/g, (_, k: string) => {
    const v = vars[k];
    return v === null || v === undefined ? '' : String(v);
  });
}

/** Placeholders used in a text that the template does not offer. */
export function unknownVars(text: string, def: TemplateDef): string[] {
  const allowed = new Set([...Object.keys(def.vars), ...Object.keys(COMMON_VARS)]);
  const found = [...text.matchAll(/\{\{\s*([a-zA-Z][\w]*)\s*\}\}/g)].map((m) => m[1]!);
  return [...new Set(found.filter((k) => !allowed.has(k)))];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const STYLE_THEME: Record<NotificationStyle, { bar: string; accent: string; label: string; tag: string }> = {
  OFFICIAL: { bar: '#0f4c3a', accent: '#c9a227', label: 'Official notice', tag: '#e8f2ee' },
  FRIENDLY: { bar: '#1f7a5a', accent: '#2f9e75', label: 'Good to know', tag: '#e6f6ef' },
  URGENT: { bar: '#b42318', accent: '#b42318', label: 'Action required', tag: '#fdecea' },
  MINIMAL: { bar: '#344054', accent: '#344054', label: '', tag: '#f2f4f7' },
};

/** Builds the HTML e-mail for a style. Used for the admin preview and handed to the mail provider. */
export function emailHtml(style: NotificationStyle, subject: string, body: string, s: { senderName: string; emailFooter: string; supportPhone: string }): string {
  const t = STYLE_THEME[style] ?? STYLE_THEME.OFFICIAL;
  const paragraphs = esc(body)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.6">${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
  const header =
    style === 'MINIMAL'
      ? `<div style="padding:18px 28px 0;font-weight:700;color:#101828">${esc(s.senderName)}</div>`
      : `<div style="background:${t.bar};color:#fff;padding:20px 28px"><div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.8">${esc(t.label)}</div><div style="font-size:18px;font-weight:700;margin-top:4px">${esc(s.senderName)}</div></div><div style="height:4px;background:linear-gradient(90deg,#078930 33%,#fcdd09 33% 66%,#da121a 66%)"></div>`;
  const support = s.supportPhone ? `<br>Help line: ${esc(s.supportPhone)}` : '';
  return `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:Segoe UI,Arial,sans-serif;color:#1d2939"><div style="max-width:600px;margin:24px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e4e7ec">${header}<div style="padding:24px 28px"><h1 style="font-size:20px;margin:0 0 16px;color:${style === 'URGENT' ? t.accent : '#101828'}">${esc(subject)}</h1>${paragraphs}</div><div style="padding:16px 28px;background:${t.tag};font-size:12px;color:#475467">${esc(s.emailFooter)}${support}</div></div></body></html>`;
}
