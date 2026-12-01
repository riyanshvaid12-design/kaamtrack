// Spoken-number parsing for Hindi (Devanagari), Hinglish (romanised) and English.
// Works on already-normalised tokens (see normalizeText in parse.js).

const HI_1_TO_99 = [
  'एक', 'दो', 'तीन', 'चार', 'पांच', 'छह', 'सात', 'आठ', 'नौ', 'दस',
  'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस',
  'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस', 'तीस',
  'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस', 'चालीस',
  'इकतालीस', 'बयालीस', 'तैंतालीस', 'चवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास', 'पचास',
  'इक्यावन', 'बावन', 'तिरेपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ', 'साठ',
  'इकसठ', 'बासठ', 'तिरेसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर', 'सत्तर',
  'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उन्यासी', 'अस्सी',
  'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी', 'नब्बे',
  'इक्यानवे', 'बानवे', 'तिरानवे', 'चौरानवे', 'पचानवे', 'छियानवे', 'सत्तानवे', 'अट्ठानवे', 'निन्यानवे',
];

// Common alternate spellings the recogniser produces.
const HI_VARIANTS = {
  'शून्य': 0, 'छः': 6, 'छे': 6, 'छै': 6, 'पन्द्रह': 15, 'सत्तरह': 17, 'अठ्ठारह': 18,
  'उन्चास': 49, 'चव्वालीस': 44, 'पैतीस': 35, 'इक्यानबे': 91, 'निन्यानबे': 99,
  // How Whisper misspells them (seen in the live voice log, 1 Dec): 'असी' = 80, 'दीन सो' = 300.
  'असी': 80, 'अस्सि': 80, 'असि': 80, 'दीन': 3, 'दास': 10, 'टीस': 30, 'बीज': 20, 'पचीस': 25, 'चालिस': 40, 'पच्चास': 50, 'पचास्': 50, 'सत्तर्': 70, 'नब्बें': 90, 'साट': 60,
};

const ROMAN_UNITS = {
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chhe: 6, chhah: 6, che: 6,
  saat: 7, sat: 7, aath: 8, aat: 8, nau: 9, das: 10, dus: 10, gyarah: 11, gyara: 11, barah: 12, baarah: 12,
  bara: 12, terah: 13, tera: 13, chaudah: 14, choudah: 14, pandrah: 15, pandra: 15, solah: 16, sola: 16,
  satrah: 17, satra: 17, atharah: 18, athara: 18, unnis: 19, bees: 20, bis: 20, pachees: 25, pachchis: 25,
  tees: 30, tis: 30, chalis: 40, chaalis: 40, pachas: 50, pachaas: 50, saath: 60, sattar: 70, assi: 80,
  nabbe: 90, pachattar: 75, pachhattar: 75,
  // more of 1–99 as en-IN writes Hindi numbers
  unnees: 19, ikkis: 21, bais: 22, baees: 22, teis: 23, chaubis: 24, chaubees: 24, pachis: 25, pachchees: 25,
  chhabbis: 26, sattais: 27, atthais: 28, untis: 29, ikattis: 31, battis: 32, tentis: 33, chautis: 34,
  paintis: 35, chhattis: 36, saintis: 37, adtis: 38, untalis: 39, iktalis: 41, bayalis: 42, taintalis: 43,
  chavalis: 44, paintalis: 45, chhiyalis: 46, saintalis: 47, adtalis: 48, unchas: 49, ikyavan: 51, bavan: 52,
  tirpan: 53, chauvan: 54, pachpan: 55, chhappan: 56, sattavan: 57, atthavan: 58, unsath: 59,
  pachasi: 85, nabbey: 90, ninyanve: 99,
};

// English number words as the hi-IN recogniser writes them ("आईडी फोर टू").
const HI_EN_UNITS = {
  'जीरो': 0, 'वन': 1, 'टू': 2, 'थ्री': 3, 'फोर': 4, 'फाइव': 5, 'सिक्स': 6, 'सेवन': 7, 'एट': 8, 'नाइन': 9, 'टेन': 10,
  'ट्वेंटी': 20, 'थर्टी': 30, 'फोर्टी': 40, 'फिफ्टी': 50, 'सिक्सटी': 60, 'सेवंटी': 70, 'एटी': 80, 'नाइंटी': 90,
};

const EN_UNITS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};

const MULTIPLIERS = {
  'सौ': 100, sau: 100, hundred: 100,
  // speech-to-text often writes "सौ" as "सो" / "सौं"
  'सो': 100, 'सौं': 100, 'सों': 100, sou: 100,
  'हजार': 1000, hazar: 1000, hazaar: 1000, hajar: 1000, thousand: 1000,
  'हंड्रेड': 100, 'थाउजेंड': 1000,
  'लाख': 100000, lakh: 100000, lac: 100000, lakhs: 100000,
};

// "डेढ़ सौ" = 150, "ढाई सौ" = 250 — only meaningful before a multiplier.
const FRACTIONS = { 'डेढ': 1.5, dedh: 1.5, dedhh: 1.5, derh: 1.5, 'ढाई': 2.5, dhai: 2.5, dhaai: 2.5, dhaee: 2.5, dhayi: 2.5, adhai: 2.5 };

