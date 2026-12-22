/**
 * Exam content seed (development): national topics and sample sign / picture questions.
 *
 * The questions are adapted from the sister project's seed-image-questions.ts and
 * seed-prompt-image-questions.ts (military wording removed). The source has English, Amharic,
 * Afaan Oromoo and Tigrinya only; Afaraf and Af Soomaali are missing, so — under the six-language
 * rule — the questions stay DRAFT (author: author@mol.gov.et) until translators complete them.
 * No translation is invented here. Idempotent: upsert by code; a question that already left DRAFT
 * (in review, approved or retired) is never overwritten.
 */
import { Prisma, PrismaClient, QuestionOptionLayout, QuestionStatus } from '@prisma/client';

type L = { en: string; am?: string; om?: string; aa?: string; so?: string; ti?: string };

interface SeedQuestion {
  code: string;
  topic: string;
  text: L;
  imageUrl?: string;
  /** Option texts per language ('' for an image-only option). */
  options: { text?: L; image?: string }[];
  correctIndex: number;
  explanation: L;
  layout: QuestionOptionLayout;
}

export const NATIONAL_TOPICS = [
  {
    code: 'ROAD_SIGNS',
    codePrefix: 'SIGNS',
    order: 1,
    icon: 'sign',
    color: 'sky',
    name: { en: 'Road signs and signals', am: 'የመንገድ ምልክቶችና ማሳወቂያዎች', om: 'Asxaa fi Mallattoolee Daandii', ti: 'ናይ መንገዲ ምልክታትን ምልክታትን' },
    description: { en: 'Regulatory, warning, priority and information signs; road markings; traffic lights.' },
  },
  {
    code: 'TRAFFIC_RULES',
    codePrefix: 'RULES',
    order: 2,
    icon: 'book',
    color: 'violet',
    name: { en: 'Traffic rules and right of way', am: 'የትራፊክ ደንቦችና ቅድሚያ የመስጠት መብት', om: 'Seera Tiraafikaa fi Mirga Dursi Kennuu', ti: 'ሕግታት ትራፊክን መሰል ቅድሚትን' },
    description: { en: 'Speed limits, lane discipline, intersections, overtaking, parking.' },
  },
  {
    code: 'SAFETY_MECHANICS',
    codePrefix: 'SAFETY',
    order: 3,
    icon: 'wrench',
    color: 'amber',
    name: { en: 'Vehicle mechanics and safety', am: 'የተሽከርካሪ ሜካኒክስና ደህንነት', om: 'Makaaniksii fi Nageenya Konkolaataa', ti: 'ሜካኒክስ ተሽከርካሪን ድሕንነትን' },
    description: { en: 'Braking systems, preventive maintenance, tyres, loads and safe driving.' },
  },
  { code: 'FIRST_AID', codePrefix: 'AID', order: 4, icon: 'heart', color: 'rose', name: { en: 'First aid and accident procedure', am: 'የመጀመሪያ ህክምና እርዳታ' }, description: { en: 'Securing an accident scene, calling for help, basic first aid.' } },
  { code: 'GENERAL', codePrefix: 'GEN', order: 5, icon: 'book', color: 'slate', name: { en: 'General knowledge', am: 'አጠቃላይ ዕውቀት' }, description: { en: 'Starter questions not yet classified into a national topic.' } },
];

const img = (file: string) => ({ image: `/signs/${file}` });

