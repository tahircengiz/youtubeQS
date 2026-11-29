const CLICKBAIT_PHRASES = [
  { re: /\b(you\s*won['’]?t\s*believe|wait\s*for\s*it|gone\s*wrong|gone\s*sexual)\b/i, weight: 22, label: "curiosity-gap" },
  { re: /\b(shocking|insane|epic|mind[\s-]*blow(?:ing|n)?|unbelievable|incredible)\b/i, weight: 15, label: "abartı" },
  { re: /\b(doctors?\s+hate|they\s+don['’]?t\s+want\s+you|the\s+truth\s+about)\b/i, weight: 25, label: "komplo söylem" },
  { re: /\b(this\s+changed\s+everything|what\s+happened\s+next|gone\s+wrong)\b/i, weight: 18, label: "tease" },
  { re: /\b(must\s+watch|must\s+see)\b/i, weight: 10, label: "imperatif" },

  // `\b` only sees ASCII word characters, so it finds no boundary next to ş/ı
  // and a keyword that starts or ends with one never matched. Where that
  // happens the pattern uses Unicode letter lookarounds (/u) instead.
  // "İ" is folded to "i" before matching, see analyzeClickbait.
  { re: /\binanmayacaks[ıi]n[ıi]z?\b/i, weight: 22, label: "curiosity-gap" },
  { re: /(?<![\p{L}\p{N}_])(şok|şoke|akl[ıi]n[ıi]z?\s*duracak|şaşk[ıi]na\s*dön)/iu, weight: 20, label: "şok söylemi" },
  { re: /\bbiliyor\s*muydunuz\b/i, weight: 12, label: "tease" },
  { re: /\b(gerçek|s[ıi]r|gizem|gizemli)\s+(ortaya|aç[ıi]kland[ıi]|burada)/i, weight: 22, label: "sır/gerçek tease" },
  { re: /\b(asla|sak[ıi]n|kesinlikle)\s+(yapma|alma|izleme)/i, weight: 15, label: "negatif imperatif" },
  { re: /\b(müthiş|inan[ıi]lmaz|efsane)(?![\p{L}\p{N}_])/iu, weight: 10, label: "abartı" },
  { re: /\b(kimse\s+anlatmam[ıi]ş|kimsenin\s+söylemediği|saklad[ıi]klar[ıi])(?![\p{L}\p{N}_])/iu, weight: 22, label: "komplo söylem" },
  { re: /\bbunu\s+(izle|gör|izlemek\s+zorundas[ıi]n)/i, weight: 15, label: "imperatif" },
];

const LIST_PATTERN = /^\s*(top\s+)?\d{1,2}\s+(reasons?|things?|ways?|neden|şey|yol)/i;
const BRACKETED_TEASE = /\[(must\s+watch|önemli|şok|gizli|son\s+dakika)\]/i;
const CLICKBAIT_PUNCT = /[!?]{3,}|[\!\?][\!\?]/;

function countEmojis(s) {
  if (!s) return 0;
  const re = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/gu;
  const m = s.match(re);
  return m ? m.length : 0;
}

function capsRatio(title) {
  if (!title) return 0;
  const letters = title.replace(/[^A-Za-zÇĞİÖŞÜçğıöşü]/g, "");
  if (letters.length < 10) return 0;
  const upper = letters.replace(/[^A-ZÇĞİÖŞÜ]/g, "").length;
  return upper / letters.length;
}

// Ratio of tags that share at least one significant word with the title.
// Off-topic tag stuffing is a classic SEO spam pattern: a fitness video
// tagged with "trump biden election ufo" to ride trending searches.
function tagTitleRelevance(title, tags) {
  if (!title || !Array.isArray(tags) || tags.length === 0) return 1;
  const titleWords = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (titleWords.length === 0) return 1;
  const titleSet = new Set(titleWords);
  let related = 0;
  for (const tag of tags) {
    const t = String(tag || "").toLowerCase();
    if (!t) continue;
    let matched = false;
    for (const w of titleSet) {
      if (t.includes(w)) { matched = true; break; }
    }
    if (matched) related++;
  }
  return related / tags.length;
}

// "şok söylemi" -> "PHRASE_SOK_SOYLEMI": NFD splits ş/ç/ğ/ö/ü into a base
// letter and a mark, the mark is dropped, and ı upper-cases to I.
function phraseCode(label) {
  const ascii = label.normalize("NFD").replace(/\p{M}/gu, "");
  return "PHRASE_" + ascii.toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

export function analyzeClickbait(video) {
  const title = video?.title || "";
  const tags = Array.isArray(video?.tags) ? video.tags : [];
  // "İ" has no simple case folding to "i", so /i alone misses "İnanılmaz" and
  // all-caps Turkish. Phrase checks run on a copy with İ -> i.
  const phraseTitle = title.replace(/İ/g, "i");

  let score = 0;
  const flags = [];

  for (const p of CLICKBAIT_PHRASES) {
    if (p.re.test(phraseTitle)) {
      score += p.weight;
      flags.push({ code: phraseCode(p.label), note: `Başlıkta "${p.label}" ifadesi` });
    }
  }

  const caps = capsRatio(title);
  if (caps >= 0.7) {
    score += 22;
    flags.push({ code: "ALL_CAPS_HEAVY", note: `Başlık ${Math.round(caps * 100)}% büyük harf` });
  } else if (caps >= 0.45) {
    score += 12;
    flags.push({ code: "ALL_CAPS_MOD", note: `Başlık ${Math.round(caps * 100)}% büyük harf` });
  }

  if (CLICKBAIT_PUNCT.test(title)) {
    score += 10;
    flags.push({ code: "EXCESS_PUNCT", note: "Aşırı !? noktalama" });
  }

  const emojis = countEmojis(title);
  if (emojis >= 4) {
    score += 15;
    flags.push({ code: "EMOJI_FLOOD", note: `${emojis} emoji başlıkta` });
  } else if (emojis === 3) {
    score += 8;
    flags.push({ code: "EMOJI_MANY", note: `3 emoji başlıkta` });
  }

  if (LIST_PATTERN.test(title)) {
    score += 6;
    flags.push({ code: "LIST_OPENER", note: "Liste başlığı (Top N / 10 Şey)" });
  }

  if (BRACKETED_TEASE.test(phraseTitle)) {
    score += 12;
    flags.push({ code: "BRACKETED_TEASE", note: "Köşeli parantez içinde tease" });
  }

  if (tags.length >= 30) {
    score += 10;
    flags.push({ code: "TAG_SPAM", note: `${tags.length} tag (SEO clickbait riski)` });
  } else if (tags.length >= 20) {
    score += 5;
    flags.push({ code: "TAG_MANY", note: `${tags.length} tag` });
  }

  // Tag relevance — require enough tags so channels using a handful of broad
  // category tags aren't flagged as off-topic SEO spam.
  if (tags.length >= 8) {
    const rel = tagTitleRelevance(title, tags);
    if (rel < 0.15) {
      score += 10;
      flags.push({ code: "TAG_OFFTOPIC", note: `Tag'ler başlıkla %${Math.round(rel * 100)} alakalı (SEO spam riski)` });
    } else if (rel < 0.30) {
      score += 5;
      flags.push({ code: "TAG_LOW_RELEVANCE", note: `Tag'ler başlıkla zayıf alakalı (%${Math.round(rel * 100)})` });
    }
  }

  if (title.length > 100) {
    score += 5;
    flags.push({ code: "TITLE_LONG", note: `Başlık ${title.length} karakter` });
  }

  score = Math.min(100, score);

  let tier;
  if (score >= 50) tier = "high";
  else if (score >= 25) tier = "medium";
  else tier = "low";

  return { score, tier, flags };
}

export function clickbaitPenalty(clickbait) {
  if (!clickbait) return 0;
  if (clickbait.tier === "high") return 15;
  if (clickbait.tier === "medium") return 7;
  return 0;
}