// "साढ़े तीन सौ" = 350, "सवा सौ" = 125, "पौने दो सौ" = 175.
// Romanised spellings as Whisper / en-IN write them: "sade teen sau" = 350, "sawa sau" = 125.
const MODIFIERS = {
  'साढे': 0.5, sadhe: 0.5, saadhe: 0.5, sade: 0.5, saade: 0.5, sarhe: 0.5, saarhe: 0.5,
  'सवा': 0.25, sava: 0.25, savaa: 0.25, sawa: 0.25, sawaa: 0.25,
  'पौने': -0.25, paune: -0.25, pone: -0.25, pauney: -0.25,
};

const CONNECTORS = new Set(['and', 'aur', 'और']);

/** Normalise Devanagari spelling variants so lookups are stable. */
export function normalizeDevanagari(s) {
  return s
    .normalize('NFC')
    .replace(/़/g, '') // drop nukta: ज़ → ज, ढ़ → ढ
    .replace(/ँ/g, 'ं'); // chandrabindu → anusvara: पाँच → पांच
}

function buildMap(...sources) {
  const map = new Map();
  for (const src of sources) {
    for (const [k, v] of Object.entries(src)) map.set(normalizeDevanagari(k), v);
  }
  return map;
}

const UNITS = buildMap(
  Object.fromEntries(HI_1_TO_99.map((w, i) => [w, i + 1])),
  HI_VARIANTS,
  ROMAN_UNITS,
  EN_UNITS,
  HI_EN_UNITS,
);
const MULT = buildMap(MULTIPLIERS);
const FRAC = buildMap(FRACTIONS);
const MOD = buildMap(MODIFIERS);

const isDigits = (t) => /^\d+$/.test(t);

export function isNumberToken(t) {
  return isDigits(t) || UNITS.has(t) || MULT.has(t) || FRAC.has(t) || MOD.has(t);
}

/**
 * Read one number starting at tokens[start].
 * Returns { value, start, end } (end exclusive) or null.
 */
function readNumber(tokens, start, stopAt) {
  let total = 0;
  let current = 0;
  let mod = 0;
  let last = null; // 'unit' | 'mult' | 'frac' | 'mod'
  let used = false;
  let j = start;

  for (; j < tokens.length; j++) {
    if (j > start && stopAt?.has(j)) break; // caller-imposed boundary (e.g. after a design code)
    const t = tokens[j];

    if (isDigits(t)) {
      if (last && last !== 'mod') break; // two separate numbers
      const n = parseInt(t, 10);
      // Whisper writes "साढ़े 300" / "सवा 200" (digits for the hundreds): that is 350 / 225, not 300.5.
      const place = n >= 1000 && n % 1000 === 0 ? 1000 : n >= 100 && n % 100 === 0 ? 100 : 1;
      current = mod && place > 1 && !MULT.has(tokens[j + 1] ?? '') ? n + mod * place : n + mod;
      mod = 0;
      last = 'unit';
      used = true;
      continue;
    }

    if (UNITS.has(t)) {
      const v = UNITS.get(t);
      if (!last || last === 'mod') {
        current = v + mod;
        mod = 0;
      } else if (last === 'mult' && current % 100 === 0) {
        current += v; // "सौ बीस" = 120, "two thousand five"
      } else if (last === 'unit' && current % 10 === 0 && current % 100 >= 20 && v < 10) {
        current += v; // "twenty five", "one hundred twenty five"
      } else {
        break;
      }
      last = 'unit';
      used = true;
      continue;
    }

    if (FRAC.has(t)) {
      if (last) break;
      current = FRAC.get(t);
      last = 'frac';
      used = true;
      continue;
    }

    if (MOD.has(t)) {
      if (last && last !== 'mult') break;
      mod = MOD.get(t);
      last = 'mod';
      continue;
    }

    if (MULT.has(t)) {
      const m = MULT.get(t);
      // "सवा सौ" = 125, "पौने सौ" = 75: a modifier straight before the multiplier scales 1.
      const base = last === 'mod' ? 1 + mod : current || 1; // bare "सौ" means 100
      if (last === 'mod') mod = 0;
      if (m === 100) {
        if (last !== 'mod' && current >= 100) break;
        current = base * 100;
      } else {
        total += base * m;
        current = 0;
      }
      last = 'mult';
      used = true;
      continue;
    }

    // "one hundred and five"
    if (CONNECTORS.has(t) && last === 'mult' && UNITS.has(tokens[j + 1] ?? '')) continue;

    break;
  }

  if (!used) return null;
  // A lone "डेढ़"/"ढाई" without a multiplier isn't a piece count we trust.
  if (last === 'frac') return null;
  return { value: Math.round(total + current), start, end: j };
}

/**
 * Find every number in a token list, in order.
 * stopAt: token indexes where a number must end, so "डिज़ाइन 7 सौ पीस" reads as 7 and 100, not 700.
 */
export function findNumbers(tokens, stopAt) {
  const spans = [];
  let i = 0;
  while (i < tokens.length) {
    const span = readNumber(tokens, i, stopAt);
    if (span && span.end > i) {
      spans.push(span);
      i = span.end;
    } else {
      i++;
    }
  }
  return spans;
}