export const SEED_QUESTIONS: SeedQuestion[] = [
  {
    code: 'Q-SIGNS-IMG-001',
    topic: 'ROAD_SIGNS',
    layout: QuestionOptionLayout.GRID,
    text: {
      en: 'Which of the following signs indicates that oncoming traffic has priority (you must give way to oncoming vehicles)?',
      am: 'ከሚከተሉት ምልክቶች መካከል ከፊት ለሚመጣ ተሽከርካሪ ቅድሚያ መስጠት እንዳለብህ የሚያመለክተው የትኛው ነው?',
      om: 'Mallattoolee armaan gadii keessaa konkolaataa fuulduraa dhufuuf dursa kennisiisu kami?',
      ti: 'ካብዞም ዝስዕቡ ምልክታት ናይ ቅድሚት ንዝመጽእ መኪና ቀዳምነት ክትህብ ዘገድድ ኣየናይ እዩ?',
    },
    options: [img('yield-to-oncoming.svg'), img('priority-over-oncoming.svg'), img('yield-sign.svg'), img('stop-sign.svg')],
    correctIndex: 0,
    explanation: {
      en: 'Sign A (red circle with a red arrow pointing forward) requires you to give way to oncoming traffic. Sign B indicates priority over oncoming traffic.',
      am: 'ምልክት ሀ (ቀይ ቀስት ወደፊት ያለው ቀይ ክብ) ለሚመጣው ተሽከርካሪ ቅድሚያ መስጠት እንዳለብህ ያዛል። ምልክት ለ የቅድሚያ መብት እንዳለህ ያሳያል።',
      om: 'Mallattoon A konkolaataa fuulduraa dhufuuf dursa kennuu qabda jedha.',
      ti: 'ምልክት ሀ ንዝመጽእ መኪና ቀዳምነት ምሃብ ግቡእ ምዃኑ የረድእ።',
    },
  },
  {
    code: 'Q-SIGNS-IMG-002',
    topic: 'ROAD_SIGNS',
    layout: QuestionOptionLayout.GRID,
    text: {
      en: 'Which sign indicates a mandatory roundabout ahead where traffic moves in a circular direction?',
      am: 'ክብ አደባባይ መኖሩንና በክብ አቅጣጫ ብቻ መዞር ግዴታ መሆኑን የሚያሳየው ምልክት የትኛው ነው?',
      om: 'Mallattoolee armaan gadii keessaa rundaabawutii fi naanna’anii darbuu kan dirqisiisu kami?',
      ti: 'ናይ ዙርያ ኣደባባይን ብክቢ ምንቅስቓስ ግዴታ ምዃኑን ዘመልክት ምልክት ኣየናይ እዩ?',
    },
    options: [img('roundabout.svg'), img('mandatory-left.svg'), img('mandatory-straight.svg'), img('mandatory-right.svg')],
    correctIndex: 0,
    explanation: {
      en: 'The blue circular sign with three rotating white arrows designates a compulsory roundabout junction.',
      am: 'ሰማያዊ ክብ ውስጥ ሶስት ተዘዋዋሪ ቀስቶች ያሉት ምልክት የግዴታ ክብ አደባባይ መሆኑን ያመለክታል።',
      om: 'Mallattoon naanna’uu rundaabawutii agarsiisa.',
      ti: 'ክብ ኣደባባይ ዘመልክት ምልክት እዩ።',
    },
  },
  {
    code: 'Q-SIGNS-IMG-003',
    topic: 'ROAD_SIGNS',
    layout: QuestionOptionLayout.GRID,
    // Adapted: the source asked about "heavy military transport trucks"; national wording: heavy goods vehicles.
    text: {
      en: 'Which of the following signs prohibits the entry of heavy goods vehicles?',
      am: 'ከባድ የጭነት ተሽከርካሪዎች እንዳይገቡ በጥብቅ የተከለከለ መሆኑን የሚያመለክተው የትኛው ነው?',
      om: 'Konkolaattonni fe’umsaa gurguddoon akka hin galle kan dhorku mallattoo kami?',
      ti: 'ከበድቲ መካይን ናይ ጽዕነት ንኸይኣትዋ ዝኽልክል ምልክት ኣየናይ እዩ?',
    },
    options: [
      img('no-trucks.svg'),
      img('no-entry.svg'),
      img('speed-50.svg'),
      { text: { en: 'None of the above', am: 'ከላይ ከተጠቀሱት ውስጥ የለም', om: 'Kan armaan olii keessaa tokkollee miti', ti: 'ካብቶም ላዕሊ ዝተጠቕሱ ዋላ ሓደ ኣይኮነን' } },
    ],
    correctIndex: 0,
    explanation: {
      en: 'Sign A shows a heavy goods vehicle in a red prohibition circle, prohibiting trucks. Sign B prohibits all entry.',
      am: 'ምልክት ሀ በውስጡ የጭነት መኪና ያለበት ቀይ ክልከላ ክብ ሲሆን የጭነት መኪናዎች እንዳይገቡ ይከለክላል።',
      om: 'Mallattoon A konkolaattota fe’umsaa dhowwa.',
      ti: 'ምልክት ሀ ንናይ ጽዕነት መካይን ዝኽልክል እዩ።',
    },
  },
  {
    code: 'Q-SIGNS-IMG-004',
    topic: 'ROAD_SIGNS',
    layout: QuestionOptionLayout.GRID,
    text: {
      en: 'Which of the following signs indicates the end of all speed restrictions and passing prohibitions?',
      am: 'ቀደም ሲል የተጣሉ የፍጥነት ገደቦችና ክልከላዎች በሙሉ ማብቃታቸውን የሚያመለክተው የትኛው ነው?',
      om: 'Mallattoolee armaan gadii keessaa dhuma daangaa saffisaa fi dhorkaa hunda kan agarsiisu kami?',
      ti: 'ኩሎም ናይ ፍጥነት ቀይድታትን ክልከላታትን ምውዳኦም ዘመልክት ምልክት ኣየናይ እዩ?',
    },
    options: [img('end-of-restrictions.svg'), img('speed-50.svg'), img('no-entry.svg'), img('yield-sign.svg')],
    correctIndex: 0,
    explanation: {
      en: 'The white circle with black diagonal stripes cancels all previously posted prohibitions and maximum speed limits.',
      am: 'ነጭ ክብ ላይ ሰያፍ ጥቁር መስመሮች ያሉት ምልክት ቀደም ሲል የተጣሉ ክልከላዎችንና የፍጥነት ገደቦችን በሙሉ ያነሳል።',
      om: 'Mallattoon kun dhuma dhorkaa hunda agarsiisa.',
      ti: 'ምልክት መወዳእታ ኩሎም ክልከላታት እዩ።',
    },
  },
  {
    code: 'Q-RULES-PIC-001',
    topic: 'TRAFFIC_RULES',
    layout: QuestionOptionLayout.LIST,
    imageUrl: '/signs/diagram-intersection-priority.svg',
    text: {
      en: 'In the intersection scenario illustrated in the diagram above, which vehicle has the legal right-of-way to proceed first?',
      am: 'በሥዕሉ ላይ በሚታየው የመስቀለኛ መንገድ ሁኔታ መሠረት መጀመሪያ የማለፍ ሕጋዊ የቅድሚያ መብት ያለው የትኛው ተሽከርካሪ ነው?',
      om: "Haala daandii qaxxaamuraa fakkicha irratti mul'atu keessatti konkolaataan dursa darbuuf mirga seeraa qabu kami?",
      ti: 'ኣብቲ ስእሊ ዝርአ ዘሎ ናይ መስቀላዊ መንገዲ ኩነታት፡ ቀዳምነት ናይ ምሕላፍ ሕጋዊ መሰል ዘለዎ ኣየናይ መኪና እዩ?',
    },
    options: [
      { text: { en: 'Vehicle 1 (blue car) — continuing straight on the priority road', am: 'ተሽከርካሪ 1 (ሰማያዊ መኪና) — በዋናው የቅድሚያ መንገድ ላይ ቀጥ ብሎ የሚጓዝ', om: 'Konkolaataa 1 (Konkolaataa cuquliisa) — daandii dursa qabu irratti qajeeltee kan deemu', ti: 'መኪና 1 (ሰማያዊ መኪና) — ኣብቲ ቀዳምነት ዘለዎ ቀንዲ መንገዲ ቀጥታ ዝኸይድ' } },
      { text: { en: 'Vehicle 2 (red car) — turning left across oncoming traffic', am: 'ተሽከርካሪ 2 (ቀይ መኪና) — ተቃራኒ አቅጣጫን አቋርጦ ወደ ግራ የሚታጠፍ', om: 'Konkolaataa 2 (Konkolaataa diimaa) — gara bitaatti kan garagalu', ti: 'መኪና 2 (ቀይሕ መኪና) — ንቕድሚት ዝመጽእ መንገዲ ቆሪጹ ናብ ጸጋም ዝጥወ' } },
      { text: { en: 'Vehicle 3 (green truck) — waiting behind the yield line on the secondary road', am: 'ተሽከርካሪ 3 (አረንጓዴ የጭነት መኪና) — በሁለተኛ ደረጃ መንገድ ላይ የቅድሚያ ስጥ መስመር ይዞ የሚጠብቅ', om: 'Konkolaataa 3 (Konkolaataa magariisa) — sarara eeggannoo duuba kan dhaabbate', ti: 'መኪና 3 (ቀጠልያ መኪና) — ኣብ ካልኣይ ደረጃ መንገዲ ድሕሪ ናይ ምሕላፍ መስመር ዘሎ' } },
      { text: { en: 'Whichever vehicle reached the intersection first', am: 'ቀድሞ የመስቀለኛ መንገዱ ወሰን ላይ የደረሰው ተሽከርካሪ', om: 'Konkolaataa dura qaxxaamura sana gahe kamiiyyuu', ti: 'ቀዲሙ ናብቲ መስቀላዊ መንገዲ ዝበጽሐ መኪና' } },
    ],
    correctIndex: 0,
    explanation: {
      en: 'Vehicle 1 travels straight on the designated priority road and has right-of-way over Vehicle 2 (turning across opposing traffic) and Vehicle 3 (at the yield line).',
      am: 'ተሽከርካሪ 1 የቅድሚያ መብት ባለው ዋና መንገድ ላይ ቀጥ ብሎ ስለሚጓዝ ከሌሎቹ ተሽከርካሪዎች ቀድሞ ያልፋል።',
      om: 'Konkolaataan 1 daandii dursa qabu irra qajeeltee waan deemuuf dursa darba.',
      ti: 'መኪና 1 ኣብቲ ቀዳምነት ዘለዎ ቀንዲ መንገዲ ቀጥታ ስለዝጓዓዝ ቀዲሙ ናይ ምሕላፍ መሰል ኣለዎ።',
    },
  },
  {
    code: 'Q-SIGNS-PIC-001',
    topic: 'ROAD_SIGNS',
    layout: QuestionOptionLayout.LIST,
    imageUrl: '/signs/slippery-road.svg',
    text: {
      en: 'What hazard does the road sign shown above warn the driver about?',
      am: 'ከላይ በምስሉ የሚታየው የማስጠንቀቂያ ምልክት ለአሽከርካሪው ምን ዓይነት የመንገድ አደጋን ያሳውቃል?',
      om: "Mallattoon of eeggannoo armaan olitti mul'atu balaa akkamii konkolaachisaa akeekkachiisa?",
      ti: 'ኣብ ላዕሊ ብምስሊ ዝርአ ዘሎ ምልክት ንዘዋሪ እንታይ ዓይነት ሓደጋ መንገዲ የጠንቅቕ?',
    },
    options: [
      { text: { en: 'Slippery road surface ahead; reduce speed, increase following distance and avoid abrupt braking', am: 'ወደፊት የሚያዳልጥ የመንገድ ገጽታ አለ፤ ፍጥነትህን ቀንስ፣ የርቀት ክፍተት ጠብቅ እና ድንገተኛ ፍሬን ከመያዝ ተቆጠብ', om: "Daandii mucucaatu fuuldura jira፤ saffisa hir'isi, fageenya eeggadhu, fi tasa firii qabachuu irraa of qusadhu", ti: 'ኣብ ቅድሚት ዘንሸራትት መንገዲ ኣሎ፤ ፍጥነትካ ኣጉድል፣ ርሕቐት ሓሉ፣ ድንገታዊ ፍሬን ካብ ምሓዝ ተቖጠብ' } },
      { text: { en: 'Winding road with dangerous consecutive hairpin curves ahead', am: 'ተከታታይ አደገኛ ጠመዝማዛ መንገዶች ወደፊት አሉ', om: 'Daandii micciiramaa balaa qabu fuuldura jira', ti: 'ተኸታታሊ በላሕቲ ጒብጥታት ዘለዎ መንገዲ ኣብ ቅድሚት ኣሎ' } },
      { text: { en: 'Loose gravel or stone chippings on the road surface', am: 'የተበታተኑ ጠጠሮችና ድንጋዮች በመንገዱ ላይ አሉ', om: 'Cirracha daandii irra jiru', ti: 'ዝተበታተነ ሑጻን ጸጸርን ኣብቲ መንገዲ ኣሎ' } },
      { text: { en: 'End of dual carriageway and lane narrowing', am: 'ባለ ሁለት አቅጣጫ የተከፈለ መንገድ ማብቂያና የመንገድ መጥበብ', om: 'Dhuma daandii guddaa fi daandiin dhiphachuu', ti: 'መወዳእታ ናይ ክልተ ኣንፈት መንገዲን ምጽባብን' } },
    ],
    correctIndex: 0,
    explanation: {
      en: 'The triangular warning sign shows a skidding vehicle: reduced grip from rain, mud, oil or frost. Brake gently and slow down.',
      am: 'ምልክቱ የሚያዳልጥ መንገድ መኖሩን ያሳያል፤ አሽከርካሪዎች እንዳይንሸራተቱ ፍጥነት መቀነስና ድንገተኛ ፍሬን አለመያዝ አለባቸው።',
      om: "Mallattoon kun daandii mucucaatu agarsiisa፤ saffisa hir'isuun dirqama.",
      ti: 'እዚ ምልክት ዘንሸራትት መንገዲ ከምዘሎ ዘጠንቅቕ እዩ፤ ፍጥነትካ ምጉዳል የድሊ።',
    },
  },
  {
    code: 'Q-SAFETY-PIC-001',
    topic: 'SAFETY_MECHANICS',
    layout: QuestionOptionLayout.LIST,
    imageUrl: '/signs/steep-descent.svg',
    text: {
      en: 'When encountering the steep descent road sign shown above, what is the safest driving procedure?',
      am: 'ከላይ የሚታየውን ከፍተኛ ቁልቁለት የሚያሳየውን የመንገድ ምልክት ሲያጋጥምህ ደህንነቱ የተጠበቀው የአነዳድ ዘዴ ምንድን ነው?',
      om: "Mallattoo bu'iinsa ulfaataa armaan olitti mul'atu yoo argitu akkaataan oofuu nageenya qabu maali?",
      ti: 'ኣብ ላዕሊ ዝርአ ዘሎ ናይ ቁልቁለት ምልክት ምስዘጋጥመካ ዝበለጸ ናይ ምዝዋር ሜላ እንታይ እዩ?',
    },
    options: [
      { text: { en: 'Shift into a lower gear to use engine braking; avoid riding the brake pedal to prevent brake fade', am: 'የፍሬን መዳከምን (Brake Fade) ለመከላከል ዝቅተኛ ማርሽ አስገብተህ በሞተር ፍሬን ተጠቀም፤ እግርህን ያለማቋረጥ ፍሬን ላይ አታሳርፍ', om: 'Giyaarii gadi aanaatti jijjiiruun humna motoraatiin fayyadami፤ firiin akka hin dadhabneef itti fufiinsaan hin dhiibin', ti: 'ፍሬን ከይደክም ናብ ትሑት ማርሽ ኣእቲኻ ብሞተር ፍሬን ተጠቐም፤ ቀጻሊ ፍሬን ኣይትሓዝ' } },
      { text: { en: 'Shift into neutral (coast out of gear) to save fuel', am: 'ነዳጅ ለመቆጠብ ማርሹን አውጥተህ (Neutral) በከፍተኛ ፍጥነት ተንከባለል', om: 'Bobaa qusachuuf gara niwutiraaliitti jijjiiri', ti: 'ነዳዲ ንምቁጣብ ማርሽ ኣውጺእካ (Neutral) ምዝዋር' } },
      { text: { en: 'Switch off the engine to descend quietly and cool the radiator', am: 'ተሽከርካሪው በጸጥታ እንዲወርድ ሞተሩን አጥፋ', om: 'Motora dhaamsi', ti: 'ሞተር ኣጥፊእካ ቁልቁል ምውራድ' } },
      { text: { en: 'Keep the highest gear engaged and pump the handbrake continuously', am: 'በከፍተኛ ማርሽ እያሽከረከርክ የእጅ ፍሬኑን በተደጋጋሚ ሳብ', om: "Giyaarii ol'aanaa qabadhuu firii harkaatiin fayyadami", ti: 'ልዑል ማርሽ ሒዝካ ናይ ኢድ ፍሬን ምጥቃም' } },
    ],
    correctIndex: 0,
    explanation: {
      en: 'Continuous braking on a steep descent overheats the brakes until they fade. Engage a low gear and use engine braking.',
      am: 'ቁልቁለት ላይ ፍሬን ያለማቋረጥ መያዝ ፍሬኑ እንዲግልና እንዳይሰራ ያደርጋል። ዝቅተኛ ማርሽ መጠቀም ወሳኝ ነው።',
      om: "Bu'iinsa irratti giyaarii gadi aanaa fayyadamuun dursa qaba.",
      ti: 'ኣብ ቁልቁለት ትሑት ማርሽ ምጥቃም ፍሬን ከይቃጸል ይሕግዝ።',
    },
  },
];

const TRANSLATED = ['am', 'om', 'aa', 'so', 'ti'] as const;

export async function seedExamContent(prisma: PrismaClient) {
  for (const t of NATIONAL_TOPICS) {
    await prisma.questionTopic.upsert({
      where: { code: t.code },
      update: {},
      create: { code: t.code, codePrefix: t.codePrefix, name: t.name, description: t.description, icon: t.icon, color: t.color, order: t.order },
    });
  }
  const author = await prisma.user.findUnique({ where: { email: 'author@mol.gov.et' } });
  if (!author) return;
  let created = 0;
  let updated = 0;
  for (const q of SEED_QUESTIONS) {
    const translations: Record<string, { text: string; options: string[]; explanation: string }> = {};
    for (const l of TRANSLATED) {
      const text = q.text[l];
      const explanation = q.explanation[l];
      const options = q.options.map((o) => (o.text ? o.text[l] : ''));
      if (text && explanation && options.every((o, i) => o !== undefined && (o !== '' || !!q.options[i].image))) translations[l] = { text, options: options as string[], explanation };
    }
    const data = {
      topic: q.topic,
      text: q.text.en,
      textAm: q.text.am ?? null,
      options: q.options.map((o) => o.text?.en ?? ''),
      optionImages: q.options.some((o) => o.image) ? q.options.map((o) => o.image ?? '') : [],
      optionLayout: q.layout,
      imageUrl: q.imageUrl ?? null,
      correctIndex: q.correctIndex,
      explanation: q.explanation.en,
      translations,
      legalSource: null,
    };
    const existing = await prisma.question.findUnique({ where: { code: q.code } });
    if (!existing) {
      // Afaraf and Af Soomaali are missing in the source: DRAFT until translated, then normal review.
      await prisma.question.create({ data: { ...data, code: q.code, status: QuestionStatus.DRAFT, active: false, authorId: author.id } });
      created++;
    } else if (existing.status === QuestionStatus.DRAFT && existing.authorId === author.id) {
      // Refresh the seeded English/am/om/ti text, keeping any Afar / Somali translation added since.
      const kept = (existing.translations ?? {}) as Record<string, Prisma.InputJsonValue>;
      await prisma.question.update({ where: { id: existing.id }, data: { ...data, translations: { ...kept, ...translations } } });
      updated++;
    }
  }
  console.log(`Exam content: ${NATIONAL_TOPICS.length} topics, ${created} sample question(s) created, ${updated} refreshed (DRAFT: Afaraf and Af Soomaali missing in the source)`);
}
