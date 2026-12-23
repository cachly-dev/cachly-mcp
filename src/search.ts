import { wortbestandDecke } from './speicher-wache.js';
import { BESTAND_SCAN_SCHRITT } from './scan-schritt.js';
import { wortGewichtBerechnen, STANDARD_SCHWELLEN, type WortGewichtSchwellen } from './wort-gewicht.js';
import { createHash } from 'node:crypto';
import { werteMitKopie } from './plattenkopie.js';
import { zeitpunkt } from './zeitmessung.js';
import { Zeitscheibe, gibFrei } from './zeitscheibe.js';
import { Redis } from 'ioredis';
import { wartetAufFrischenBestand } from './bestand-frische.js';
import { ankerVon } from './index-anker.js';
import { istMehrmandant } from './remote-zugang.js';
import { nachschlagWoerter } from './cjk-zerlegen.js';

// ── Search Engine (BM25+ with enhancements, works without embedding) ──────────
//
// Features beyond standard BM25:
//   • BM25+ (delta=1) — fixes BM25's "long document penalty" bug
//   • Bigram proximity boost — adjacent query terms in doc score 2× more
//   • Recency boost — newer entries rank higher (exponential decay, 7-day half-life)
//   • Multi-query splitting — numbered lists, semicolons, conjunctions
//   • Fuzzy matching with Levenshtein distance ≤ 2
//   • Multilingual stopwords (EN, DE, FR, ES, IT, PT, ZH, JA, KO, AR, HE)
//   • CJK character bigram extraction — handles Chinese, Japanese, Korean
//   • RTL language support (Arabic, Hebrew) — word tokenization + light stemming
//   • Romanization matching — katakana → romaji tokens for romaji queries
//   • Cross-language retrieval — tech term synonyms EN↔JA↔ZH↔KO↔AR↔HE
//   • Pipeline Redis reads for performance
//

/**
 * Stopwords — filtered out during tokenization.
 * Covers: English, German, French, Spanish, Italian, Portuguese,
 *         Chinese (Simplified + Traditional), Japanese, Korean.
 * Keeps the index small and scores meaningful.
 */
const STOPWORDS = new Set([
  // ── English ──
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing',
  'will', 'would', 'could', 'should', 'may', 'might', 'shall', 'can',
  'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as',
  'into', 'through', 'during', 'before', 'after', 'above', 'below',
  'between', 'about', 'against', 'among', 'around', 'without', 'within',
  'along', 'across', 'behind', 'beyond', 'upon', 'toward', 'towards',
  'and', 'but', 'or', 'not', 'no', 'nor', 'so', 'if', 'then', 'than',
  'too', 'very', 'quite', 'rather', 'just', 'also', 'only', 'even',
  'it', 'its', 'this', 'that', 'these', 'those', 'here', 'there',
  'my', 'your', 'his', 'her', 'our', 'their', 'mine', 'yours', 'ours',
  'what', 'which', 'who', 'whom', 'whose', 'how', 'when', 'where', 'why',
  'all', 'each', 'every', 'both', 'few', 'more', 'most', 'much', 'many',
  'other', 'some', 'such', 'own', 'same', 'any', 'either', 'neither',
  'been', 'being', 'because', 'until', 'while', 'once', 'again', 'further',
  'already', 'always', 'never', 'sometimes', 'often', 'still', 'yet',
  // ── German ──
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen',
  'einem', 'einer', 'eines', 'und', 'oder', 'aber', 'denn', 'weil',
  'ist', 'sind', 'war', 'waren', 'sein', 'wird', 'werden', 'wurde',
  'hat', 'haben', 'hatte', 'hatten', 'kann', 'können', 'konnte',
  'soll', 'sollen', 'sollte', 'muss', 'müssen', 'musste', 'darf',
  'mag', 'möchte', 'wollen', 'wollte', 'würde', 'könnte', 'sollte',
  'mit', 'für', 'auf', 'von', 'aus', 'bei', 'nach', 'über', 'unter',
  'vor', 'hinter', 'neben', 'zwischen', 'durch', 'gegen', 'ohne',
  'um', 'bis', 'seit', 'während', 'wegen', 'trotz', 'statt',
  'wie', 'was', 'wer', 'wen', 'wem', 'wessen', 'wo', 'wann', 'warum',
  'nicht', 'noch', 'auch', 'schon', 'nur', 'sehr', 'mehr', 'viel',
  'alle', 'jeder', 'jede', 'jedes', 'dieser', 'diese', 'dieses',
  'jener', 'jene', 'jenes', 'mein', 'dein', 'sein', 'ihr', 'unser',
  'euer', 'kein', 'keine', 'sich', 'mir', 'dir', 'ihm', 'uns', 'euch',
  'ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'man',
  'hier', 'dort', 'da', 'dann', 'also', 'doch', 'mal', 'eben', 'ganz',
  // ── French ──
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'au', 'aux',
  'et', 'ou', 'mais', 'donc', 'car', 'ni', 'que', 'qui', 'quoi',
  'est', 'sont', 'était', 'ont', 'avoir', 'être', 'fait', 'faire',
  'pour', 'par', 'avec', 'dans', 'sur', 'sous', 'entre', 'vers',
  'chez', 'sans', 'avant', 'après', 'pendant', 'depuis', 'contre',
  'ce', 'cette', 'ces', 'mon', 'ton', 'son', 'notre', 'votre', 'leur',
  'je', 'tu', 'il', 'elle', 'nous', 'vous', 'ils', 'elles', 'on',
  'ne', 'pas', 'plus', 'très', 'bien', 'aussi', 'tout', 'tous', 'toute',
  'même', 'autre', 'quel', 'quelle', 'comment', 'quand', 'où', 'pourquoi',
  // ── Spanish ──
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'del', 'al',
  'lo', 'que', 'en', 'es', 'por', 'con', 'para', 'como', 'pero', 'más',
  'fue', 'ser', 'hay', 'está', 'han', 'son', 'tiene', 'había', 'era',
  'su', 'sus', 'este', 'esta', 'estos', 'estas', 'ese', 'esa', 'esos',
  'mi', 'tu', 'yo', 'él', 'ella', 'nosotros', 'ellos', 'ellas', 'usted',
  'no', 'ya', 'sí', 'sin', 'sobre', 'entre', 'hasta', 'desde', 'donde',
  'muy', 'todo', 'toda', 'todos', 'cada', 'otro', 'otra', 'otros',
  'cuando', 'porque', 'aunque', 'también', 'solo', 'después', 'antes',
  // ── Italian ──
  'il', 'lo', 'la', 'li', 'le', 'gli', 'uno', 'una', 'dei', 'del',
  'che', 'di', 'da', 'per', 'con', 'tra', 'fra', 'sul', 'nel', 'al',
  'è', 'sono', 'ha', 'hanno', 'era', 'essere', 'fare', 'fatto', 'stato',
  'suo', 'sua', 'suoi', 'questo', 'questa', 'questi', 'quello', 'quella',
  'io', 'tu', 'lui', 'lei', 'noi', 'voi', 'loro', 'ci', 'si',
  'non', 'più', 'molto', 'anche', 'solo', 'tutto', 'tutti', 'ogni',
  'come', 'dove', 'quando', 'perché', 'ancora', 'già', 'sempre', 'mai',
  // ── Portuguese ──
  'um', 'uma', 'uns', 'umas', 'do', 'da', 'dos', 'das', 'no', 'na',
  'ao', 'aos', 'em', 'por', 'com', 'para', 'sem', 'sob', 'sobre',
  'que', 'se', 'mas', 'ou', 'como', 'mais', 'entre', 'até', 'desde',
  'é', 'são', 'foi', 'tem', 'ser', 'ter', 'estar', 'fazer', 'havia',
  'seu', 'sua', 'seus', 'suas', 'este', 'esta', 'esse', 'essa', 'aquele',
  'eu', 'tu', 'ele', 'ela', 'nós', 'eles', 'elas', 'você', 'vocês',
  'não', 'já', 'sim', 'bem', 'muito', 'também', 'ainda', 'sempre',
  'todo', 'toda', 'todos', 'cada', 'outro', 'outra', 'quando', 'porque',
  // ── Chinese (Simplified + Traditional) — high-frequency function characters ──
  '的', '了', '是', '在', '不', '和', '我', '他', '这', '中', '大', '为',
  '上', '个', '国', '以', '要', '就', '出', '说', '们', '有', '来', '到',
  '时', '地', '年', '得', '着', '那', '过', '后', '还', '与', '也', '可',
  '于', '从', '但', '而', '被', '把', '让', '使', '对', '很', '都', '一',
  '会', '没', '人', '它', '这个', '那个', '什么', '如果', '因为', '所以',
  '已经', '可以', '这些', '那些', '我们', '他们', '她们', '它们',
  // ── Japanese — common hiragana particles and auxiliary verbs ──
  'の', 'は', 'が', 'を', 'に', 'で', 'と', 'も', 'や', 'か', 'な', 'ね',
  'よ', 'わ', 'て', 'い', 'う', 'え', 'お', 'き', 'く', 'け', 'こ', 'さ',
  'し', 'す', 'せ', 'そ', 'た', 'ち', 'つ', 'ぬ', 'ん', 'から', 'まで',
  'より', 'へ', 'です', 'ます', 'ない', 'ある', 'いる', 'する', 'こと',
  'もの', 'ので', 'では', 'には', 'との', 'への', 'から', 'まで',
  // ── Korean — common particles and auxiliary forms ──
  '이', '가', '은', '는', '을', '를', '의', '에', '와', '과', '도',
  '로', '에서', '한', '하', '있', '없', '것', '수', '않', '들',
  '이다', '하다', '이고', '이며', '라고', '에게', '에서', '으로',
  // ── Arabic — high-frequency function words & particles ──
  'في', 'من', 'إلى', 'على', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'تلك',
  'الذي', 'التي', 'الذين', 'اللواتي', 'هو', 'هي', 'هم', 'هن', 'نحن',
  'أنت', 'أنتم', 'أنا', 'كان', 'كانت', 'كانوا', 'يكون', 'تكون',
  'أن', 'إن', 'لأن', 'لكن', 'أو', 'بل', 'ثم', 'حتى', 'إذا', 'كي',
  'قد', 'لقد', 'لم', 'لن', 'ما', 'لا', 'ليس', 'غير', 'بعض', 'كل',
  'جميع', 'أي', 'كيف', 'متى', 'أين', 'لماذا', 'ماذا', 'هل', 'ال',
  'و', 'ف', 'ب', 'ل', 'ك', 'يا', 'أم', 'إلا', 'عند', 'بين',
  // ── Hebrew — common particles, pronouns, conjunctions ──
  'של', 'את', 'אל', 'על', 'עם', 'לא', 'הוא', 'היא', 'הם', 'הן',
  'אני', 'אתה', 'אנחנו', 'אתם', 'כי', 'אם', 'אבל', 'גם', 'כבר',
  'רק', 'עוד', 'יש', 'אין', 'מה', 'זה', 'זאת', 'אלה', 'כל', 'כן',
  'לו', 'לה', 'להם', 'בו', 'בה', 'בהם', 'שם', 'כך', 'כן', 'מי',
  'אשר', 'אחרי', 'לפני', 'תחת', 'בין', 'מאז', 'עד', 'כמו', 'אז',
  // ── Farsi/Persian — common function words, prepositions, pronouns ──
  'در', 'از', 'به', 'با', 'که', 'این', 'آن', 'را', 'است',
  'بود', 'باشد', 'شد', 'شده', 'می', 'نه', 'نیست', 'هم', 'هر',
  'یک', 'اما', 'و', 'یا', 'تا', 'اگر', 'برای', 'چون', 'چه',
  'کجا', 'کی', 'چطور', 'وقتی', 'بعد', 'قبل', 'مثل', 'همه', 'بعضی',
  'هیچ', 'آیا', 'خود', 'چند', 'دیگر', 'هنوز', 'همان', 'آنها', 'اینها',
  'ما', 'شما', 'آنان', 'من', 'تو', 'او', 'آنان', 'ایشان',
  'روی', 'زیر', 'بین', 'پیش', 'پس', 'طرف', 'داخل', 'خارج', 'کنار',
  'همچنین', 'مگر', 'ولی', 'وگرنه', 'چرا', 'چگونه', 'کدام',
  // ── Hindi — common particles, postpositions, pronouns, auxiliary verbs ──
  'है', 'में', 'से', 'को', 'का', 'की', 'के', 'पर', 'और', 'या',
  'नहीं', 'यह', 'वह', 'एक', 'इस', 'उस', 'भी', 'हो', 'था', 'थी',
  'थे', 'हैं', 'हूँ', 'लिए', 'तक', 'साथ', 'बाद', 'पहले', 'जो',
  'जब', 'कैसे', 'क्यों', 'क्या', 'कहाँ', 'कौन', 'हम', 'आप', 'वे',
  'मैं', 'तुम', 'उन', 'इन', 'ने', 'बहुत', 'सब', 'कुछ', 'फिर',
  'अब', 'तो', 'ही', 'तरह', 'जैसे', 'करना', 'होना', 'रहा', 'रही',
  'रहे', 'गया', 'गई', 'गए', 'किया', 'किए', 'कर', 'हुआ', 'हुई',
  // ── Russian — common prepositions, pronouns, auxiliary verbs ───────────────
  'в', 'на', 'не', 'с', 'и', 'а', 'но', 'по', 'за', 'из', 'от', 'до',
  'к', 'у', 'о', 'об', 'во', 'при', 'под', 'над', 'без', 'для',
  'что', 'как', 'это', 'все', 'так', 'уже', 'или', 'же', 'ли',
  'если', 'то', 'да', 'нет', 'был', 'была', 'были', 'быть', 'есть',
  'его', 'её', 'их', 'этот', 'эта', 'эти', 'который', 'которая',
  'которые', 'который', 'мой', 'моя', 'мои', 'ваш', 'ваша', 'ваши',
  'он', 'она', 'они', 'мы', 'вы', 'я', 'ты', 'тот', 'та', 'те',
  'очень', 'тоже', 'также', 'когда', 'где', 'как', 'почему', 'зачем',
  'сейчас', 'здесь', 'там', 'потому', 'поэтому', 'чтобы', 'тут',
  // ── Turkish — common particles, postpositions, copulas ─────────────────────
  'bir', 'bu', 'şu', 'o', 've', 'ile', 'de', 'da', 'için', 'gibi',
  'ama', 'fakat', 'ancak', 'ya', 'ne', 'ki', 'mi', 'mı', 'mu', 'mü',
  'var', 'yok', 'olan', 'oldu', 'olur', 'olarak', 'ise', 'daha',
  'çok', 'en', 'her', 'hiç', 'bazı', 'tüm', 'bütün', 'hem', 'veya',
  'bu', 'şu', 'ben', 'sen', 'biz', 'siz', 'onlar', 'benim', 'senin',
  'nasıl', 'neden', 'niçin', 'nerede', 'ne', 'hangi', 'kaç',
  // ── Polish — common prepositions, pronouns, particles ─────────────────────
  'w', 'na', 'z', 'do', 'się', 'że', 'to', 'jest', 'i', 'a', 'nie',
  'tak', 'jak', 'czy', 'po', 'o', 'ale', 'go', 'mu', 'jej', 'ich',
  'tego', 'tej', 'te', 'ten', 'ta', 'są', 'był', 'była', 'było', 'byli',
  'będzie', 'będą', 'ma', 'mam', 'masz', 'mają', 'ze', 'co', 'już',
  'przez', 'przy', 'za', 'bez', 'nad', 'pod', 'przed', 'po', 'między',
  'kiedy', 'gdzie', 'dlaczego', 'który', 'która', 'które', 'tylko', 'też',
  // ── Czech — common words ──────────────────────────────────────────────────
  'v', 'na', 'z', 'do', 'se', 'že', 'to', 'je', 'a', 'ne', 'pro',
  'ale', 'jak', 'by', 'byl', 'být', 'jsem', 'jsou', 'má', 'mám',
  'ten', 'ta', 'ty', 'tato', 'jeho', 'její', 'jejich', 'také', 'jen',
  'kde', 'kdy', 'proč', 'který', 'která', 'které', 'co', 'při', 'bez',
  // ── Bengali — common particles, pronouns, verbs ───────────────────────────
  'এই', 'এটি', 'এটা', 'এর', 'তার', 'তারা', 'আমি', 'তুমি', 'সে', 'আমরা',
  'এবং', 'কিন্তু', 'বা', 'না', 'হ্যাঁ', 'যে', 'কি', 'কে', 'কী', 'থেকে',
  'দিয়ে', 'জন্য', 'সাথে', 'মধ্যে', 'উপর', 'নিচে', 'আছে', 'ছিল', 'হয়',
  'করা', 'করে', 'করেছে', 'হবে', 'হয়েছে', 'একটি', 'একটা', 'অনেক', 'সব',
  // ── Vietnamese — common particles, pronouns, auxiliary words ─────────────
  'tôi', 'bạn', 'anh', 'chị', 'em', 'họ', 'chúng', 'ta', 'mình',
  'là', 'có', 'không', 'và', 'với', 'của', 'cho', 'trong', 'về',
  'từ', 'đến', 'để', 'khi', 'nếu', 'thì', 'mà', 'nhưng', 'vì',
  'đây', 'đó', 'này', 'kia', 'rất', 'cũng', 'đã', 'sẽ', 'đang',
  'được', 'bị', 'những', 'các', 'một', 'hai', 'ba', 'nhiều', 'ít',
  'nào', 'ai', 'gì', 'đâu', 'sao', 'bao', 'giờ', 'lúc', 'sau',
]);


// CJK Unicode ranges used for bigram extraction
const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const SEGMENT_RE = /([\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+|[^\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+)/g;

// RTL Unicode ranges: Arabic (U+0600–U+06FF + extended), Hebrew (U+0590–U+05FF)
const RTL_RE = /[\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb1d-\ufb4f\ufb50-\ufdff\ufe70-\ufeff]/;
// Distinguish Arabic from Hebrew within RTL segments
const HEBREW_CHAR_RE = /[\u0590-\u05ff\ufb1d-\ufb4f]/;
const _ARABIC_CHAR_RE  = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
// Persian/Farsi: exclusive chars not in Arabic (U+067E=پ, U+0686=چ, U+0698=ژ, U+06AF=گ, U+06CC=ی)
const FARSI_CHAR_RE   = /[\u067e\u0686\u0698\u06af\u06cc]/;
// Devanagari (Hindi, Sanskrit, Marathi …) — U+0900–U+097F + extended
const DEVANAGARI_RE   = /[\u0900-\u097f]/;
// Cyrillic (Russian, Bulgarian, Ukrainian, Serbian …) — U+0400–U+04FF
const CYRILLIC_RE     = /[\u0400-\u04ff]/;
// Turkish uses Latin alphabet but has unique chars (ğ, ş, ı, ö, ü, ç) — detected by these
const TURKISH_CHAR_RE = /[\u011f\u015f\u0131\u0130\u00e7]/; // ğ ş ı İ ç
// Bengali (Bangla) — U+0980–U+09FF
const BENGALI_RE      = /[\u0980-\u09ff]/;
// Vietnamese uses Latin + Latin Extended Additional (U+1EA0–U+1EF9) for tone marks
// e.g. ắ ặ ầ ổ ợ ụ ừ — detected by chars exclusive to Vietnamese diacritics
const _VIETNAMESE_CHAR_RE = /[\u1ea0-\u1ef9]/;

// ── Katakana → Romaji conversion table (Hepburn system) ──────────────────────
// Digraphs must be listed before single chars so they match first.
const KATA_ROMAJI_TABLE: [string, string][] = [
  // Special combinations for loanwords
  ['ファ', 'fa'], ['フィ', 'fi'], ['フェ', 'fe'], ['フォ', 'fo'],
  ['ティ', 'ti'], ['ディ', 'di'], ['トゥ', 'tu'], ['ドゥ', 'du'],
  ['ウィ', 'wi'], ['ウェ', 'we'], ['ウォ', 'wo'],
  ['チェ', 'che'], ['ジェ', 'je'], ['シェ', 'she'],
  ['イェ', 'ye'], ['ヴァ', 'va'], ['ヴィ', 'vi'], ['ヴェ', 've'], ['ヴォ', 'vo'],
  // Digraphs (2-char → romaji)
  ['キャ', 'kya'], ['キュ', 'kyu'], ['キョ', 'kyo'],
  ['シャ', 'sha'], ['シュ', 'shu'], ['ショ', 'sho'],
  ['チャ', 'cha'], ['チュ', 'chu'], ['チョ', 'cho'],
  ['ニャ', 'nya'], ['ニュ', 'nyu'], ['ニョ', 'nyo'],
  ['ヒャ', 'hya'], ['ヒュ', 'hyu'], ['ヒョ', 'hyo'],
  ['ミャ', 'mya'], ['ミュ', 'myu'], ['ミョ', 'myo'],
  ['リャ', 'rya'], ['リュ', 'ryu'], ['リョ', 'ryo'],
  ['ギャ', 'gya'], ['ギュ', 'gyu'], ['ギョ', 'gyo'],
  ['ジャ', 'ja'], ['ジュ', 'ju'], ['ジョ', 'jo'],
  ['ビャ', 'bya'], ['ビュ', 'byu'], ['ビョ', 'byo'],
  ['ピャ', 'pya'], ['ピュ', 'pyu'], ['ピョ', 'pyo'],
  // Single chars
  ['ア', 'a'], ['イ', 'i'], ['ウ', 'u'], ['エ', 'e'], ['オ', 'o'],
  ['カ', 'ka'], ['キ', 'ki'], ['ク', 'ku'], ['ケ', 'ke'], ['コ', 'ko'],
  ['サ', 'sa'], ['シ', 'shi'], ['ス', 'su'], ['セ', 'se'], ['ソ', 'so'],
  ['タ', 'ta'], ['チ', 'chi'], ['ツ', 'tsu'], ['テ', 'te'], ['ト', 'to'],
  ['ナ', 'na'], ['ニ', 'ni'], ['ヌ', 'nu'], ['ネ', 'ne'], ['ノ', 'no'],
  ['ハ', 'ha'], ['ヒ', 'hi'], ['フ', 'fu'], ['ヘ', 'he'], ['ホ', 'ho'],
  ['マ', 'ma'], ['ミ', 'mi'], ['ム', 'mu'], ['メ', 'me'], ['モ', 'mo'],
  ['ヤ', 'ya'], ['ユ', 'yu'], ['ヨ', 'yo'],
  ['ラ', 'ra'], ['リ', 'ri'], ['ル', 'ru'], ['レ', 're'], ['ロ', 'ro'],
  ['ワ', 'wa'], ['ヲ', 'wo'], ['ン', 'n'],
  // Voiced
  ['ガ', 'ga'], ['ギ', 'gi'], ['グ', 'gu'], ['ゲ', 'ge'], ['ゴ', 'go'],
  ['ザ', 'za'], ['ジ', 'ji'], ['ズ', 'zu'], ['ゼ', 'ze'], ['ゾ', 'zo'],
  ['ダ', 'da'], ['ヂ', 'ji'], ['ヅ', 'zu'], ['デ', 'de'], ['ド', 'do'],
  ['バ', 'ba'], ['ビ', 'bi'], ['ブ', 'bu'], ['ベ', 'be'], ['ボ', 'bo'],
  ['パ', 'pa'], ['ピ', 'pi'], ['プ', 'pu'], ['ペ', 'pe'], ['ポ', 'po'],
  ['ヴ', 'v'],
  // Long vowel / small chars
  ['ー', ''], ['ァ', 'a'], ['ィ', 'i'], ['ゥ', 'u'], ['ェ', 'e'], ['ォ', 'o'],
  ['ッ', ''],  // handled separately (doubles next consonant)
];

const KATA_MAP = new Map<string, string>(KATA_ROMAJI_TABLE);

/**
 * Convert a katakana string to Hepburn romaji.
 * Handles digraphs, geminate consonants (ッ), and long vowel marks (ー).
 */
function katakanaToRomaji(kata: string): string {
  let result = '';
  let i = 0;
  while (i < kata.length) {
    // Geminate consonant: ッ doubles the following consonant
    if (kata[i] === 'ッ' && i + 1 < kata.length) {
      const next = KATA_MAP.get(kata[i + 1]) ?? KATA_MAP.get(kata[i + 1] + kata[i + 2]) ?? '';
      if (next.length > 0) result += next[0]; // double first consonant
      i++;
      continue;
    }
    // Try 2-char digraph first
    if (i + 1 < kata.length) {
      const two = kata[i] + kata[i + 1];
      const r2 = KATA_MAP.get(two);
      if (r2 !== undefined) { result += r2; i += 2; continue; }
    }
    // Single char
    const r1 = KATA_MAP.get(kata[i]);
    if (r1 !== undefined) result += r1;
    i++;
  }
  return result;
}

/**
 * Arabic light stemmer — strips definite article and common prefix particles.
 * Handles: ال (al-), و (wa-), ب (bi-), ل (li-), ف (fa-), ك (ka-).
 * Runs iteratively (max 3 passes) so compound prefixes like فال- are fully
 * resolved: فالخطأ → الخطأ → خطأ.
 * Only strips when the result is still ≥ 3 chars to avoid over-stemming.
 */
function arabicLightStem(word: string): string {
  let result = word;
  for (let i = 0; i < 3; i++) {
    const prev = result;
    if (result.startsWith('ال') && result.length > 4) {
      result = result.slice(2);
    } else if (result.length > 3 && 'وبلفك'.includes(result[0]) && RTL_RE.test(result[1])) {
      result = result.slice(1);
    }
    if (result === prev) break; // stable — no more prefixes to strip
  }
  return result;
}

/**
 * Hebrew light stemmer — strips the definite article and common prefix particles
 * that attach directly to words (no space) in Hebrew.
 *
 * Handles:
 *   ה (ha-) — definite article:   הפריסה → פריסה
 *   ו (ve-/u-) — conjunction “and”: ופריסה → פריסה
 *   ב (be-/bi-) — preposition “in”: בסביבה → סביבה
 *   ל (le-/li-) — preposition “for”: לשרת → שרת
 *   מ (mi-/me-) — preposition “from”: מהשרת → השרת → שרת
 *   כ (ke-/ki-) — preposition “like”: כשרת → שרת
 *
 * Iterative (max 3 passes): מהפריסה → הפריסה → פריסה.
 * Only strips when result is still ≥ 3 chars.
 */
function hebrewLightStem(word: string): string {
  let result = word;
  for (let i = 0; i < 3; i++) {
    const prev = result;
    if (result.length > 3 && 'הובלמכ'.includes(result[0]) && HEBREW_CHAR_RE.test(result[1])) {
      result = result.slice(1);
    }
    if (result === prev) break;
  }
  return result;
}

/**
 * Farsi/Persian light stemmer — handles Persian morphology.
 * Strips:
 *   \u0647\u0627 / \u0647\u0627\u06cc (ha/haye) — plural suffixes:  \u0633\u0631\u0648\u0631\u0647\u0627 \u2192 \u0633\u0631\u0648\u0631
 *   \u0645\u06cc\u200c / \u0645\u06cc   (mi-)    — present-tense prefix: \u0645\u06cc\u200c\u06a9\u0646\u062f \u2192 \u06a9\u0646\u062f
 *   \u0646\u0645\u06cc\u200c             (nami-)  — negated present:  \u0646\u0645\u06cc\u200c\u0634\u0648\u062f \u2192 \u0634\u0648\u062f
 * Only strips when the result is still \u2265 3 chars.
 */
function farsiLightStem(word: string): string {
  let result = word;
  // Suffixes first (longest first)
  if (result.endsWith('\u0647\u0627\u06cc') && result.length > 5) result = result.slice(0, -3);
  else if (result.endsWith('\u0647\u0627') && result.length > 4) result = result.slice(0, -2);
  // Prefixes
  if (result.startsWith('\u0646\u0645\u06cc\u200c') && result.length > 5) result = result.slice(4);
  else if (result.startsWith('\u0645\u06cc\u200c') && result.length > 4) result = result.slice(3);
  else if (result.startsWith('\u0645\u06cc') && result.length > 4) result = result.slice(2);
  return result;
}

/**
 * Hindi light stemmer — strips the most common inflectional suffixes.
 * Handles basic verb forms and oblique plural markers.
 * Avoids over-stemming loanwords (most tech terms in Hindi are English loanwords).
 * Only strips when result is still \u2265 3 chars.
 */
function hindiLightStem(word: string): string {
  const result = word;
  // Infinitive / verb suffixes (longest first to avoid partial match)
  if (result.endsWith('\u0928\u093e') && result.length > 4) return result.slice(0, -2); // \u0928\u093e (nā) infinitive
  if (result.endsWith('\u0928\u0947') && result.length > 4) return result.slice(0, -2); // \u0928\u0947 (ne) ergative
  if (result.endsWith('\u0928\u0940') && result.length > 4) return result.slice(0, -2); // \u0928\u0940 (nī) fem infinitive
  if (result.endsWith('\u0924\u093e') && result.length > 4) return result.slice(0, -2); // \u0924\u093e (tā) m present participle
  if (result.endsWith('\u0924\u0940') && result.length > 4) return result.slice(0, -2); // \u0924\u0940 (tī) f present participle
  if (result.endsWith('\u0915\u0930') && result.length > 4) return result.slice(0, -2); // \u0915\u0930 (kar) conjunctive
  if (result.endsWith('\u0913\u0902') && result.length > 4) return result.slice(0, -2); // \u0913\u0902 (oṃ) oblique plural
  if (result.endsWith('\u0907\u092f\u093e\u0902') && result.length > 5) return result.slice(0, -4); // \u0907\u092f\u093e\u0902 (iyāṃ) f plural
  if (result.endsWith('\u0940\u092f\u093e\u0902') && result.length > 5) return result.slice(0, -4); // \u0940\u092f\u093e\u0102 (īyāṃ)
  return result;
}

/**
 * Russian light stemmer — strips common inflectional suffixes.
 * Handles the most frequent verb/noun/adjective endings to improve recall.
 * Only strips when result is still ≥ 3 chars.
 *
 * Covers:
 *  ошибки/ошибка → ошибк  (noun plural/genitive)
 *  развёртывание → развёртыва  (gerund → stem)
 *  установить → установ  (infinitive)
 *  настройки → настройк  (genitive plural)
 */
function russianLightStem(word: string): string {
  const w = word;
  // Longest first to avoid partial stripping
  // Verb infinitives / gerunds
  if (w.endsWith('ывание') && w.length > 7) return w.slice(0, -6);
  if (w.endsWith('ивание') && w.length > 7) return w.slice(0, -6);
  if (w.endsWith('ование') && w.length > 7) return w.slice(0, -6);
  if (w.endsWith('вание')  && w.length > 6) return w.slice(0, -5);
  if (w.endsWith('ение')   && w.length > 5) return w.slice(0, -4);
  if (w.endsWith('ание')   && w.length > 5) return w.slice(0, -4);
  if (w.endsWith('ить')    && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('ать')    && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('еть')    && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('уть')    && w.length > 4) return w.slice(0, -3);
  // Noun plural/genitive
  if (w.endsWith('ки')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ги')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ов')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ев')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ей')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ий')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ый')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ая')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ое')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ую')     && w.length > 4) return w.slice(0, -2);
  // Verb present tense
  if (w.endsWith('ет')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ют')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ут')     && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ят')     && w.length > 4) return w.slice(0, -2);
  return w;
}

/**
 * Turkish light stemmer — strips common agglutinative suffixes.
 * Turkish is highly agglutinative; this covers the most common inflectional ends.
 *
 * Covers:
 *  hatalar → hata  (-lar/-ler plural)
 *  sunucuda → sunucu  (-da/-de locative)
 *  dağıtımı → dağıtım  (-ı/-i/-u/-ü accusative)
 *  yüklemek → yükle  (-mek/-mak infinitive)
 */
function turkishLightStem(word: string): string {
  const w = word;
  // Suffixes longest-first
  if (w.endsWith('lardaki') && w.length > 7) return w.slice(0, -7);
  if (w.endsWith('lerdeki') && w.length > 7) return w.slice(0, -7);
  if (w.endsWith('ların')   && w.length > 6) return w.slice(0, -5);
  if (w.endsWith('lerin')   && w.length > 6) return w.slice(0, -5);
  if (w.endsWith('larda')   && w.length > 6) return w.slice(0, -5);
  if (w.endsWith('lerde')   && w.length > 6) return w.slice(0, -5);
  if (w.endsWith('ları')    && w.length > 5) return w.slice(0, -4);
  if (w.endsWith('leri')    && w.length > 5) return w.slice(0, -4);
  if (w.endsWith('mek')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('mak')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('ler')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('lar')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('nın')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('nin')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('nun')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('nün')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('da')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('de')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ta')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('te')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('dan')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('den')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('tan')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('ten')     && w.length > 4) return w.slice(0, -3);
  if (w.endsWith('ın')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('in')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('un')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ün')      && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ı')       && w.length > 4) return w.slice(0, -1);
  if (w.endsWith('i')       && w.length > 4) return w.slice(0, -1);
  if (w.endsWith('u')       && w.length > 4) return w.slice(0, -1);
  if (w.endsWith('ü')       && w.length > 4) return w.slice(0, -1);
  return w;
}

/**
 * Bengali (Bangla) light stemmer — strips common verbal and nominal suffixes.
 * Bengali is an Indo-Aryan language with moderate morphological complexity.
 * Only strips when result is still ≥ 2 chars.
 *
 * Covers:
 *  করছে/করেছে → কর  (progressive/perfect aspect)
 *  সার্ভারগুলো → সার্ভার  (-গুলো plural)
 *  সমস্যাটি → সমস্যা  (-টি singular marker)
 */
function bengaliLightStem(word: string): string {
  const w = word;
  // Plural / collective markers (longest first)
  if (w.endsWith('\u0997\u09c1\u09b2\u09cb') && w.length > 5) return w.slice(0, -4); // গুলো (-gulo plural)
  if (w.endsWith('\u0997\u09c1\u09b2\u09bf') && w.length > 5) return w.slice(0, -4); // গুলি (-guli plural)
  if (w.endsWith('\u09a6\u09c7\u09b0') && w.length > 4) return w.slice(0, -3); // দের (genitive plural)
  if (w.endsWith('\u09a6\u09bf\u0997\u09c7') && w.length > 5) return w.slice(0, -4); // দিগে
  // Definiteness / case markers
  if (w.endsWith('\u099f\u09bf') && w.length > 3) return w.slice(0, -2); // টি (singular definite)
  if (w.endsWith('\u099f\u09be') && w.length > 3) return w.slice(0, -2); // টা (singular definite)
  if (w.endsWith('\u0996\u09be\u09a8\u09be') && w.length > 5) return w.slice(0, -4); // খানা
  // Verbal suffixes
  if (w.endsWith('\u099b\u09c7') && w.length > 3) return w.slice(0, -2); // ছে (progressive)
  if (w.endsWith('\u099b\u09bf\u09b2') && w.length > 4) return w.slice(0, -3); // ছিল (past progressive)
  if (w.endsWith('\u09af\u09be\u09ac\u09c7') && w.length > 5) return w.slice(0, -4); // যাবে (future)
  if (w.endsWith('\u0995\u09b0\u09be') && w.length > 4) return w.slice(0, -3); // করা (infinitive)
  if (w.endsWith('\u0995\u09b0\u09c7') && w.length > 4) return w.slice(0, -3); // করে (present)
  if (w.endsWith('\u09b9\u09df') && w.length > 3) return w.slice(0, -2); // হয় (is/becomes)
  if (w.endsWith('\u09b9\u09ac\u09c7') && w.length > 4) return w.slice(0, -3); // হবে (will be)
  return w;
}

/**
 * Pre-process text BEFORE tokenization to split code identifiers.
 * Handles camelCase, PascalCase, snake_case, and kebab-case.
 *
 * Examples:
 *   deployServer       → deploy Server  (then lowercased → deploy server)
 *   HTMLParser         → HTML Parser
 *   my_api_key         → my api key
 *   get-user-by-id     → get user by id (hyphens preserved in regex, spaces also fine)
 *   BackendServiceImpl → Backend Service Impl
 */
function preprocessText(text: string): string {
  return text
    .replace(/[A-Za-z0-9]+/g, (wort) => {
      const geteilt = wort
        // camelCase boundary: lowercase/digit → uppercase
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        // Consecutive uppercase → uppercase+lowercase boundary: HTMLParser → HTML Parser
        .replace(/([A-Z]{2,})([A-Z][a-z])/g, '$1 $2');
      // Das ganze Wort klein dazu (12.12.2026): die Trennung haengt an der
      // Schreibweise. "40P01" gab 40 + p01, "40p01" gab 40p01; "PostgreSQL"
      // gab postgre + sql, "postgresql" gab postgresql. Frage und Lektion
      // teilten kein Wort, wenn eine Seite klein schrieb. Klein geschrieben hat
      // das ganze Wort keine Grenze mehr und bleibt eins. Lange Zeichenketten
      // (Schluessel, Hashes) bekommen kein zusaetzliches Wort.
      // Test: fehlercode-und-bezeichner-treffen.test.ts
      return geteilt === wort || wort.length > BEZEICHNER_GANZ_MAX ? geteilt : `${geteilt} ${wort.toLowerCase()}`;
    })
    // snake_case: replace underscores with spaces
    .replace(/_/g, ' ');
}

/** Bis zu dieser Laenge steht ein getrennter Bezeichner zusaetzlich ganz im Bestand. */
const BEZEICHNER_GANZ_MAX = 40;


// Maps tokens (English, Japanese katakana, Chinese, Korean, Arabic, Hebrew)
// to their equivalents in other languages. Used to expand tokens at search time
// so "deploy" finds documents containing "デプロイ" / "部署" / "배포", and vice versa.
//
// Keys must be lowercase. CJK values will be bigram-expanded at use time.
import {
  ohneUmlaute, deutscherStamm, ohneRueckumlaut, zerlegeKompositum, DEUTSCHE_FACHWOERTER,
} from './deutsch.js';

const CROSS_LINGUAL_MAP = new Map<string, string[]>([

  // ── Tech / Ecosystem synonyms (language-agnostic) ─────────────────────────
  ['javascript',    ['js', 'node', 'nodejs', 'ecmascript']],
  ['js',            ['javascript', 'node', 'nodejs']],
  ['typescript',    ['ts', 'javascript', 'js', 'tsc']],
  ['ts',            ['typescript', 'javascript', 'js']],
  ['python',        ['py', 'pip', 'django', 'flask', 'fastapi']],
  ['py',            ['python', 'pip']],
  ['golang',        ['go', 'gopher', 'goroutine']],
  ['go',            ['golang', 'goroutine']],
  ['rust',          ['cargo', 'rustlang', 'crates']],
  ['cargo',         ['rust', 'rustlang']],
  ['java',          ['jvm', 'maven', 'gradle', 'spring']],
  ['kotlin',        ['jvm', 'android', 'coroutine']],
  ['dotnet',        ['csharp', 'asp', 'nuget', 'aspnet']],
  ['postgresql',    ['postgres', 'pg', 'psql']],
  ['postgres',      ['postgresql', 'pg', 'psql']],
  ['mysql',         ['mariadb', 'sql']],
  ['mongodb',       ['mongo', 'nosql', 'bson', 'mongoose']],
  ['mongo',         ['mongodb', 'nosql', 'bson']],
  ['elasticsearch', ['elastic', 'opensearch', 'lucene', 'kibana']],
  ['elastic',       ['elasticsearch', 'opensearch']],
  ['kubernetes',    ['k8s', 'kube', 'kubectl', 'helm', 'k3s']],
  ['k8s',           ['kubernetes', 'kube', 'kubectl', 'helm']],
  ['helm',          ['kubernetes', 'k8s', 'chart']],
  ['terraform',     ['tf', 'hcl', 'iac', 'opentofu']],
  ['ansible',       ['playbook', 'automation']],
  ['grafana',       ['dashboard', 'visualization', 'metrics']],
  ['prometheus',    ['metrics', 'alert', 'scrape', 'grafana']],
  ['nginx',         ['proxy', 'webserver', 'ingress']],
  ['traefik',       ['proxy', 'ingress', 'router']],
  ['rabbitmq',      ['amqp', 'queue', 'broker', 'messaging']],
  ['kafka',         ['messaging', 'stream', 'broker']],
  ['grpc',          ['protobuf', 'proto', 'rpc']],
  ['graphql',       ['gql', 'resolver', 'schema']],
  ['react',         ['jsx', 'hooks', 'component', 'redux']],
  ['nextjs',        ['next', 'react', 'ssr', 'vercel']],
  ['vue',           ['vuejs', 'vite', 'nuxt']],
  ['angular',       ['ng', 'rxjs', 'typescript']],
  ['aws',           ['amazon', 'ec2', 's3', 'lambda', 'cloudwatch', 'ecs', 'eks']],
  ['gcp',           ['google cloud', 'gke', 'bigquery']],
  ['azure',         ['microsoft cloud', 'aks', 'devops']],
  ['s3',            ['bucket', 'object storage', 'aws']],
  ['lambda',        ['serverless', 'function', 'faas', 'aws']],
  ['jwt',           ['token', 'bearer', 'oauth', 'auth']],
  ['oauth',         ['oidc', 'auth', 'token', 'sso']],
  ['webhook',       ['callback', 'event', 'trigger']],
  ['cron',          ['schedule', 'job', 'timer']],
  ['yaml',          ['yml', 'config', 'manifest']],
  ['dotenv',        ['env', 'environment', 'envfile']],
  ['github',        ['git', 'actions', 'repo', 'ci']],
  ['gitlab',        ['git', 'pipeline', 'runner']],
  ['wireguard',     ['vpn', 'tunnel', 'wg']],
  ['prisma',        ['orm', 'database', 'schema', 'migration']],
  ['npm',           ['node', 'package', 'registry', 'yarn', 'pnpm']],
  ['yarn',          ['npm', 'package', 'node']],
  ['pip',           ['python', 'package', 'pypi']],
  ['brew',          ['homebrew', 'macos', 'package']],
  // English → all
  ['deploy',      ['デプロイ', '部署', '배포', 'deployment', 'deploying', 'نشر', 'פריסה', 'استقرار', 'तैनाती', 'bereitstellen', 'bereitstellung', 'déployer', 'déploiement', 'desplegar', 'despliegue', 'distribuire', 'distribuzione', 'implantar', 'implantação', 'развёртывание', 'развертывание', 'dağıtım', 'dağıtmak', 'triển khai']],
  ['deployment',  ['デプロイ', '部署', '배포', 'deploy', 'نشر', 'פריסה', 'استقرار', 'तैनाती', 'bereitstellung', 'déploiement', 'despliegue', 'distribuzione', 'implantação', 'развёртывание', 'dağıtım', 'triển khai']],
  ['container',   ['コンテナ', '容器', '컨테이너', 'docker']],
  ['server',      ['サーバー', 'サーバ', '服务器', '서버', 'سيرفر', 'שרת', 'سرور', 'सर्वर', 'сервер', 'sunucu', 'máy chủ']],
  ['database',    ['データベース', '数据库', '데이터베이스', 'db', 'قاعدة البيانات', 'datenbank', 'پایگاه داده', 'डेटाबेس', 'base de données', 'base de datos', 'banco de dados']],
  ['cache',       ['キャッシュ', '缓存', '캐시', 'كاش', 'מטמון', 'کش', 'कैश', 'кэш', 'önbellek', 'bộ đệm']],
  ['error',       ['エラー', '错误', '오류', 'خطأ', 'שגיאה', 'خطا', 'त्रुटि', 'गलती', 'exception', 'err', 'fehler', 'erreur', 'fallo', 'errore', 'erro', 'ошибка', 'hata', 'hatalı', 'lỗi']],
  ['bug',         ['バグ', '缺陷', '버그', 'issue', 'defect', 'خلل', 'اشکال', 'बग']],
  ['fix',         ['修正', '修复', '수정', 'bugfix', 'patch', 'hotfix', 'إصلاح', 'תיקון', 'رفع', 'सुधार', 'beheben', 'behoben', 'réparer', 'correction', 'arreglar', 'corrección', 'correggere', 'corrigir', 'исправить', 'исправление', 'düzeltmek', 'düzeltme']],
  ['build',       ['ビルド', '构建', '빌드', 'بناء', 'בנייה', 'ساخت', 'निर्माण', 'bauen', 'construire', 'construir', 'costruire', 'сборка', 'собрать', 'derleme', 'derlemek']],
  ['test',        ['テスト', '测试', '테스트', 'اختبار', 'בדיקה', 'آزمایش', 'परीक्षण', 'testen', 'tester', 'probar', 'testare', 'testar', 'тест', 'тестирование', 'test', 'testlemek']],
  ['auth',        ['認証', '认证', '인증', 'authentication', 'login', 'oauth', 'مصادقة', 'אימות', 'احراز هویت', 'प्रमाणीकरण', 'authentifizierung', 'authentification', 'autenticación', 'autenticazione', 'autenticação', 'аутентификация', 'авторизация', 'kimlik doğrulama', 'yetkilendirme']],
  ['authentication', ['auth', 'مصادقة', 'אימות', 'احراز هویت', 'प्रमाणीकरण', '認証', '认证', '인증', 'login', 'oauth', 'аутентификация', 'авторизация', 'kimlik doğrulama']],
  ['environment', ['環境', '环境', '환경', 'env', 'بيئة', 'סביבה', 'umgebung', 'environnement', 'entorno', 'ambiente', 'среда', 'окружение', 'ortam']],
  ['secret',      ['key', 'token', 'password', 'jwt', 'مفتاح', 'מפתח', 'geheimnis', 'schlüssel', 'clave', 'clé', 'chiave', 'chave', 'секрет', 'ключ', 'gizli', 'anahtar']],
  ['problem',     ['error', 'issue', 'bug', 'failure', 'مشكلة', '問題', '오류', 'fehler', 'problème', 'problema', 'проблема', 'ошибка', 'sorun', 'problem']],
  ['kubernetes',  ['クベルネテス', 'k8s', 'kube']],
  ['network',     ['ネットワーク', '网络', '네트워크', 'شبكة', 'רשת', 'شبکه', 'नेटवर्क', 'netzwerk', 'réseau', 'red', 'rete', 'rede', 'сеть', 'ağ']],
  ['timeout',     ['タイムアウト', '超时', '타임아웃', 'مهلة']],
  ['memory',      ['メモリ', '内存', '메모리', 'ram', 'ذاكرة', 'זיכרון', 'حافظه', 'मेमोरी', 'speicher', 'mémoire', 'memoria', 'memória', 'память', 'bellek', 'hafıza']],
  ['config',      ['設定', '配置', '설정', 'configuration', 'settings', 'conf', 'إعدادات', 'הגדרות', 'پیکربندی', 'कॉन्फ़िग', 'konfiguration', 'einstellungen', 'configuración', 'configurazione', 'configuração', 'конфигурация', 'настройки', 'yapılandırma', 'ayarlar']],
  ['install',     ['インストール', '安装', '설치', 'تثبيت', 'התקנה', 'نصب', 'इंस्टॉल', 'installieren', 'installer', 'instalar', 'installare', 'установить', 'установка', 'yüklemek', 'kurulum']],
  ['update',      ['アップデート', '更新', '업데이트', 'upgrade', 'تحديث', 'עדכון', 'به‌روزرسانی', 'अपडेट', 'aktualisieren', 'aktualisierung', 'actualizar', 'aggiornare', 'atualizar', 'обновление', 'обновить', 'güncelleme']],
  ['log',         ['ログ', '日志', '로그', 'logging', 'سجل', 'יומן', 'ثبت', 'लॉग', 'protokoll', 'protokolle', 'journal', 'registro', 'журнал', 'лог', 'günlük']],
  ['port',        ['ポート', '端口', '포트', 'منفذ', 'פורט']],
  ['file',        ['ファイル', '文件', '파일', 'ملف', 'קובץ']],
  ['image',       ['イメージ', '镜像', '이미지', 'صورة', 'תמונה', 'abbild', 'imagen', 'imagem']],
  ['volume',      ['ボリューム', '卷', '볼륨']],
  ['cluster',     ['クラスター', '集群', '클러스터']],
  ['node',        ['ノード', '节点', '노드']],
  ['service',     ['サービス', '服务', '서비스', 'svc', 'خدمة', 'שירות', 'dienst', 'servicio', 'servizio', 'serviço', 'сервис', 'служба', 'servis', 'hizmet']],
  ['certificate', ['証明書', '证书', '인증서', 'cert', 'ssl', 'tls', 'شهادة', 'תעודה']],
  ['password',    ['パスワード', '密码', '비밀번호', 'passwd', 'pwd', 'كلمة المرور', 'סיסמה']],
  ['token',       ['トークン', '令牌', '토큰', 'jwt', 'secret', 'رمز', 'אסימון']],
  ['health',      ['ヘルス', '健康', '헬스', 'healthcheck', 'probe', 'صحة']],
  ['migration',   ['マイグレーション', '迁移', '마이그레이션', 'migrate', 'هجرة']],
  ['backup',      ['バックアップ', '备份', '백업', 'نسخ احتياطي', 'גיבוי', 'پشتیبان‌گیری', 'बैकअप', 'sicherung', 'sauvegarde', 'respaldo', 'cópia de segurança', 'резервная копия', 'резерв', 'yedekleme']],
  ['monitor',     ['モニター', '监控', '모니터링', 'monitoring', 'metrics', 'alert', 'مراقبة', 'ניטור', 'نظارت', 'निगरानी', 'überwachung', 'surveiller', 'monitoreo', 'monitorare', 'monitorar', 'мониторинг', 'наблюдение', 'izleme']],
  ['performance', ['パフォーマンス', '性能', '성능', 'latency', 'throughput', 'عملکرد', 'प्रदर्शन', 'leistung', 'performances', 'rendimiento', 'prestazioni', 'desempenho', 'производительность', 'быстродействие', 'performans']],
  ['connection',  ['接続', '连接', '연결', 'conn', 'socket', 'اتصال', 'חיבור', 'اتصال', 'कनेक्शन', 'verbindung', 'connexion', 'conexión', 'connessione', 'conexão']],
  ['queue',       ['キュー', '队列', '큐', 'طابور', 'warteschlange', 'file d\'attente', 'cola', 'coda', 'fila']],
  ['redis',       ['レディス', '레디스']],
  ['nginx',       ['エンジンエックス']],
  ['linux',       ['リナックス', 'لينكس']],
  ['api',         ['エーピーアイ', '接口', 'endpoint', 'واجهة برمجية', 'ממשק']],
  ['healthcheck', ['ヘルスチェック', 'health', 'probe', 'فحص الصحة']],
  ['loadbalancer',['ロードバランサー', '负载均衡', '로드밸런서', 'lb']],
  ['ssl',         ['tls', 'https', 'certificate', 'cert']],
  ['tls',         ['ssl', 'https', 'certificate', 'cert']],
  ['docker',      ['container', 'コンテナ', '容器', '컨테이너', 'دوكر']],
  ['git',         ['version control', 'repo', 'repository', 'commit', 'push', 'pull']],
  ['ci',          ['pipeline', 'github actions', 'gitlab', 'jenkins', 'build']],
  ['cd',          ['deploy', 'deployment', 'release']],
  ['debug',       ['デバッグ', '调试', '디버그', 'debugging', 'breakpoint', 'تصحيح', 'איתור באגים', 'اشکال‌زدایی', 'डीबग', 'debuggen', 'déboguer', 'depurar', 'отладка', 'дебаг', 'hata ayıklama']],
  ['crash',       ['クラッシュ', '崩溃', '크래시', 'panic', 'segfault', 'انهيار', 'קריסה', 'خرابی', 'क्रैश', 'absturz', 'panne', 'plantage', 'caída', 'falha', 'сбой', 'крэш', 'çökme', 'çöküş']],
  ['restart',     ['再起動', '重启', '재시작', 'reboot', 'إعادة تشغيل', 'הפעלה מחדש', 'راه‌اندازی مجدد', 'पुنरारंभ', 'neustart', 'redémarrer', 'reiniciar', 'riavviare']],
  ['permission',  ['権限', '权限', '권한', 'access', 'acl', 'chmod', 'صلاحية', 'הרשאה', 'مجوز', 'अनुमति', 'berechtigung', 'berechtigungen', 'permiso', 'permesso', 'permissão', 'разрешение', 'доступ', 'izin', 'yetki']],
  // Japanese katakana → English
  ['デプロイ',    ['deploy', 'deployment']],
  ['コンテナ',    ['container', 'docker']],
  ['サーバー',    ['server']],
  ['サーバ',      ['server']],
  ['データベース',['database', 'db']],
  ['キャッシュ',  ['cache']],
  ['エラー',      ['error', 'err']],
  ['バグ',        ['bug', 'issue']],
  ['ビルド',      ['build']],
  ['テスト',      ['test']],
  ['認証',        ['auth', 'authentication']],
  ['設定',        ['config', 'configuration']],
  ['インストール',['install']],
  ['アップデート',['update', 'upgrade']],
  ['ログ',        ['log', 'logs']],
  ['ポート',      ['port']],
  ['ファイル',    ['file']],
  ['イメージ',    ['image']],
  ['クラスター',  ['cluster']],
  ['ノード',      ['node']],
  ['サービス',    ['service']],
  ['パスワード',  ['password']],
  ['トークン',    ['token']],
  ['バックアップ',['backup']],
  ['モニター',    ['monitor', 'monitoring']],
  ['接続',        ['connection']],
  ['キュー',      ['queue']],
  ['ヘルスチェック',['healthcheck', 'health check', 'health']],
  ['ロードバランサー',['loadbalancer', 'load balancer']],
  ['デバッグ',    ['debug']],
  ['クラッシュ',  ['crash', 'panic']],
  ['再起動',      ['restart', 'reboot']],
  ['権限',        ['permission', 'access']],
  // Chinese → English
  ['部署',        ['deploy', 'deployment']],
  ['容器',        ['container', 'docker']],
  ['服务器',      ['server']],
  ['数据库',      ['database']],
  ['缓存',        ['cache']],
  ['错误',        ['error']],
  ['修复',        ['fix', 'bugfix']],
  ['构建',        ['build']],
  ['测试',        ['test']],
  ['认证',        ['auth']],
  ['配置',        ['config']],
  ['安装',        ['install']],
  ['更新',        ['update']],
  ['日志',        ['log']],
  ['端口',        ['port']],
  ['镜像',        ['image']],
  ['集群',        ['cluster']],
  ['节点',        ['node']],
  ['服务',        ['service']],
  ['密码',        ['password']],
  ['令牌',        ['token']],
  ['备份',        ['backup']],
  ['监控',        ['monitor']],
  ['连接',        ['connection']],
  ['队列',        ['queue']],
  ['性能',        ['performance']],
  ['内存',        ['memory']],
  ['调试',        ['debug']],
  ['崩溃',        ['crash']],
  ['重启',        ['restart']],
  ['权限',        ['permission']],
  // Korean → English
  ['배포',        ['deploy', 'deployment']],
  ['컨테이너',    ['container']],
  ['서버',        ['server']],
  ['데이터베이스',['database']],
  ['캐시',        ['cache']],
  ['오류',        ['error']],
  ['수정',        ['fix']],
  ['빌드',        ['build']],
  ['테스트',      ['test']],
  ['인증',        ['auth']],
  ['설정',        ['config']],
  ['설치',        ['install']],
  ['업데이트',    ['update']],
  ['로그',        ['log']],
  ['포트',        ['port']],
  ['이미지',      ['image']],
  ['클러스터',    ['cluster']],
  ['노드',        ['node']],
  ['서비스',      ['service']],
  ['토큰',        ['token']],
  ['백업',        ['backup']],
  ['모니터링',    ['monitor']],
  ['연결',        ['connection']],
  ['큐',          ['queue']],
  ['성능',        ['performance']],
  ['메모리',      ['memory']],
  ['디버그',      ['debug']],
  ['크래시',      ['crash']],
  ['재시작',      ['restart']],
  ['권한',        ['permission']],
  // Arabic → English
  ['خطأ',              ['error']],
  ['إصلاح',            ['fix']],
  ['بناء',             ['build']],
  ['اختبار',           ['test']],
  ['مصادقة',           ['auth', 'authentication']],
  ['إعدادات',          ['config', 'configuration']],
  ['تثبيت',            ['install']],
  ['تحديث',            ['update', 'upgrade']],
  ['سجل',              ['log']],
  ['صورة',             ['image']],
  ['خدمة',             ['service']],
  ['نسخ احتياطي',      ['backup']],
  ['مراقبة',           ['monitor', 'monitoring']],
  ['اتصال',            ['connection']],
  ['ذاكرة',            ['memory']],
  ['تصحيح',            ['debug', 'debugging']],
  ['شبكة',             ['network']],
  // Additional Arabic → English (covering blog post examples + common terms)
  ['نشر',              ['deploy', 'deployment']],
  ['انهيار',           ['crash', 'panic']],
  ['طابور',            ['queue']],
  ['رمز',              ['token', 'secret']],
  ['كاش',              ['cache']],
  ['منفذ',             ['port']],
  ['سيرفر',            ['server']],
  ['قاعدة البيانات',   ['database', 'db']],
  ['إعادة تشغيل',      ['restart', 'reboot']],
  ['صلاحية',           ['permission', 'access']],
  ['تطبيق',            ['application', 'app']],
  ['مفتاح',            ['key', 'token', 'secret']],
  ['واجهة برمجية',     ['api', 'interface']],
  ['فحص الصحة',        ['healthcheck', 'health']],
  ['حاوية',            ['container', 'docker']],
  ['عقدة',             ['node']],
  ['سرعة',             ['performance', 'speed']],
  ['قرص',              ['disk', 'storage']],
  ['خادم',             ['server']],
  ['برنامج',           ['application', 'software', 'app']],
  // Arabic terms from blog examples
  ['مشكلة',            ['error', 'issue', 'bug', 'problem', 'failure']],
  ['بيئة',             ['environment', 'env']],
  ['متغيرات',          ['variables', 'env', 'environment']],
  ['إنتاج',            ['production', 'prod']],
  ['سري',              ['secret', 'key', 'token']],
  ['مفتاح سري',        ['secret', 'key']],
  // Hebrew → English
  ['שגיאה',            ['error']],
  ['תיקון',            ['fix']],
  ['בנייה',            ['build']],
  ['בדיקה',            ['test']],
  ['אימות',            ['auth', 'authentication']],
  ['הגדרות',           ['config', 'configuration']],
  ['התקנה',            ['install']],
  ['עדכון',            ['update', 'upgrade']],
  ['יומן',             ['log']],
  ['שרת',              ['server']],
  ['שירות',            ['service']],
  ['גיבוי',            ['backup']],
  ['ניטור',            ['monitor', 'monitoring']],
  ['חיבור',            ['connection']],
  ['זיכרון',           ['memory']],
  ['רשת',              ['network']],
  ['תמונה',            ['image']],
  ['סיסמה',            ['password']],
  ['הרשאה',            ['permission', 'access']],
  // Additional Hebrew → English (covering blog post examples + common terms)
  ['קריסה',            ['crash', 'panic']],
  ['תור',              ['queue']],
  ['מטמון',            ['cache']],
  ['אסימון',           ['token', 'secret']],
  ['פורט',             ['port']],
  ['איתור באגים',      ['debug', 'debugging']],
  ['הפעלה מחדש',       ['restart', 'reboot']],
  ['מיכל',             ['container', 'docker']],
  ['יישום',            ['application', 'app']],
  ['מפתח',             ['key', 'token', 'secret']],
  ['בדיקת תקינות',     ['healthcheck', 'health']],
  ['ממשק תכנות',       ['api', 'interface']],
  ['ביצועים',          ['performance']],
  ['אחסון',            ['storage', 'disk']],
  // Hebrew terms from blog examples
  ['פריסה',            ['deploy', 'deployment']],
  ['בעיה',             ['error', 'issue', 'bug', 'problem']],
  ['סביבה',            ['environment', 'env']],
  ['ייצור',            ['production', 'prod']],
  ['סודי',             ['secret', 'key', 'token']],
  ['מפתח סודי',        ['secret', 'key']],

  // ── Farsi/Persian → English ───────────────────────────────────────────────
  ['استقرار',          ['deploy', 'deployment']],
  ['خطا',              ['error', 'err']],         // Farsi: خطا  vs Arabic: خطأ
  ['اشکال',            ['bug', 'issue', 'error']],
  ['رفع اشکال',        ['fix', 'debug', 'debugging']],
  ['ساخت',             ['build']],
  ['آزمایش',           ['test']],
  ['احراز هویت',       ['auth', 'authentication']],
  ['پیکربندی',         ['config', 'configuration']],
  ['نصب',              ['install']],
  ['به‌روزرسانی',      ['update', 'upgrade']],
  ['ثبت',              ['log']],
  ['سرور',             ['server']],
  ['پایگاه داده',      ['database', 'db']],
  ['شبکه',             ['network']],              // Farsi شبکه vs Arabic شبكة
  ['حافظه',            ['memory', 'ram']],        // Farsi حافظه vs Arabic ذاكرة
  ['کش',               ['cache']],
  ['اشکال‌زدایی',      ['debug', 'debugging']],
  ['خرابی',            ['crash', 'failure', 'error']],
  ['راه‌اندازی مجدد',  ['restart', 'reboot']],
  ['مجوز',             ['permission', 'access']],
  ['پشتیبان‌گیری',     ['backup']],
  ['عملکرد',           ['performance']],
  ['مشکل',             ['problem', 'issue', 'error']],
  ['سرویس',            ['service']],
  ['کلید',             ['key', 'token', 'secret']],
  ['محیط',             ['environment', 'env']],
  ['تولید',            ['production', 'prod']],
  ['رمز',              ['secret', 'key', 'token']],
  ['اتصال',            ['connection', 'conn']],

  // ── Hindi (Devanagari) → English ──────────────────────────────────────────
  ['तैनाती',           ['deploy', 'deployment']],
  ['तैना',             ['deploy', 'deployment']],  // stemmed form
  ['त्रुटि',           ['error', 'err']],
  ['गलती',             ['error', 'bug', 'issue']],
  ['सुधार',            ['fix', 'bugfix']],
  ['निर्माण',          ['build']],
  ['परीक्षण',          ['test']],
  ['प्रमाणीकरण',       ['auth', 'authentication']],
  ['विन्यास',          ['config', 'configuration']],
  ['कॉन्फ़िगरेशन',     ['config', 'configuration']],
  ['इंस्टॉल',          ['install']],
  ['अपडेट',            ['update', 'upgrade']],
  ['लॉग',              ['log']],
  ['सर्वर',            ['server']],
  ['डेटाबेस',          ['database', 'db']],
  ['नेटवर्क',          ['network']],
  ['मेमोरी',           ['memory', 'ram']],
  ['कैश',              ['cache']],
  ['डीबग',             ['debug', 'debugging']],
  ['क्रैश',            ['crash', 'panic']],
  ['पुनरारंभ',         ['restart', 'reboot']],
  ['अनुमति',           ['permission', 'access']],
  ['बैकअप',            ['backup']],
  ['प्रदर्शन',         ['performance']],
  ['समस्या',           ['problem', 'issue', 'error']],
  ['सेवा',             ['service']],
  ['कनेक्शन',          ['connection', 'conn']],
  ['पासवर्ड',          ['password']],
  ['टोकन',             ['token', 'secret']],
  ['वातावरण',          ['environment', 'env']],
  ['उत्पादन',          ['production', 'prod']],

  // ── European languages → English ─────────────────────────────────────────
  // German (Deutsch) → English
  ['fehler',          ['error', 'err']],
  ['absturz',         ['crash', 'panic']],
  ['bug',             ['bug', 'issue']],  // same word, keep for completeness
  ['beheben',         ['fix', 'bugfix']],
  ['behoben',         ['fix', 'fixed']],
  ['lösung',          ['solution', 'fix']],
  ['bauen',           ['build']],
  ['testen',          ['test']],
  ['authentifizierung',['auth', 'authentication']],
  ['konfiguration',   ['config', 'configuration']],
  ['einstellungen',   ['config', 'settings']],
  ['installieren',    ['install']],
  ['installiert',     ['install', 'installed']],
  ['aktualisieren',   ['update', 'upgrade']],
  ['aktualisierung',  ['update', 'upgrade']],
  ['protokoll',       ['log']],
  ['protokolle',      ['log', 'logs']],
  ['abbild',          ['image']],
  ['knoten',          ['node']],
  ['dienst',          ['service']],
  ['sicherung',       ['backup']],
  ['überwachung',     ['monitor', 'monitoring']],
  ['verbindung',      ['connection', 'conn']],
  ['warteschlange',   ['queue']],
  ['leistung',        ['performance']],
  ['speicher',        ['memory', 'storage']],
  ['debuggen',        ['debug', 'debugging']],
  ['neustart',        ['restart', 'reboot']],
  ['berechtigung',    ['permission', 'access']],
  ['berechtigungen',  ['permission', 'access', 'acl']],
  ['netzwerk',        ['network']],
  ['datenbank',       ['database', 'db']],
  ['bereitstellen',   ['deploy', 'deployment']],
  ['bereitstellung',  ['deploy', 'deployment']],
  // 'container' and 'server' are the same in German/French/Spanish/Italian/Portuguese
  ['kaputt',          ['broken', 'error', 'crash']],
  ['funktioniert',    ['works', 'working']],
  ['geht nicht',      ['not working', 'broken', 'error']],
  ['schlüssel',       ['key', 'token', 'secret']],
  ['zertifikat',      ['certificate', 'cert', 'ssl', 'tls']],
  ['umgebung',        ['environment', 'env']],
  ['variablen',       ['variables', 'env', 'environment']],
  ['aufgabe',         ['task', 'job']],
  ['wartung',         ['maintenance']],
  ['speicherleck',    ['memory leak', 'memory']],
  ['schnittstelle',   ['interface', 'api']],

  // French (Français) → English
  ['erreur',          ['error', 'err']],
  ['réparer',         ['fix']],
  ['correction',      ['fix', 'bugfix']],
  ['construire',      ['build']],
  ['tester',          ['test']],
  ['authentification',['auth', 'authentication']],
  ['configuration',   ['config', 'configuration']],
  ['installer',       ['install']],
  ['installation',    ['install']],
  ['mettre',          ['update', 'upgrade']],
  ['journal',         ['log', 'logs']],
  ['nœud',            ['node']],
  ['sauvegarde',      ['backup']],
  ['surveiller',      ['monitor', 'monitoring']],
  ['connexion',       ['connection']],
  ['mémoire',         ['memory']],
  ['déboguer',        ['debug']],
  ['redémarrer',      ['restart', 'reboot']],
  ['réseau',          ['network']],
  ['base de données', ['database', 'db']],
  ['déployer',        ['deploy']],
  ['déploiement',     ['deploy', 'deployment']],
  ['clé',             ['key', 'token']],
  ['certificat',      ['certificate', 'cert', 'ssl']],
  ['environnement',   ['environment', 'env']],
  ['panne',           ['crash', 'outage', 'failure']],
  ['plantage',        ['crash', 'panic']],
  ['interface',       ['interface', 'api']],
  ['performances',    ['performance']],
  ['stockage',        ['storage', 'disk']],
  ['file attente',    ['queue']],

  // Spanish (Español) → English
  ['arreglar',        ['fix']],
  ['corrección',      ['fix', 'bugfix']],
  ['construir',       ['build']],
  ['probar',          ['test']],
  ['autenticación',   ['auth', 'authentication']],
  ['configuración',   ['config', 'configuration']],
  ['instalar',        ['install']],
  ['actualizar',      ['update', 'upgrade']],
  ['actualización',   ['update', 'upgrade']],
  ['registro',        ['log', 'registry']],
  ['nodo',            ['node']],
  ['servicio',        ['service']],
  ['contraseña',      ['password']],
  ['copia de seguridad',['backup']],
  ['respaldo',        ['backup']],
  ['monitorear',      ['monitor']],
  ['monitoreo',       ['monitoring']],
  ['conexión',        ['connection']],
  ['rendimiento',     ['performance']],
  ['memoria',         ['memory']],
  ['depurar',         ['debug']],
  ['fallo',           ['crash', 'failure', 'error']],
  ['caída',           ['crash', 'outage']],
  ['reiniciar',       ['restart', 'reboot']],
  ['permiso',         ['permission']],
  ['permisos',        ['permission', 'access']],
  ['red',             ['network']],
  ['base de datos',   ['database', 'db']],
  ['desplegar',       ['deploy']],
  ['despliegue',      ['deploy', 'deployment']],
  ['clave',           ['key', 'token', 'secret']],
  ['certificado',     ['certificate', 'cert', 'ssl']],
  ['entorno',         ['environment', 'env']],
  ['cola',            ['queue']],
  ['interfaz',        ['interface', 'api']],
  ['imagen',          ['image']],

  // Italian (Italiano) → English
  ['errore',          ['error', 'err']],
  ['correggere',      ['fix']],
  ['costruire',       ['build']],
  ['testare',         ['test']],
  ['autenticazione',  ['auth', 'authentication']],
  ['configurazione',  ['config', 'configuration']],
  ['installare',      ['install']],
  ['aggiornare',      ['update', 'upgrade']],
  ['aggiornamento',   ['update', 'upgrade']],
  ['registro',        ['log']],
  ['nodo',            ['node']],
  ['servizio',        ['service']],
  ['password',        ['password']],
  ['backup',          ['backup']],
  ['monitorare',      ['monitor']],
  ['connessione',     ['connection']],
  ['prestazioni',     ['performance']],
  ['memoria',         ['memory']],
  ['debug',           ['debug']],
  ['arresto anomalo', ['crash']],
  ['riavviare',       ['restart']],
  ['permesso',        ['permission']],
  ['rete',            ['network']],
  ['database',        ['database', 'db']],
  ['distribuire',     ['deploy']],
  ['distribuzione',   ['deploy', 'deployment']],
  ['chiave',          ['key', 'token', 'secret']],
  ['certificato',     ['certificate', 'cert']],
  ['ambiente',        ['environment', 'env']],
  ['coda',            ['queue']],
  ['immagine',        ['image']],

  // Portuguese (Português) → English
  ['erro',            ['error', 'err']],
  ['corrigir',        ['fix']],
  ['construir',       ['build']],
  ['testar',          ['test']],
  ['autenticação',    ['auth', 'authentication']],
  ['configuração',    ['config', 'configuration']],
  ['instalar',        ['install']],
  ['atualizar',       ['update', 'upgrade']],
  ['atualização',     ['update', 'upgrade']],
  ['registro',        ['log']],
  ['nó',              ['node']],
  ['serviço',         ['service']],
  ['senha',           ['password']],
  ['cópia de segurança',['backup']],
  ['monitorar',       ['monitor']],
  ['conexão',         ['connection']],
  ['desempenho',      ['performance']],
  ['memória',         ['memory']],
  ['depurar',         ['debug']],
  ['falha',           ['crash', 'failure', 'error']],
  ['reiniciar',       ['restart']],
  ['permissão',       ['permission']],
  ['rede',            ['network']],
  ['banco de dados',  ['database', 'db']],
  ['implantar',       ['deploy']],
  ['implantação',     ['deploy', 'deployment']],
  ['chave',           ['key', 'token', 'secret']],
  ['certificado',     ['certificate', 'cert']],
  ['ambiente',        ['environment', 'env']],
  ['fila',            ['queue']],
  ['imagem',          ['image']],

  // ── Russian (Cyrillic) → English ──────────────────────────────────────────
  ['ошибка',          ['error', 'err']],
  ['ошибки',          ['error', 'err']],
  ['сбой',            ['crash', 'failure', 'error']],
  ['крэш',            ['crash', 'panic']],
  ['баг',             ['bug', 'issue']],
  ['исправить',       ['fix', 'bugfix']],
  ['исправление',     ['fix', 'patch']],
  ['сборка',          ['build']],
  ['собрать',         ['build']],
  ['тест',            ['test']],
  ['тестирование',    ['test', 'testing']],
  ['аутентификация',  ['auth', 'authentication']],
  ['авторизация',     ['auth', 'authorization']],
  ['конфигурация',    ['config', 'configuration']],
  ['настройки',       ['config', 'settings']],
  ['установить',      ['install']],
  ['установка',       ['install']],
  ['обновление',      ['update', 'upgrade']],
  ['обновить',        ['update', 'upgrade']],
  ['журнал',          ['log']],
  ['лог',             ['log', 'logs']],
  ['сервер',          ['server']],
  ['база данных',     ['database', 'db']],
  ['сеть',            ['network']],
  ['память',          ['memory', 'ram']],
  ['кэш',             ['cache']],
  ['отладка',         ['debug', 'debugging']],
  ['перезапуск',      ['restart', 'reboot']],
  ['перезагрузка',    ['restart', 'reboot']],
  ['разрешение',      ['permission', 'access']],
  ['доступ',          ['permission', 'access']],
  ['резерв',          ['backup']],
  ['производительность', ['performance']],
  ['проблема',        ['problem', 'issue', 'error']],
  ['сервис',          ['service']],
  ['служба',          ['service']],
  ['подключение',     ['connection', 'conn']],
  ['соединение',      ['connection', 'conn']],
  ['развёртывание',   ['deploy', 'deployment']],
  ['развертывание',   ['deploy', 'deployment']],
  ['развёрт',         ['deploy', 'deployment']],  // stemmed form
  ['разверт',         ['deploy', 'deployment']],  // stemmed form
  ['контейнер',       ['container', 'docker']],
  ['образ',           ['image']],
  ['кластер',         ['cluster']],
  ['узел',            ['node']],
  ['секрет',          ['secret', 'key', 'token']],
  ['ключ',            ['key', 'token', 'secret']],
  ['пароль',          ['password']],
  ['токен',           ['token', 'secret']],
  ['мониторинг',      ['monitor', 'monitoring']],
  ['наблюдение',      ['monitor', 'monitoring']],
  ['мигрировать',     ['migrate', 'migration']],
  ['миграция',        ['migrate', 'migration']],

  // ── Turkish (Latin + special chars ğ/ş/ı) → English ─────────────────────
  ['hata',            ['error', 'err']],
  ['hatalı',          ['error', 'err']],
  ['çökme',           ['crash', 'panic']],
  ['çöküş',           ['crash', 'failure']],
  ['düzeltmek',       ['fix', 'bugfix']],
  ['düzeltme',        ['fix', 'patch']],
  ['derleme',         ['build']],
  ['derlemek',        ['build']],
  ['test',            ['test']],
  ['testlemek',       ['test', 'testing']],
  ['kimlik doğrulama',['auth', 'authentication']],
  ['yetkilendirme',   ['auth', 'authorization']],
  ['yapılandırma',    ['config', 'configuration']],
  ['ayarlar',         ['config', 'settings']],
  ['yüklemek',        ['install']],
  ['kurulum',         ['install']],
  ['güncelleme',      ['update', 'upgrade']],
  ['günlük',          ['log']],
  ['sunucu',          ['server']],
  ['veritabanı',      ['database', 'db']],
  ['ağ',              ['network']],
  ['bellek',          ['memory', 'ram']],
  ['önbellek',        ['cache']],
  ['hata ayıklama',   ['debug', 'debugging']],
  ['yeniden başlatma',['restart', 'reboot']],
  ['izin',            ['permission', 'access']],
  ['yetki',           ['permission', 'access', 'acl']],
  ['yedekleme',       ['backup']],
  ['performans',      ['performance']],
  ['sorun',           ['problem', 'issue', 'error']],
  ['servis',          ['service']],
  ['hizmet',          ['service']],
  ['bağlantı',        ['connection', 'conn']],
  ['dağıtım',         ['deploy', 'deployment']],
  ['dağıtmak',        ['deploy']],
  ['konteyner',       ['container', 'docker']],
  ['küme',            ['cluster']],
  ['düğüm',           ['node']],
  ['gizli',           ['secret', 'key']],
  ['anahtar',         ['key', 'token', 'secret']],
  ['şifre',           ['password']],
  ['izleme',          ['monitor', 'monitoring']],
  ['göç',             ['migrate', 'migration']],

  // ── Vietnamese (Latin + Latin Extended Additional U+1EA0–U+1EF9) → English ─
  ['triển khai',      ['deploy', 'deployment']],
  ['triển',           ['deploy', 'deployment']],  // split token form
  ['lỗi',             ['error', 'err']],
  ['sửa lỗi',         ['fix', 'bugfix', 'debug']],
  ['xây dựng',        ['build']],
  ['kiểm tra',        ['test']],
  ['xác thực',        ['auth', 'authentication']],
  ['cấu hình',        ['config', 'configuration']],
  ['cài đặt',         ['install']],
  ['cập nhật',        ['update', 'upgrade']],
  ['nhật ký',         ['log']],
  ['máy chủ',         ['server']],
  ['cơ sở dữ liệu',   ['database', 'db']],
  ['mạng',            ['network']],
  ['bộ nhớ',          ['memory', 'ram']],
  ['bộ đệm',          ['cache']],
  ['gỡ lỗi',          ['debug', 'debugging']],
  ['sự cố',           ['crash', 'failure', 'error']],
  ['khởi động lại',   ['restart', 'reboot']],
  ['quyền',           ['permission', 'access']],
  ['sao lưu',         ['backup']],
  ['hiệu suất',       ['performance']],
  ['vấn đề',          ['problem', 'issue', 'error']],
  ['dịch vụ',         ['service']],
  ['kết nối',         ['connection', 'conn']],
  ['vùng chứa',       ['container', 'docker']],
  ['nút',             ['node']],
  ['khóa',            ['key', 'token', 'secret']],
  ['mật khẩu',        ['password']],
  ['giám sát',        ['monitor', 'monitoring']],
  ['di chuyển',       ['migrate', 'migration']],
]);

/**
 * Expand a token to its cross-lingual synonyms.
 * Returns synonyms to be added to the token stream (pre-tokenized).
 * CJK synonyms are NOT pre-bigram'd here — caller handles that.
 */
/**
 * Die deutschen Eintraege werden NACH dem Aufbau der Haupttabelle ergaenzt und
 * dabei umlautfrei geschrieben.
 *
 * Warum umlautfrei: die vorhandenen deutschen Eintraege standen mit echten
 * Umlauten (`loesung` als `lösung`), waehrend Lektionen und Fragen oft `ae/oe/ue`
 * tippen. Damit fand `ueberwachung` den Eintrag `überwachung` nie — zwei
 * Schreibweisen desselben Wortes, und die Suche hielt sie fuer verschieden.
 * Gemessen am 19.08.2026.
 *
 * Der bestehende Schluessel bleibt stehen; es kommt nur die umlautfreie Form
 * dazu. Wer `überwachung` tippt, wird beim Zerlegen ohnehin auf `ueberwachung`
 * gebracht.
 */
for (const [wort, synonyme] of CROSS_LINGUAL_MAP) {
  const ohne = ohneUmlaute(wort);
  if (ohne !== wort && !CROSS_LINGUAL_MAP.has(ohne)) CROSS_LINGUAL_MAP.set(ohne, synonyme);
}
for (const [wort, synonyme] of DEUTSCHE_FACHWOERTER) {
  const vorhanden = CROSS_LINGUAL_MAP.get(wort);
  CROSS_LINGUAL_MAP.set(wort, vorhanden ? [...new Set([...vorhanden, ...synonyme])] : [...synonyme]);
}

/**
 * Grundwoerter fuer die Zerlegung zusammengesetzter Woerter.
 *
 * Es ist die Wortliste selbst — bewusst KEINE zweite Liste. Wer ein Wortpaar
 * eintraegt, macht es damit auch als Grundwort verfuegbar. Eine Wahrheit an
 * zwei Orten zu pflegen ist die Fehlerklasse, die uns hier am haeufigsten
 * trifft.
 */
const GRUNDWOERTER = new Set<string>(
  [...CROSS_LINGUAL_MAP.keys()].filter(k => k.length >= 4 && /^[a-z]+$/.test(ohneUmlaute(k))).map(ohneUmlaute),
);

function expandCrossLingual(token: string): string[] {
  const direkt = CROSS_LINGUAL_MAP.get(token);
  if (direkt) return direkt;
  // Umlautfreie Schreibweise probieren, bevor aufgegeben wird.
  const ohne = ohneUmlaute(token);
  return ohne !== token ? (CROSS_LINGUAL_MAP.get(ohne) ?? []) : [];
}

/**
 * Die Rueckrichtung: in welchem lateinischen Eintrag steht ein CJK-Wort?
 *
 * Die Tabelle fuehrt `migration` -> `マイグレーション`, aber nicht umgekehrt;
 * nur ein Teil der CJK-Woerter hat einen eigenen Schluessel (`デプロイ` ja,
 * `マイグレーション` nein). Hier wird die Rueckrichtung einmal aus der Tabelle
 * gelesen, OHNE sie selbst zu aendern: `expandCrossLingual` bleibt, wie es war.
 * Nur die wortweise Nachschlage-Stufe (cjk-zerlegen.ts) und das Tor der
 * Einblendung benutzen sie.
 */
let _rueckwaerts: Map<string, string[]> | null = null;
function rueckwaertsSynonyme(wort: string): string[] {
  if (!_rueckwaerts) {
    const m = new Map<string, string[]>();
    for (const [schluessel, synonyme] of CROSS_LINGUAL_MAP) {
      if (!/^[a-z][a-z0-9 .\-]*$/.test(schluessel)) continue;
      for (const syn of synonyme) {
        if (!CJK_RE.test(syn)) continue;
        const liste = m.get(syn);
        if (!liste) m.set(syn, [schluessel]);
        else if (!liste.includes(schluessel)) liste.push(schluessel);
      }
    }
    _rueckwaerts = m;
  }
  return _rueckwaerts.get(wort) ?? [];
}

/**
 * Tokenize text into meaningful keywords.
 * Handles accented Latin, RTL (Arabic, Hebrew), and CJK (Chinese, Japanese, Korean).
 *
 * Features:
 *  • CJK → character bigrams
 *  • Katakana → additionally emits Hepburn romaji tokens (enables romaji queries)
 *  • Arabic  → word tokenization + iterative prefix stemming (ال/و/ب/ل/ف/ك)
 *  • Hebrew  → word tokenization + iterative prefix stemming (ה/ו/ב/ל/מ/כ)
 *  • Farsi   → word tokenization + suffix/prefix stemming (ها/های plural, می prefix)
 *  • Hindi   → Devanagari word tokenization + light suffix stemming
 *  • All scripts → cross-lingual synonym expansion (EN↔JA↔ZH↔KO↔AR↔HE↔FA↔HI↔DE↔FR↔ES↔IT↔PT)
 */
/**
 * Die Tokens EINES lateinischen Wortes, in der Reihenfolge, in der tokenize sie
 * ausgibt: tuerkischer Stamm, das Wort selbst, dann die deutschen Ableitungen.
 *
 * Herausgeloest am 11.12.2026, Zeile fuer Zeile unveraendert. Das Ergebnis
 * haengt nur vom Wort ab: STOPWORDS und GRUNDWOERTER stehen nach dem Laden des
 * Moduls fest. Darum wird es je Wort einmal berechnet. Gemessen am Haupt-Brain
 * (3.344 Eintraege): bestandAusDokumenten brauchte 5,4 bis 6,0 s, fast alles
 * fuer immer wieder dieselben Woerter (ohneUmlaute allein 3,7 s).
 */
const _lateinWortGemerkt = new Map<string, readonly string[]>();
const LATEIN_WORT_GEMERKT_MAX = 300_000;
function lateinWortTokens(w: string): readonly string[] {
  const gemerkt = _lateinWortGemerkt.get(w);
  if (gemerkt) return gemerkt;
  const aus: string[] = [];

  if (TURKISH_CHAR_RE.test(w)) {
    const stemmed = turkishLightStem(w);
    if (stemmed !== w && stemmed.length > 1 && !STOPWORDS.has(stemmed)) {
      aus.push(stemmed);
    }
  }
  aus.push(w);

  // ── Deutsch ──────────────────────────────────────────────────────────
  //
  // Drei Schritte, alle am 19.08.2026 an echten Fragen belegt. Fuer
  // sieben Sprachen gab es hier einen Stemmer, fuer Deutsch nicht.
  //
  // Wichtig: alles wird ZUSAETZLICH ausgegeben, nie ersetzend. Das
  // Originalwort bleibt der staerkste Treffer; die Ableitungen sind
  // Bruecken, keine Umleitungen.

  // 1. Umlaute vereinheitlichen. `Loesung` und `Lösung` sind dasselbe
  //    Wort — vorher waren es zwei.
  const ohneU = ohneUmlaute(w);
  if (ohneU !== w && !STOPWORDS.has(ohneU)) aus.push(ohneU);

  // 2. Wortform. `Abhaengigkeiten` und `Abhaengigkeit` sollen sich
  //    finden.
  const stamm = deutscherStamm(w);
  if (stamm !== w && stamm !== ohneU && stamm.length > 3 && !STOPWORDS.has(stamm)) {
    aus.push(stamm);
    // Rueckumlautung: `Eintraege` -> `eintraeg` -> `eintrag`.
    const zurueck = ohneRueckumlaut(stamm);
    if (zurueck && zurueck.length > 3 && !STOPWORDS.has(zurueck)) aus.push(zurueck);
  }

  // 3. Zusammengesetzte Woerter. Die deutsche Besonderheit und die
  //    groesste Luecke: `Arbeitsspeicher` enthaelt `speicher`, und
  //    `speicher` stand laengst in der Wortliste — nur kam niemand
  //    dort an.
  if (ohneU.length >= 10) {
    for (const teil of zerlegeKompositum(ohneU, GRUNDWOERTER)) {
      if (!STOPWORDS.has(teil)) aus.push(teil);
    }
  }
  if (_lateinWortGemerkt.size >= LATEIN_WORT_GEMERKT_MAX) _lateinWortGemerkt.clear();
  _lateinWortGemerkt.set(w, aus);
  return aus;
}

/**
 * Tokenize text for BM25 indexing or query expansion.
 *
 * @param text - The text to tokenize
 * @param options.crossLingualExpand - When true (default), adds cross-lingual synonym
 *   tokens for every base token. Set to false when indexing DOCUMENTS so that
 *   English documents don't get indexed with all Arabic/Japanese/etc. synonyms of
 *   every word they contain — that inflates BM25 scores catastrophically when a query
 *   also expands the same term. Query tokenization keeps expansion enabled so a
 *   Japanese query still finds English documents (query "デプロイ" → expands to "deploy").
 */
function tokenize(text: string, options?: { crossLingualExpand?: boolean }): string[] {
  const doCrossLingualExpand = options?.crossLingualExpand ?? true;
  const tokens: string[] = [];
  // Pre-process: split camelCase/PascalCase identifiers and snake_case before lowercasing
  const lower = preprocessText(text).toLowerCase();

  for (const [seg] of lower.matchAll(SEGMENT_RE)) {
    if (CJK_RE.test(seg)) {
      // CJK segment — extract overlapping character bigrams
      for (let i = 0; i < seg.length - 1; i++) {
        const bigram = seg[i] + seg[i + 1];
        if (!STOPWORDS.has(seg[i]) && !STOPWORDS.has(bigram)) {
          tokens.push(bigram);
        }
      }
      // Trailing single character (for 1-char CJK terms)
      if (seg.length >= 1) {
        const last = seg[seg.length - 1];
        if (!STOPWORDS.has(last)) tokens.push(last);
      }
      // Whole-segment cross-lingual lookup (for known tech terms like デプロイ, 部署, 배포)
      // This ensures CJK full-words map to their English equivalents
      const segSyns = expandCrossLingual(seg);
      for (const syn of segSyns) {
        if (!CJK_RE.test(syn)) {
          syn.split(/\s+/).filter(w => w.length > 1 && !STOPWORDS.has(w)).forEach(w => tokens.push(w));
        }
      }
      // Dasselbe je WORT statt je Lauf (nur Anfrage-Seite, 14.12.2026). Ein ganzer Satz wie
      // `本番環境にデプロイする前に` ist nie ein Tabelleneintrag; sein Wort `デプロイ` ist einer.
      // Die Wortgrenzen kommen aus dem ICU-Woerterbuch, koreanische Partikel fallen ab
      // (`배포를` -> `배포`). Nur ZUSAETZLICHE Tokens: Bigramme und Ganzlauf-Suche bleiben.
      if (doCrossLingualExpand) {
        for (const w of nachschlagWoerter(seg, (x) => CROSS_LINGUAL_MAP.has(x))) {
          if (w === seg) continue;
          for (const syn of [...expandCrossLingual(w), ...rueckwaertsSynonyme(w)]) {
            if (CJK_RE.test(syn)) continue;
            for (const t of syn.split(/\s+/)) {
              if (t.length > 1 && !STOPWORDS.has(t) && !tokens.includes(t)) tokens.push(t);
            }
          }
        }
      }
      // Romanization: extract katakana-only portion and emit romaji tokens.
      // This allows users to search "kontena" or "depuroi" to find katakana docs.
      const kataOnly = seg.replace(/[^\u30a0-\u30ff]/g, '');
      if (kataOnly.length >= 2) {
        const romaji = katakanaToRomaji(kataOnly);
        if (romaji.length >= 2 && romaji.length <= 40 && !STOPWORDS.has(romaji)) {
          tokens.push(romaji);
        }
      }
    } else if (RTL_RE.test(seg)) {
      // RTL segment — 3-way branch: Farsi / Hebrew / Arabic
      const words = seg.trim().split(/\s+/);
      let stemFn: (w: string) => string;
      if (FARSI_CHAR_RE.test(seg))       stemFn = farsiLightStem;
      else if (HEBREW_CHAR_RE.test(seg)) stemFn = hebrewLightStem;
      else                               stemFn = arabicLightStem;
      for (const w of words) {
        if (w.length <= 1 || STOPWORDS.has(w)) continue;
        const stemmed = stemFn(w);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) tokens.push(stemmed);
      }
    } else if (DEVANAGARI_RE.test(seg)) {
      // Devanagari segment (Hindi / Marathi) — naturally space-separated
      const words = seg.trim().split(/[\s\u200c\u200d]+/); // handle zero-width joiners
      for (const w of words) {
        const deva = w.replace(/[^\u0900-\u097f0-9]/g, '');
        if (deva.length <= 1 || STOPWORDS.has(deva)) continue;
        const stemmed = hindiLightStem(deva);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) tokens.push(stemmed);
      }
    } else if (BENGALI_RE.test(seg)) {
      // Bengali (Bangla) segment — space-separated words, Bengali script
      const words = seg.trim().split(/[\s\u200c\u200d]+/);
      for (const w of words) {
        const bn = w.replace(/[^\u0980-\u09ff0-9]/g, '');
        if (bn.length <= 1 || STOPWORDS.has(bn)) continue;
        const stemmed = bengaliLightStem(bn);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) tokens.push(stemmed);
      }
    } else if (CYRILLIC_RE.test(seg)) {
      // Cyrillic segment (Russian, Bulgarian, Ukrainian, Serbian …)
      const words = seg.trim().split(/\s+/);
      for (const w of words) {
        const cyr = w.replace(/[^\u0400-\u04ff]/g, '');
        if (cyr.length <= 1 || STOPWORDS.has(cyr)) continue;
        const stemmed = russianLightStem(cyr);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) tokens.push(stemmed);
      }
    } else {
      // Latin / other — includes Turkish (ğ/ş/ı), Polish (ą/ę/ł/ń/ó/ś/ź/ż/ć),
      // Czech (č/š/ž/ě/ů/ř), Hungarian (ő/ű), Romanian (ș/ț), Vietnamese (ắặầổợụừ…)
      const words = seg
        .replace(/[^a-záàâãäåæçéèêëíìîïñóòôõöúùûüýÿßœğşıİąćęłńśźżčšžěůřőűșț\u1ea0-\u1ef90-9:\-./]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 1 && !STOPWORDS.has(w));
      // Turkish: apply light stemmer to words with Turkish-specific chars
      for (const w of words) {
        for (const t of lateinWortTokens(w)) tokens.push(t);
      }
    }
  }

  // ── Cross-lingual expansion (query mode only) ────────────────────────────
  // Only run when tokenizing queries. Skipped for documents to prevent the
  // symmetric-expansion inflation bug: if both query and document expand "error"
  // to 28 synonyms, BM25 counts all 28 as exact matches — a single common word
  // inflates any document's score 28×, burying topic-specific matches.
  if (!doCrossLingualExpand) return tokens;

  // For each token, look up synonyms in other languages and add them.
  // CJK synonyms are bigram-expanded inline; Latin/RTL synonyms added as-is.
  const expansions: string[] = [];
  const seen = new Set(tokens);
  for (const tok of tokens) {
    const syns = expandCrossLingual(tok);
    for (const syn of syns) {
      if (seen.has(syn)) continue;
      seen.add(syn);
      if (CJK_RE.test(syn)) {
        // CJK synonym → expand to character bigrams
        for (let i = 0; i < syn.length - 1; i++) {
          const bg = syn[i] + syn[i + 1];
          if (!STOPWORDS.has(syn[i]) && !STOPWORDS.has(bg)) expansions.push(bg);
        }
        if (syn.length >= 1) {
          const last = syn[syn.length - 1];
          if (!STOPWORDS.has(last)) expansions.push(last);
        }
      } else if (RTL_RE.test(syn)) {
        // RTL synonym — apply correct stemmer per language
        const rtlStem = FARSI_CHAR_RE.test(syn) ? farsiLightStem
                      : HEBREW_CHAR_RE.test(syn) ? hebrewLightStem
                      : arabicLightStem;
        const stemmed = rtlStem(syn);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) expansions.push(stemmed);
      } else if (DEVANAGARI_RE.test(syn)) {
        // Devanagari synonym (Hindi)
        const stemmed = hindiLightStem(syn);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) expansions.push(stemmed);
      } else if (BENGALI_RE.test(syn)) {
        // Bengali synonym
        const stemmed = bengaliLightStem(syn);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) expansions.push(stemmed);
      } else if (CYRILLIC_RE.test(syn)) {
        // Cyrillic synonym (Russian)
        const cyr = syn.replace(/[^\u0400-\u04ff]/g, '');
        const stemmed = russianLightStem(cyr);
        if (stemmed.length > 1 && !STOPWORDS.has(stemmed)) expansions.push(stemmed);
      } else {
        // Latin synonym (includes Turkish) — split in case of multi-word
        const parts = syn.split(/\s+/).filter(w => {
          if (w.length <= 1 || STOPWORDS.has(w)) return false;
          return true;
        });
        for (const p of parts) {
          expansions.push(p);
          // Apply Turkish stemmer if it has Turkish-specific characters
          if (TURKISH_CHAR_RE.test(p)) {
            const stemmed = turkishLightStem(p);
            if (stemmed !== p && stemmed.length > 1 && !STOPWORDS.has(stemmed)) {
              expansions.push(stemmed);
            }
          }
        }
      }
    }
  }
  tokens.push(...expansions);

  return tokens;
}

/**
 * Split a multi-topic query into sub-queries.
 * Detects numbered lists, semicolons, "and also", line breaks, etc.
 *
 * Example: "deploy API fix routing and also check auth" →
 *   ["deploy API fix routing", "check auth"]
 *
 * Example: "1. deploy 2. fix routing 3. auth" →
 *   ["deploy", "fix routing", "auth"]
 */
function splitMultiQuery(query: string): string[] {
  // Numbered list: "1. foo 2. bar 3. baz"
  const numberedParts = query.split(/\d+[.)]\s*/g).filter(s => s.trim().length > 2);
  if (numberedParts.length >= 2) return numberedParts.map(s => s.trim());

  // Semicolons or newlines
  const semiParts = query.split(/[;\n]+/).filter(s => s.trim().length > 2);
  if (semiParts.length >= 2) return semiParts.map(s => s.trim());

  // Conjunctions (EN + DE + FR + ES + IT + PT + RU + TR)
  const conjParts = query.split(
    /\b(?:and also|also noch|außerdem|plus|additionally|furthermore|de plus|además|inoltre|além disso|а также|и также|кроме того|плюс|ayrıca|bunun yanı sıra|همچنین|وأيضاً|وكذلك|وهمچنین|और भी|इसके अलावा)\b/i
  ).filter(s => s.trim().length > 2);
  if (conjParts.length >= 2) return conjParts.map(s => s.trim());

  // Comma-separated with 3+ parts (likely a list)
  const commaParts = query.split(/,\s*/).filter(s => s.trim().length > 2);
  if (commaParts.length >= 3) return commaParts.map(s => s.trim());

  // Single query
  return [query];
}

// ── BM25+ Scoring ─────────────────────────────────────────────────────────────
//
// BM25+ fixes the "long document under-scoring" bug in classic BM25.
// Paper: Lv & Zhai (2011) "Lower-Bounding Term Frequency Normalization"
//
// Improvements over standard BM25:
//   1. δ=1 additive term → guarantees TF>0 terms always contribute positively
//   2. Bigram proximity boost → adjacent query terms in doc get 2× weight
//   3. Recency boost → entries with timestamps get exp-decay bonus (7d half-life)
//   4. Levenshtein fuzzy match → typo-tolerant (distance ≤ 2)
//

/** BM25+ parameters */
const BM25_K1    = 1.2;   // term frequency saturation
const BM25_B     = 0.75;  // length normalization
// BM25+ gibt jedem gefundenen Wort einen Sockelbetrag, damit lange Dokumente
// nicht ganz durchfallen. Bei 1.0 belohnte das Breite statt Genauigkeit: ein
// Datensatz, der zehn allgemeine Woerter traf, schlug einen, der zwei genaue
// traf. Gemessen 19.08.2026 an 498 Lektionen — Median-Platz 101 bei 1.0,
// 95 bei 0.25, 77 bei 0.
const BM25_DELTA = 0.25;

// Wie stark Frische die Rangfolge bewegen darf: ±5 Prozent. Begruendung und
// Messreihe stehen bei recencyBoost().
const RECENCY_SPANNE = 0.05;

// Wie stark ein von uns ergaenztes Synonym zaehlt, verglichen mit einem Wort,
// das der Mensch getippt hat.
//
// Gemessen 19.08.2026 an 499 Lektionen mit 100 Fragen:
//
//   Gewicht   Platz 1   Top 3   Median
//   1.0         20        31       14
//   0.5         21        33       12
//   0.35        22        31       13
//
// 0.5 ist auf drei von vier Massen vorn. Der Unterschied ist EINE Frage — das
// ist kein Beleg, sondern eine Richtung. Wer hier dreht, misst nach.
const SYNONYM_GEWICHT = 0.5;

// Wie viele vorhandene Woerter je Fragewort als unscharfer Treffer infrage
// kommen. Messreihe steht bei fuzzyKandidaten().
const FUZZY_KANDIDATEN = 64;

/** Recency boost: half-life in days. Entry from 7 days ago gets 0.5× boost. */
const RECENCY_HALF_LIFE_DAYS = 7;

/**
 * Zero-results query log — in-memory FIFO ring (max 500 entries).
 * Exposed via /health for observability. Never persisted.
 */
interface ZeroResultEntry { query: string; ts: number; }
const ZERO_RESULTS_LOG: ZeroResultEntry[] = [];
const ZERO_RESULTS_MAX = 500;
let zeroResultsTotal = 0;

function logZeroResult(query: string): void {
  zeroResultsTotal++;
  if (ZERO_RESULTS_LOG.length >= ZERO_RESULTS_MAX) ZERO_RESULTS_LOG.shift();
  ZERO_RESULTS_LOG.push({ query, ts: Date.now() });
}

/** Global index vocabulary — rebuilt on each keywordSearch call from the doc set. */
let _indexVocab: Set<string> = new Set();

interface DocEntry {
  key: string;
  content: string;
  tokens: string[];
  tokenFreq: Map<string, number>;  // term → count in this doc
  bigrams: { has(paar: string): boolean }; // "term1|term2" adjacency pairs (Nachbarpaare)
  keyTokens: Set<string>;          // tokens from key/title only (for title boost)
  timestamp?: number;              // epoch ms, extracted from content if present
}

export interface KeywordMatch {
  key: string;
  content: string;
  score: number;
  matchedWords: string[];
  subQuery?: string;   // which sub-query matched (for multi-topic)
  /**
   * Wie viele der GETIPPTEN Woerter wirklich in diesem Treffer stehen.
   *
   * Ein exakt getroffenes Wort zaehlt 1, ein unscharfes (Tippfehler-Toleranz,
   * `~wort`) zaehlt 0,5. Von uns ergaenzte Synonyme zaehlen NICHT mit.
   *
   * Bewusst eine ANZAHL und kein Anteil. Ein Anteil bestraft die lange Frage:
   * "xyzzy api key" auf eine Lektion, die das seltene "xyzzy" exakt enthaelt,
   * waere ein Drittel — und damit unter jeder brauchbaren Schwelle, obwohl der
   * Treffer genau richtig ist. Gemessen an der roten Probe `brain-flow` am
   * 27.08.2026, bevor die Zahl ausgeliefert wurde.
   *
   * Warum sie hier entsteht und nicht beim Aufrufer: die Kernwoerter kennt nur
   * diese Datei (`tokenize` ist nicht ausgefuehrt). Wer sie draussen nachbaut,
   * baut die Zerlegung nach — genau die Fehlerklasse "Messstand und
   * Auslieferstand sind zwei Systeme" vom 20.08.2026.
   *
   * Wozu sie gebraucht wird: `score` und der daraus abgeleitete `hybridScore`
   * sind RELATIV (min-max normiert). Der schlechteste Treffer einer Liste
   * bekommt immer exakt 0, der beste immer 1 — auch wenn beide nicht passen.
   * Fuer die Frage "taugt das ueberhaupt?" braucht es eine absolute Zahl.
   */
  wortBelege: number;
  /**
   * Wie viel von `wortBelege` wirklich traegt (wort-gewicht.ts): je GETIPPTEM
   * Wort, nach Haeufigkeit im Bestand. Alltagswoerter ("im", "welche") zaehlen
   * 0, mittelhaeufige 0,5, seltene 1. Nur gesetzt, wenn der Bestand gross
   * genug ist; sonst fehlt das Feld und `wortBelege` gilt wie bisher.
   * `wortBelege` selbst bleibt unveraendert: Anzeige und Raeume lesen es.
   */
  wortGewicht?: number;
}

/**
 * Levenshtein distance — edit distance between two strings.
 * Used for typo-tolerant fuzzy matching (distance ≤ 2 = match).
 * O(n*m) but strings are short (tokens), so this is fast.
 */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  // Skip if length diff > 2 (can't be ≤ 2 edits)
  if (Math.abs(a.length - b.length) > 2) return 3;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let corner = i - 1;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const cur = Math.min(prev[j] + 1, prev[j - 1] + 1, corner + cost);
      corner = prev[j];
      prev[j] = cur;
    }
  }
  return prev[b.length];
}

/** Extract a timestamp from JSON content (looks for "ts" or "created" fields). */
function extractTimestamp(content: string): number | undefined {
  // Fast regex for ISO dates in JSON: "ts":"2026-04-17T..." or "created":"..."
  const match = content.match(/"(?:ts|created|created_at|timestamp)"\s*:\s*"([^"]+)"/);
  if (match) {
    const ms = Date.parse(match[1]);
    if (!isNaN(ms)) return ms;
  }
  return undefined;
}

/** Recency multiplier: 1.0 for now, 0.5 after half-life days, exponential decay. */
// The GENTLE, ranking-only age curve — deliberately NOT the sharp staleness
// curve in confidence.ts (calculateConfidence). Ranking must nudge, not punish:
// a 7-day half-life bounded to [0.5,1.5] keeps a still-relevant older lesson in
// contention. This is bench-tuned; swapping in the sharp confidence curve here
// regressed every Cachly-Bench floor and was reverted (PR #228). If you touch
// this, run `npm run bench:gate` — the rerank.test.ts guard alone is too loose.
/**
 * Frische als STICHENTSCHEID, nicht als Treiber.
 *
 * ── Was hier schiefging, und wie lange ──────────────────────────────────────
 *
 * Bis zum 19.08.2026 lag der Bereich bei [0.5, 1.5]. Eine ganz frische Lektion
 * bekam damit das DREIFACHE einer 79 Tage alten — unabhaengig davon, wie gut
 * sie zur Frage passt. Bei einem Bestand, in dem viele Datensaetze aehnlich
 * mittelmaessig passen, entscheidet ein solcher Faktor die Rangfolge allein.
 *
 * Gemessen an 498 echten Lektionen mit 20 Fragen. Nur diesen Bereich zu
 * verschmaelern, sonst nichts:
 *
 *   Bereich       auf Platz 1     Median-Platz
 *   [0.5, 1.5]        1/20            101
 *   [0.75, 1.25]      2/20             53
 *   [0.9, 1.1]        3/20             39
 *   [0.95, 1.05]      5/20             36
 *   ohne Frische      6/20             29
 *
 * ── Warum trotzdem nicht ganz weg ───────────────────────────────────────────
 *
 * Weil Lektionen einander korrigieren. kanzlei:coach-timeout-root-cause traegt
 * woertlich "korrigiert eine frueher falsch gespeicherte Lesson". Ohne jede
 * Frische gewinnt bei gleichwertigem Text die falsche alte Fassung, und zwar
 * fuer immer.
 *
 * ±5 Prozent heisst in der Praxis: die Reihenfolge aendert sich nur zwischen
 * Datensaetzen, die ohnehin fast gleich gut passen. Genau das soll ein
 * Stichentscheid tun.
 *
 * Ohne Frische mass sich um EINE Frage besser. Bei 20 Fragen ist das kein
 * Unterschied, auf den man eine Entscheidung stuetzt.
 *
 * ── Warum es Monate unentdeckt blieb ────────────────────────────────────────
 *
 * Der Fixture-Bench hat 17 Lektionen, mit Zeitstempeln und fast derselben
 * Altersspanne (2,7x gegen 3,0x). Am fehlenden Zeitstempel lag es also NICHT.
 * Es lag an der Menge: bei 16 Mitbewerbern gewinnt der Textabgleich auch gegen
 * den Faktor 3, weil ein seltenes Wort rund zehnmal so schwer wiegt wie ein
 * haeufiges. Bei 497 Mitbewerbern gibt es genug Datensaetze mit aehnlichem
 * Textwert — und dann entscheidet der Faktor.
 *
 * Ein Fehler, der erst ab einer gewissen Menge auftritt, ist auf einem kleinen
 * Pruefstand unsichtbar. Nicht schwer zu finden. Unsichtbar.
 */
function recencyBoost(timestampMs: number | undefined, jetzt: number = Date.now()): number {
  if (!timestampMs) return 1.0;
  const ageDays = (jetzt - timestampMs) / (1000 * 60 * 60 * 24);
  const frisch = ageDays <= 0 ? 1 : Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS);
  return 1 - RECENCY_SPANNE + 2 * RECENCY_SPANNE * frisch;
}

/**
 * BM25+ with Bigram Proximity, Recency Boost, and Fuzzy Matching.
 *
 * Architecture:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  Query: "deploy API fix routing; check auth"                    │
 * │    ↓ splitMultiQuery                                            │
 * │  Sub-queries: ["deploy API fix routing", "check auth"]          │
 * │    ↓ for each sub-query                                         │
 * │  Tokenize → BM25+ score per doc → Bigram boost → Fuzzy match   │
 * │    ↓ merge & deduplicate                                        │
 * │  Recency boost → Sort → Top-K                                  │
 * └─────────────────────────────────────────────────────────────────┘
 */
/**
 * Der gebaute Wortbestand — einmal, dann stehend.
 *
 * ── Warum ────────────────────────────────────────────────────────────────
 *
 * Die Schritte 1 und 2 (Schluessel holen, alle Dokumente zerlegen,
 * Worthaeufigkeiten und Bigramme rechnen, Dokumentfrequenz bilden) haengen
 * NUR am Bestand, nicht an der Frage. Trotzdem liefen sie bisher bei JEDER
 * Frage neu.
 *
 * Gemessen am 19.08.2026: 1,6 ms je Lektion und Frage.
 *
 *   Lektionen     50    100    250    499    998   1996
 *   Wartezeit   75ms  156ms  408ms  792ms 1601ms 3185ms
 *
 * Bei 2000 Lektionen sind das 3,2 Sekunden — die automatische Einblendung hat
 * ein 3-Sekunden-Budget. Am 20.08. kam die zweite Haelfte derselben Rechnung
 * dazu: ueber eine Netzverbindung sind es zusaetzlich rund 500 KB je Frage.
 *
 * ── Die Frische, und was sie kostet ──────────────────────────────────────
 *
 * Der Bestand gilt eine Minute. Wer im selben Prozess lernt, entwertet ihn
 * sofort (`wortindexEntwerten`) — die Lektion ist also unmittelbar findbar.
 * Nur ein FREMDER Prozess, der gleichzeitig schreibt, kann bis zu 60 Sekunden
 * unsichtbar bleiben. Das ist derselbe Handel, den `Vektorbestand` und
 * `Seltenheitsbestand` schon eingehen; er steht hier, damit niemand ihn
 * spaeter fuer einen Fehler haelt.
 */
export interface Wortbestand {
  docs: DocEntry[];
  avgDL: number;
  docFreq: Map<string, number>;
  gebaut: number;
  /** Entwertungsstand, unter dem das Bauen BEGANN (siehe `_entwertungen`). */
  stand: number;
  /** Stand des Aenderungszaehlers (AENDERUNGS_SCHLUESSEL), als das Bauen begann. */
  aenderung?: string;
  /**
   * Teilweise aus der Plattenkopie gebaut (plattenkopie.ts). Das naechste
   * Nachbauen nach WORTBESTAND_FRISCHE_MS liest wieder alles vom Server.
   */
  ausKopie?: boolean;
  /** Nur beim vorlaeufigen Bestand (kalte-wortsuche.ts): Zahlen fuer das ganze Brain. */
  schaetzung?: { n: number; lektionen: number; df: (wort: string) => number };
}

const WORTBESTAND_FRISCHE_MS = 60_000;
/**
 * Remote-MCP: ein aelterer Bestand antwortet nicht mehr sofort, die Frage wartet
 * auf das Nachladen. Solange der Bestand an der Verbindung hing, konnte er nie
 * aelter werden als sie (REMOTE_POOL_TTL_MS, 10 min). Er ueberlebt sie jetzt
 * (index-anker.ts), die Grenze fuer veraltete Antworten bleibt dieselbe. Es geht
 * um Schreibwege ohne Aenderungszaehler, etwa Loeschen im Dashboard.
 */
export const WORTBESTAND_HOECHSTALTER_MS = 10 * 60_000;

/**
 * Aenderungszaehler in der Datenbank (02.12.2026, Befund Antigravity).
 *
 * `wortindexEntwerten` wirkt nur im eigenen Prozess. Schreibt ein ANDERER
 * Prozess (Antigravity, ein zweites Fenster), blieb die neue Lektion bis zu
 * 60 s unsichtbar, und danach antwortete noch einmal der alte Bestand, waehrend
 * der neue im Hintergrund entstand. Gemessen: eine Lektion, 3 s vorher ueber
 * team_learn gespeichert, fehlte in smart_recall. Jetzt zaehlt jeder Schreibpfad
 * diesen Schluessel hoch; ein Leser, der eine andere Zahl sieht als beim Bauen,
 * wartet auf den Neubau. Kosten je Suche: ein GET. Erster Buchstabe "q": von
 * den Schutzmustern der Mitglieder weder gesperrt noch fuer Schreiben verboten.
 */
export const AENDERUNGS_SCHLUESSEL = 'cachly:qstand:lektionen';

/** Schreibpfade rufen das nach dem Speichern: eigener Bestand weg, fremde sehen die neue Zahl. */
export async function meldeBestandsAenderung(redis: Redis): Promise<void> {
  // Nur DIESES Brain. Bis 23.12.2026 stand hier wortindexEntwerten(): im
  // Remote-MCP warf damit jedes Speichern eines Kunden den Index ALLER Kunden
  // weg. Gemessen: 4,3 s statt 0,7 s fuer die naechste Frage eines anderen.
  const a = ankerVon(redis);
  _entwertungenJe.set(a, (_entwertungenJe.get(a) ?? 0) + 1);
  try { await redis.incr(AENDERUNGS_SCHLUESSEL); } catch { /* Die Meldung darf nie ein Speichern kippen. */ }
}

async function leseAenderung(redis: Redis): Promise<string | undefined> {
  try {
    const v = await redis.get(AENDERUNGS_SCHLUESSEL);
    return typeof v === 'string' ? v : '';
  } catch { return undefined; }
}

/**
 * Ein Bestand JE VERBINDUNG, nicht je Muster.
 *
 * Der erste Entwurf benannte den Zwischenspeicher nur nach dem Suchmuster.
 * Das war falsch, und zwei Tests haben es sofort gezeigt: derselbe
 * MCP-Prozess bedient MEHRERE Instanzen (`getConnection(instance_id)`), und
 * `cachly:lesson:best:*` heisst in jeder davon etwas anderes. Ein Bestand nur
 * nach Muster haette die Lektionen der einen Kanzlei an die naechste
 * ausgeliefert.
 *
 * Deshalb eine WeakMap auf das Verbindungsobjekt: geht die Verbindung, geht
 * der Bestand mit — ohne dass ihn jemand aufraeumen muesste.
 */
const _wortbestand = new WeakMap<object, Map<string, Wortbestand>>();
/** Nur fuer die Zaehlung in Tests — die WeakMap laesst sich nicht zaehlen. */
let _wortbestandZaehler = 0;

/**
 * Wirft alle Bestaende weg. Ruft der Schreibpfad auf, wenn eine Lektion neu
 * geschrieben wurde — ohne das waere sie bis zu eine Minute unsichtbar.
 *
 * Absichtlich ALLE und nicht nur die betroffene Verbindung: der Aufrufer
 * kennt die Verbindung an dieser Stelle nicht immer, und ein Bestand zu viel
 * neu zu bauen kostet eine Sekunde. Einen zu wenig zu entwerten kostet eine
 * Minute Unsichtbarkeit.
 */
export function wortindexEntwerten(): void {
  _entwertungen++;
  _wortbestandZaehler = 0;
}
/**
 * Wie oft entwertet wurde. Gueltig ist nur ein Bestand, dessen Bauen unter
 * dem aktuellen Stand begann.
 *
 * Ein Zaehler, keine Uhrzeit (11.11.2026). Vorher stand hier der Zeitpunkt
 * des Entwertens, und ein Neubau, der in DERSELBEN Millisekunde begann, galt
 * als davor begonnen — also als veraltet. Die naechste Frage baute ein zweites
 * Mal. Auf schnellen CI-Rechnern traf das `wortindex.test.ts` ab und zu
 * (expected 4 to be 2); im Betrieb kostete es einen ueberfluessigen Neubau.
 * Ein Zaehler kennt keinen Gleichstand.
 */
let _entwertungen = 0;
/** Dasselbe je Brain (Anker): was meldeBestandsAenderung hochzaehlt. */
const _entwertungenJe = new WeakMap<object, number>();
/** Beide Zaehler steigen nur, also ist die Summe genau dann gleich, wenn keiner stieg. */
function standVon(redis: Redis): number {
  return _entwertungen + (_entwertungenJe.get(ankerVon(redis)) ?? 0);
}

/** Nur fuer Tests: wie viele Bestaende seit dem letzten Entwerten stehen. */
export function wortindexStand(): number {
  return _wortbestandZaehler;
}

/**
 * Baut den Wortbestand oder gibt den stehenden zurueck.
 *
 * Herausgeloest aus `keywordSearch` am 04.09.2026, unveraendert: dieselben
 * Schritte, dieselbe Reihenfolge, derselbe Zwischenspeicher. Der Grund ist der
 * Sperrschluessel Dateipfad — er braucht denselben Satz Lektionen wie die
 * Wortsuche, aber keine Bewertung. Ohne diese Trennung haette er ein zweites
 * Mal alle Schluessel gelesen: 735 Lektionen, jedes Mal.
 */
async function bestandHolen(
  redis: Redis,
  patterns: string[],
): Promise<Wortbestand | null> {
  const bestandsSchluessel = patterns.slice().sort().join('|');
  const jeVerbindung = _wortbestand.get(ankerVon(redis));
  const stehend = jeVerbindung?.get(bestandsSchluessel);
  const eigenGueltig = stehend !== undefined && stehend.stand === standVon(redis);
  // Ein fremder Prozess hat geschrieben: wie "entwertet", es wird gewartet.
  let fremdGeaendert = false;
  if (eigenGueltig && stehend.aenderung !== undefined) {
    const jetzt = await leseAenderung(redis);
    fremdGeaendert = jetzt !== undefined && jetzt !== stehend.aenderung;
  }
  const gueltig = eigenGueltig && !fremdGeaendert;
  if (gueltig && Date.now() - stehend.gebaut < WORTBESTAND_FRISCHE_MS) {
    return stehend;
  }

  // Nur abgelaufen, nicht entwertet: der stehende Bestand antwortet sofort,
  // das Nachbauen laeuft im Hintergrund (bestand-frische.ts, 11.11.2026).
  // Nach eigenem Schreiben (entwertet) und im Messmodus wird gewartet.
  const fertig = bestandBauenGeteilt(redis, patterns, bestandsSchluessel);
  const zuAlt = istMehrmandant() && stehend !== undefined && Date.now() - stehend.gebaut >= WORTBESTAND_HOECHSTALTER_MS;
  if (gueltig && !zuAlt && !wartetAufFrischenBestand()) {
    fertig.catch(() => { /* scheitert das Nachbauen, bleibt der alte Bestand stehen */ });
    return stehend;
  }
  return fertig;
}

/**
 * Harte Decken des Wortbestands (Vorfall 21.12.2026: Heap-Absturz des
 * Remote-MCP bei einem Brain mit 69.466 Schluesseln).
 *
 * Der Wortbestand haelt je Eintrag Inhalt, Woerter und Haeufigkeiten im Heap.
 * Das Haupt-Brain hatte 3.344 Eintraege; die Decke liegt weit darueber und
 * greift nur, wenn ein Brain sonst den Prozess fuellen wuerde — dann zuerst
 * die Lektionen, dann der Kontext, zuletzt der Dateiindex.
 * CACHLY_WORTBESTAND_MAX setzt sie anders (>= 100).
 */
export const WORTBESTAND_MAX_ZEICHEN = 64_000;


/** Hoechstens `wortbestandDecke()` Schluessel: Lektionen vor Kontext vor Index. */
export function begrenzeWortbestand(keys: string[], decke = wortbestandDecke()): string[] {
  if (keys.length <= decke) return keys;
  const rang = (k: string): number => k.includes('cachly:lesson:best:') ? 0 : k.includes('cachly:idx:') ? 2 : 1;
  const behalten = keys
    .map((k, i) => ({ k, i, r: rang(k) }))
    .sort((a, b) => (a.r - b.r) || (a.i - b.i))
    .slice(0, decke)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.k);
  process.stderr.write(`[aussetzer] wortbestand-decke: ${keys.length} keys, ${decke} indexed (lessons first); set CACHLY_WORTBESTAND_MAX to change\n`);
  return behalten;
}

/** Laufende Neubauten je Verbindung und Muster — ein zweiter Aufruf wartet auf denselben. */
interface LaufenderBau {
  /** Die Verbindung, ueber die gelesen wird. */
  von: Redis;
  stand: number;
  fertig: Promise<Wortbestand | null>;
  /** Die gelesenen Eintraege, lange vor dem fertigen Index (kalte-wortsuche.ts). */
  rohtexte: Promise<Rohtexte>;
}
type Rohtexte = Array<{ key: string; content: string }>;
const _wortbestandLaufend = new WeakMap<object, Map<string, LaufenderBau>>();

function bauGeteilt(
  redis: Redis,
  patterns: string[],
  bestandsSchluessel: string,
): LaufenderBau {
  const fach = _wortbestandLaufend.get(ankerVon(redis)) ?? new Map<string, LaufenderBau>();
  _wortbestandLaufend.set(ankerVon(redis), fach);
  const laeuft = fach.get(bestandsSchluessel);
  // Ein Neubau, der VOR dem letzten Entwerten begann, kennt das gerade
  // Geschriebene nicht — auf ihn zu warten hiesse, es zu uebersehen.
  const stand = standVon(redis);
  if (laeuft && laeuft.stand === stand) return laeuft;
  let meldeRohtexte: (p: Rohtexte) => void = () => {};
  const gelesen = new Promise<Rohtexte>((r) => { meldeRohtexte = r; });
  const fertig = bestandNeuBauen(redis, patterns, bestandsSchluessel, stand, meldeRohtexte)
    .finally(() => { if (fach.get(bestandsSchluessel)?.fertig === fertig) fach.delete(bestandsSchluessel); });
  // Scheitert schon das Lesen, scheitert auch das Warten auf die Rohtexte.
  const rohtexte = Promise.race([gelesen, fertig.then(() => [] as Rohtexte)]);
  rohtexte.catch(() => { /* wer `fertig` abwartet, sieht den Fehler dort */ });
  const bau = { von: redis, stand, fertig, rohtexte };
  fach.set(bestandsSchluessel, bau);
  return bau;
}

function bestandBauenGeteilt(
  redis: Redis,
  patterns: string[],
  bestandsSchluessel: string,
): Promise<Wortbestand | null> {
  return amGeteiltenBau(redis, patterns, bestandsSchluessel, (bau) => bau.fertig);
}

/**
 * Wartet auf den geteilten Bau. Laeuft er ueber eine FREMDE Verbindung (ein
 * anderer Schluessel desselben Brains, index-anker.ts) und bricht die weg, baut
 * dieser Aufruf einmal selbst: ein fremder Abbruch darf keine Antwort kosten.
 */
async function amGeteiltenBau<T>(
  redis: Redis,
  patterns: string[],
  bestandsSchluessel: string,
  worauf: (bau: LaufenderBau) => Promise<T>,
): Promise<T> {
  const bau = bauGeteilt(redis, patterns, bestandsSchluessel);
  if (bau.von === redis) return worauf(bau);
  return worauf(bau).catch(() => worauf(bauGeteilt(redis, patterns, bestandsSchluessel)));
}

/**
 * Der stehende Bestand. Gibt es in diesem Prozess noch gar keinen und ist das
 * Brain groesser als KALT_AB_ZEICHEN, stattdessen die Rohtexte samt laufendem Bau:
 * der Aufrufer kann damit antworten, ohne auf den Index zu warten.
 */
export async function bestandOderRohtexte(redis: Redis, patterns: string[]): Promise<
  { bestand: Wortbestand } | { rohtexte: Rohtexte; imBau: Promise<Wortbestand | null> } | null
> {
  const bestandsSchluessel = patterns.slice().sort().join('|');
  if (!_wortbestand.get(ankerVon(redis))?.has(bestandsSchluessel)) {
    return amGeteiltenBau(redis, patterns, bestandsSchluessel, async (bau) => {
      const rohtexte = await bau.rohtexte;
      if (zeichenVon(rohtexte) >= KALT_AB_ZEICHEN) {
        bau.fertig.catch(() => { /* die naechste Frage baut neu */ });
        return { rohtexte, imBau: bau.fertig };
      }
      const bestand = await bau.fertig;
      return bestand ? { bestand } : null;
    });
  }
  const bestand = await bestandHolen(redis, patterns);
  return bestand ? { bestand } : null;
}

/** Unter so viel Text ist der volle Index in Sekundenbruchteilen gebaut: dann wird gewartet. */
export const KALT_AB_ZEICHEN = 1_000_000;
const zeichenVon = (paare: Rohtexte): number => paare.reduce((n, p) => n + p.content.length, 0);

/**
 * So lange wartet ein erster Bau grosser Brains nach dem Lesen. In dieser Zeit
 * antwortet die vorlaeufige Suche: beide teilen sich sonst den halben Prozessor.
 */
const VORRANG_ERSTE_ANTWORT_MS = 200;

async function bestandNeuBauen(
  redis: Redis,
  patterns: string[],
  bestandsSchluessel: string,
  stand: number,
  meldeRohtexte: (p: Rohtexte) => void = () => {},
): Promise<Wortbestand | null> {
  // Zaehlerstand VOR dem Lesen: was danach geschrieben wird, macht den Bestand ungueltig.
  const aenderung = await leseAenderung(redis);
  // Erster Bau in diesem Prozess: die Plattenkopie liefert, was sie hat; vom
  // Server kommt nur, was neu ist. Jeder spaetere Bau liest alles.
  const kopieName = `wort-${createHash('sha1').update(bestandsSchluessel).digest('hex').slice(0, 12)}`;
  const ersterBau = !_wortbestand.get(ankerVon(redis))?.has(bestandsSchluessel);
  // ── Step 1: Collect all matching keys — patterns scanned in parallel ──
  const keyBatches = await Promise.all(patterns.map(pattern => {
    const keys: string[] = [];
    const stream = redis.scanStream({ match: pattern, count: BESTAND_SCAN_SCHRITT });
    return new Promise<string[]>((resolve, reject) => {
      stream.on('data', (batch: string[]) => {
        // cachly:idx:hash:<datei> ist der Aenderungsabdruck von index_project
        // ("17:17:e535…"), kein Inhalt. Das Muster cachly:idx:* traf ihn mit;
        // am 03.11.2026 stand er im Probelauf als eigener Treffer in smart_recall.
        keys.push(...batch.filter((k: string) => !k.endsWith(':meta') && !k.startsWith('cachly:idx:hash:')));
      });
      stream.on('end', () => resolve(keys));
      stream.on('error', reject);
    });
  }));
  // Deduplicate across patterns (a key may match multiple globs)
  const allKeys = begrenzeWortbestand([...new Set(keyBatches.flat())]);
  zeitpunkt(`wortbestand: Schluessel gesucht (${allKeys.length})`);

  if (allKeys.length === 0) return null;

  // Pipeline GET for speed, in Bloecken. Ein Fehler je Schluessel (z. B. die
  // 8-s-Frist, wenn beim Kaltstart alle Bestaende gleichzeitig laden) fiel bis
  // 11.12.2026 still heraus: gemessen 2.298 statt 3.344 Eintraege.
  // werteMitKopie wiederholt ihn einmal.
  const { werte, ausKopie } = await werteMitKopie(redis, kopieName, allKeys, async (block) => {
    const pipeline = redis.pipeline();
    for (const key of block) pipeline.get(key);
    const results = await pipeline.exec();
    return block.map((_, i) => {
      const r = results?.[i];
      if (!r || r[0]) return undefined;
      return typeof r[1] === 'string' ? r[1] : null;
    });
  }, { ersterLauf: ersterBau, blockGroesse: 1000 });

  zeitpunkt(`wortbestand: Werte da (${ausKopie.size} aus Kopie)`);
  const paare: Array<{ key: string; content: string }> = [];
  for (const key of allKeys) {
    const content = werte.get(key);
    // Ein einzelner Riesenwert (z. B. eine indizierte Datei) wird gekappt:
    // seine Zerlegung laege sonst ganz im Heap (Vorfall 21.12.2026).
    if (content) paare.push({ key, content: content.length > WORTBESTAND_MAX_ZEICHEN ? content.slice(0, WORTBESTAND_MAX_ZEICHEN) : content });
  }
  meldeRohtexte(paare);
  if (ersterBau && istMehrmandant() && zeichenVon(paare) >= KALT_AB_ZEICHEN) {
    await new Promise((r) => setTimeout(r, VORRANG_ERSTE_ANTWORT_MS));
  }
  // In Zeitscheiben (zeitscheibe.ts): beim Kaltstart laden die
  // Bedeutungsbestaende ueber dieselbe Verbindung, ihre MGETs laufen gegen die
  // 8-s-Uhr von ioredis. Eine Zerlegung am Stueck hielt deren Antworten fest.
  const scheibe = new Zeitscheibe();
  const vorher = _wortbestand.get(ankerVon(redis))?.get(bestandsSchluessel);
  const gebauter = await bestandAusDokumentenStueckweise(paare, scheibe, vorher);
  zeitpunkt(`wortbestand: zerlegt (${scheibe.pausen} Pausen${vorher ? ', auf dem alten aufgebaut' : ''})`);
  if (!gebauter) return null;
  if (ausKopie.size > 0) gebauter.ausKopie = true;
  // Waehrend des Bauens entwertet: dieser Bestand darf die jetzt Wartenden
  // bedienen, gilt danach aber nicht als gueltig — der naechste Aufruf baut neu.
  // Der Stand vom BEGINN zaehlt: wurde unterwegs entwertet, weicht er vom
  // aktuellen ab, und der naechste Aufruf baut neu.
  gebauter.stand = stand;
  gebauter.aenderung = aenderung;
  // Den Index fuer die unscharfe Suche gleich mitbauen, nicht erst in der ersten Frage.
  fuzzyIndexFuer(gebauter.docFreq, vorher && _fuzzyIndex.get(vorher.docFreq));
  await gibFrei();
  fundstellenFuer(gebauter);
  zeitpunkt('wortbestand: Index fuer unscharfe Suche und Fundstellen');

  const fach = _wortbestand.get(ankerVon(redis)) ?? new Map<string, Wortbestand>();
  if (!fach.has(bestandsSchluessel)) _wortbestandZaehler++;
  fach.set(bestandsSchluessel, gebauter);
  _wortbestand.set(ankerVon(redis), fach);
  return gebauter;
}

/**
 * Die Nachbarpaare eines Dokuments ("term1|term2"), ohne sie vorab zu bauen.
 *
 * Bis 11.12.2026 stand hier ein Set mit jedem Paar jedes Dokuments: beim
 * Haupt-Brain rund 1,3 Mio. Zeichenketten, gebaut bei jedem Kaltstart. Gefragt
 * werden je Suche aber nur die 1 bis 5 Paare der Frage. `has` gibt dieselbe
 * Antwort wie das Set: wahr genau dann, wenn es ein j gibt mit
 * `${tokens[j]}|${tokens[j + 1]}` === paar. Weil ein Wort selbst einen
 * senkrechten Strich enthalten koennte, wird jede Trennstelle geprueft.
 */
class Nachbarpaare {
  constructor(
    private readonly tokens: readonly string[],
    private readonly haeufigkeit: ReadonlyMap<string, number>,
  ) {}

  has(paar: string): boolean {
    for (let p = paar.indexOf('|'); p >= 0; p = paar.indexOf('|', p + 1)) {
      const a = paar.slice(0, p);
      const b = paar.slice(p + 1);
      // Schnellweg: fehlt eines der Woerter, gibt es das Paar nicht.
      if (!this.haeufigkeit.has(a) || !this.haeufigkeit.has(b)) continue;
      const t = this.tokens;
      for (let j = 0; j < t.length - 1; j++) {
        if (t[j] === a && t[j + 1] === b) return true;
      }
    }
    return false;
  }
}

/**
 * Der Wortbestand aus fertig gelesenen (Schluessel, Inhalt)-Paaren — OHNE Redis.
 *
 * Herausgeloest aus `bestandHolen` am 06.09.2026, Zeile fuer Zeile unveraendert:
 * dieselbe Zerlegung, dieselben Bigramme, dieselbe Dokumenthaeufigkeit. Getrennt
 * wurde nur das LESEN vom BAUEN.
 *
 * Der Grund ist die automatische Einblendung (`tools/ambient-recall/`). Sie hat
 * keine Redis-Verbindung, haelt den Bestand aber lokal vor und braucht dieselbe
 * Vorauswahl wie das Produkt. Ohne diese Trennung haette der Hook eine zweite
 * Wortsuche bekommen — und zwei Wortsuchen sind zwei Wahrheiten. Gemessen am
 * 06.09.2026: eine eigene, rohe Wortzaehlung als Vorauswahl kostet gegenueber
 * dieser hier 11 Punkte auf Platz 1.
 *
 * Gibt `null` zurueck, wenn nichts Zerlegbares dabei war.
 */
export function bestandAusDokumenten(
  paare: Array<{ key: string; content: string }>,
  vorher?: Pick<Wortbestand, 'docs'>,
): Wortbestand | null {
  const bau = baueBestand(paare, vorher);
  for (let s = bau.next(); ; s = bau.next()) if (s.done) return s.value;
}

/**
 * Wie `bestandAusDokumenten`, aber in Zeitscheiben (zeitscheibe.ts): nach
 * jeder Scheibe kommt die Ereignisschleife dran. Dasselbe Ergebnis, dieselbe
 * Rechnung (EIN Generator fuer beide) — nur haelt sie beim Kaltstart die
 * Antworten der anderen Bestaende nicht mehr fest (Vorfall 21.12.2026).
 */
export async function bestandAusDokumentenStueckweise(
  paare: Array<{ key: string; content: string }>,
  scheibe: Zeitscheibe = new Zeitscheibe(),
  vorher?: Wortbestand,
): Promise<Wortbestand | null> {
  const bau = baueBestand(paare, vorher);
  for (let s = bau.next(); ; s = bau.next()) {
    if (s.done) return s.value;
    if (scheibe.faellig()) await scheibe.pause();
  }
}

/**
 * Der Bau selbst. Meldet sich nach jedem Dokument (yield).
 *
 * `vorher` (23.12.2026): ein Eintrag mit demselben Schluessel und demselben
 * Inhalt hat dieselben Woerter, er wird uebernommen statt neu zerlegt. Das
 * Nachladen je Minute und der Neubau nach dem Speichern zerlegten bis dahin
 * jedes Mal den GANZEN Bestand, obwohl sich eine Handvoll Eintraege geaendert
 * hatte. Das Ergebnis ist dasselbe wie ohne `vorher` (index-anker.test.ts).
 */
function* baueBestand(
  paare: Array<{ key: string; content: string }>,
  vorher?: Pick<Wortbestand, 'docs'>,
): Generator<void, Wortbestand | null, void> {
  const docs: DocEntry[] = [];
  let totalTokens = 0;
  const bekannt = new Map(vorher?.docs.map((d) => [d.key, d]));

  for (let i = 0; i < paare.length; i++) {
    if (i > 0) yield;
    const { key, content } = paare[i];
    const alt = bekannt.get(key);
    if (alt && alt.content === content) {
      docs.push(alt);
      totalTokens += alt.tokens.length;
      continue;
    }

    // Indiziert wird der ROHE Inhalt, nicht eine Auswahl von Feldern.
    //
    // Am 19.08.2026 wurde genau das versucht: nur die bedeutungstragenden
    // Felder indizieren (Thema dreifach, dann what_worked, what_failed, tags,
    // commands, file_paths) und Pruefspur, Zahlen und Feldnamen weglassen. Das
    // Argument dafuer war gut: die Dokumentlaenge sollte nicht von einer langen
    // Pruefspur aufgeblaeht werden.
    //
    // Gemessen an 499 Lektionen mit 100 Fragen kostete es in JEDER Einstellung
    // einen Treffer:
    //
    //   Synonymgewicht   mit Feldauswahl   ohne
    //   1.0                    19            20
    //   0.5                    20            21
    //   0.35                   21            22
    //
    // Steht hier, damit es niemand — auch ich nicht — ein zweites Mal fuer eine
    // gute Idee haelt. Das Argument war plausibel und falsch, und genau diese
    // Sorte Aenderung hat uns die `score^0.3`-Stauchung eingebracht.
    const tokens = tokenize(`${key} ${content}`, { crossLingualExpand: false });
    if (tokens.length === 0) continue;

    // Term frequency map
    const tokenFreq = new Map<string, number>();
    for (const t of tokens) {
      tokenFreq.set(t, (tokenFreq.get(t) ?? 0) + 1);
    }

    // Bigrams — adjacent token pairs for proximity detection
    const bigrams = new Nachbarpaare(tokens, tokenFreq);

    const timestamp = extractTimestamp(content);
    // Key tokens for title-boost: terms appearing in the Redis key get extra weight
    const keyTokens = new Set(tokenize(key));
    docs.push({ key, content, tokens, tokenFreq, bigrams, keyTokens, timestamp });
    totalTokens += tokens.length;
  }

  if (docs.length === 0) return null;
  const avgDL = totalTokens / docs.length;

  // ── Step 2: IDF (inverse document frequency) ──
  const docFreq = new Map<string, number>();
  for (let d = 0; d < docs.length; d++) {
    if (d % 256 === 255) yield;
    // tokenFreq fuehrt jedes Wort einmal, in der Reihenfolge des ersten Auftretens.
    for (const t of docs[d].tokenFreq.keys()) docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
  }
  return { docs, avgDL, docFreq, gebaut: Date.now(), stand: _entwertungen };
}

// ── Unscharfe Kandidaten: Index je Bestand, Ergebnis je Wort gemerkt ─────────
//
// 19.11.2026, gemessen im Betrieb: bei 1.617 Lektionen brauchte die Wortsuche
// 5,7 s je Frage, fast alles in `fuzzyKandidaten`. Jedes Fragewort ohne
// Volltreffer (und jede ergaenzte Synonym-Uebersetzung) durchlief den ganzen
// Wortschatz (rund 90.000 Woerter), in der letzten Stufe mit Levenshtein und je
// einem neuen Array. Die Ergebnisse haengen NUR vom Wortschatz und vom
// Fragewort ab, nicht von der Frage — also je Bestand einmal und je Wort
// einmal. Die Auswahl ist Wort fuer Wort dieselbe wie vorher (Gleichheitstest
// gegen die alte Fassung: wortsuche-gleichheit.test.ts).
interface FuzzyIndex {
  terme: string[];                       // Einfuegereihenfolge von docFreq
  df: number[];
  sortiert: number[];                    // Indizes, nach Zeichenfolge geordnet
  nachLaenge: Map<number, number[]>;     // Laenge -> Indizes (nur Laenge >= 4)
  gemerkt: Map<string, Array<[string, number]>>;
  indexVon: Map<string, number>;
  sauber: boolean;                       // kein Wort enthaelt einen Zeilenumbruch
  gross: string;                         // alle Woerter, durch Zeilenumbruch getrennt
  starts: number[];                      // Anfang jedes Wortes in `gross`
}
const _fuzzyIndex = new WeakMap<object, FuzzyIndex>();
const FUZZY_GEMERKT_MAX = 20_000;

/**
 * Die Wortnummern in Zeichenfolge. Aus dem vorigen Index uebernommen, soweit es
 * geht: beim Nachladen sind von rund 100.000 Woertern eine Handvoll neu, und
 * nur die werden sortiert und eingereiht.
 */
function sortiereWoerter(terme: string[], indexVon: Map<string, number>, vorher?: FuzzyIndex): number[] {
  const kleiner = (a: number, b: number): number => (terme[a] < terme[b] ? -1 : terme[a] > terme[b] ? 1 : 0);
  if (!vorher) return terme.map((_, i) => i).sort(kleiner);
  const neue: number[] = [];
  for (let i = 0; i < terme.length; i++) if (!vorher.indexVon.has(terme[i])) neue.push(i);
  neue.sort(kleiner);
  const aus: number[] = [];
  let n = 0;
  for (const alt of vorher.sortiert) {
    const i = indexVon.get(vorher.terme[alt]);
    if (i === undefined) continue; // Wort kommt nicht mehr vor
    while (n < neue.length && terme[neue[n]] < terme[i]) aus.push(neue[n++]);
    aus.push(i);
  }
  while (n < neue.length) aus.push(neue[n++]);
  return aus;
}

function fuzzyIndexFuer(docFreq: Map<string, number>, vorher?: FuzzyIndex): FuzzyIndex {
  const da = _fuzzyIndex.get(docFreq);
  if (da) return da;
  const terme = [...docFreq.keys()];
  const df = terme.map((t) => docFreq.get(t) ?? 0);
  const nachLaenge = new Map<number, number[]>();
  for (let i = 0; i < terme.length; i++) {
    const l = terme[i].length;
    if (l < 4) continue;
    const fach = nachLaenge.get(l);
    if (fach) fach.push(i); else nachLaenge.set(l, [i]);
  }
  const indexVon = new Map<string, number>();
  const starts: number[] = new Array(terme.length);
  let pos = 0;
  for (let i = 0; i < terme.length; i++) {
    indexVon.set(terme[i], i);
    starts[i] = pos;
    pos += terme[i].length + 1;
  }
  const sortiert = sortiereWoerter(terme, indexVon, vorher);
  // Ein Wort enthaelt kein Zeilenumbruch (Zerlegung trennt daran); sicherheitshalber
  // prueft der Aufrufer, dass auch das Fragewort keins hat, sonst Einzelpruefung.
  const gross = terme.join('\n');
  const sauber = !terme.some((t) => t.includes('\n'));
  const neu: FuzzyIndex = { terme, df, sortiert, nachLaenge, gemerkt: new Map(), indexVon, gross, starts, sauber };
  _fuzzyIndex.set(docFreq, neu);
  return neu;
}

/**
 * Wort -> Eintraege, die es enthalten (invertierter Index, 23.12.2026).
 *
 * Bis dahin lief jede Suche ueber ALLE Eintraege mal ALLE Fragewoerter (samt
 * ergaenzten Synonymen rund 80) mal bis zu 64 unscharfe Kandidaten. Gemessen
 * bei 3.000 Lektionen: 84 ms reine Rechenzeit je Frage, mit 0,5 CPU 300 bis
 * 500 ms. Jetzt werden je Wort nur die Eintraege angefasst, die es enthalten.
 *
 * Als Zahlenfelder ausserhalb des Heaps: `von[i]` bis `von[i + 1]` sind die
 * Fundstellen des Wortes Nummer i (Nummern aus dem FuzzyIndex).
 */
interface Fundstellen {
  von: Uint32Array;
  eintrag: Uint32Array;
  haeufigkeit: Uint32Array;
}
const _fundstellen = new WeakMap<Wortbestand, Fundstellen>();

function fundstellenFuer(bestand: Wortbestand): Fundstellen {
  const da = _fundstellen.get(bestand);
  if (da) return da;
  const { df, indexVon } = fuzzyIndexFuer(bestand.docFreq);
  const von = new Uint32Array(df.length + 1);
  for (let i = 0; i < df.length; i++) von[i + 1] = von[i] + df[i];
  const eintrag = new Uint32Array(von[df.length]);
  const haeufigkeit = new Uint32Array(von[df.length]);
  const naechste = von.slice();
  for (let d = 0; d < bestand.docs.length; d++) {
    for (const [t, tf] of bestand.docs[d].tokenFreq) {
      const p = naechste[indexVon.get(t)!]++;
      eintrag[p] = d;
      haeufigkeit[p] = tf;
    }
  }
  const neu: Fundstellen = { von, eintrag, haeufigkeit };
  _fundstellen.set(bestand, neu);
  return neu;
}

/** true genau dann, wenn levenshtein(a, b) <= 2 (Laengenunterschied vorab geprueft). */
function levenshteinHoechstens2(a: string, b: string): boolean {
  const n = a.length, m = b.length;
  if (a === b) return true;
  if (n - m > 2 || m - n > 2) return false;
  // Zeilenweise Rechnung im Band, Abbruch sobald die ganze Zeile > 2 ist.
  let prev = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let zeilenMin = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      const c = prev[j - 1] + (ai === b.charCodeAt(j - 1) ? 0 : 1);
      const l = prev[j] + 1;
      const o = cur[j - 1] + 1;
      const v = c < l ? (c < o ? c : o) : (l < o ? l : o);
      cur[j] = v;
      if (v < zeilenMin) zeilenMin = v;
    }
    if (zeilenMin > 2) return false;
    const t = prev; prev = cur; cur = t;
  }
  return prev[m] <= 2;
}

function fuzzyKandidatenFuer(docFreq: Map<string, number>, qt: string): Array<[string, number]> {
  const ix = fuzzyIndexFuer(docFreq);
  const da = ix.gemerkt.get(qt);
  if (da) return da;
  const { terme, df, sortiert, nachLaenge, indexVon, gross, starts } = ix;
  // Alle Woerter, die `teil` enthalten (Indizes, je Wort einmal), mit einer einzigen Suche im Grosstext.
  const wortIndexBei = (position: number): number => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (starts[mid] <= position) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const enthalten = (teil: string, aus: Set<number>): void => {
    let von = 0;
    for (;;) {
      const g = gross.indexOf(teil, von);
      if (g < 0) return;
      const i = wortIndexBei(g);
      aus.add(i);
      von = starts[i] + terme[i].length + 1;
    }
  };
  const ohneUmbruch = !qt.includes('\n') && ix.sauber;

  // Seltene Woerter zuerst: sie unterscheiden. Gleichstand: Reihenfolge im
  // Wortschatz (== stabile Sortierung der frueheren Fassung).
  const waehle = (treffer: number[], gewichtung: number): Array<[string, number]> => {
    treffer.sort((a, b) => (df[a] - df[b]) || (a - b));
    const aus: Array<[string, number]> = [];
    const n = Math.min(treffer.length, FUZZY_KANDIDATEN);
    for (let i = 0; i < n; i++) aus.push([terme[treffer[i]], gewichtung]);
    return aus;
  };

  let aus: Array<[string, number]> = [];
  if (qt.length >= 4) {
    // Stufe 1: Woerter, die mit dem Fragewort beginnen (laenger als es).
    let lo = 0, hi = sortiert.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (terme[sortiert[mid]] < qt) lo = mid + 1; else hi = mid;
    }
    const treffer: number[] = [];
    for (let i = lo; i < sortiert.length; i++) {
      const t = terme[sortiert[i]];
      if (!t.startsWith(qt)) break;
      if (t.length > qt.length) treffer.push(sortiert[i]);
    }
    aus = waehle(treffer, 0.85);
  }
  if (aus.length === 0 && qt.length >= 4) {
    // Stufe 2: Woerter (Laenge >= 4), mit denen das Fragewort beginnt (kuerzer als es).
    const treffer: number[] = [];
    for (let l = 4; l < qt.length; l++) {
      const i = indexVon.get(qt.slice(0, l));
      if (i !== undefined) treffer.push(i);
    }
    aus = waehle(treffer, 0.75);
  }
  if (aus.length === 0 && qt.length > 3) {
    // Stufe 3: Teilzeichenfolge in der einen oder anderen Richtung.
    const treffer = new Set<number>();
    if (ohneUmbruch) {
      enthalten(qt, treffer);                               // Wort enthaelt das Fragewort
      for (let l = 4; l <= qt.length; l++) {                // Fragewort enthaelt das Wort
        for (let von = 0; von + l <= qt.length; von++) {
          const i = indexVon.get(qt.slice(von, von + l));
          if (i !== undefined) treffer.add(i);
        }
      }
      for (const i of treffer) if (terme[i].length <= 3) treffer.delete(i);
    } else {
      for (let i = 0; i < terme.length; i++) {
        const t = terme[i];
        if (t.length > 3 && (t.includes(qt) || qt.includes(t))) treffer.add(i);
      }
    }
    aus = waehle([...treffer], 0.6);
  }
  if (aus.length === 0 && qt.length >= 4) {
    // Stufe 4: hoechstens zwei Tippfehler; nur Woerter mit Laenge +-2 kommen infrage.
    // Ab neun Zeichen: bei zwei Aenderungen bleibt eines von drei Teilstuecken
    // des Fragewortes unberuehrt, steht also woertlich im Wort. Nur diese
    // Woerter werden gerechnet.
    const treffer: number[] = [];
    const L = qt.length;
    if (L >= 9 && ohneUmbruch) {
      const kand = new Set<number>();
      const a1 = Math.floor(L / 3), a2 = Math.floor((2 * L) / 3);
      enthalten(qt.slice(0, a1), kand);
      enthalten(qt.slice(a1, a2), kand);
      enthalten(qt.slice(a2), kand);
      for (const i of kand) {
        const t = terme[i];
        if (t.length >= 4 && t.length >= L - 2 && t.length <= L + 2 && levenshteinHoechstens2(qt, t)) treffer.push(i);
      }
    } else {
      for (let l = Math.max(4, L - 2); l <= L + 2; l++) {
        const fach = nachLaenge.get(l);
        if (!fach) continue;
        for (const i of fach) if (levenshteinHoechstens2(qt, terme[i])) treffer.push(i);
      }
    }
    aus = waehle(treffer, 0.4);
  }
  if (ix.gemerkt.size >= FUZZY_GEMERKT_MAX) ix.gemerkt.clear();
  ix.gemerkt.set(qt, aus);
  return aus;
}

async function keywordSearch(
  redis: Redis,
  patterns: string[],
  query: string,
  topK = 10,
): Promise<KeywordMatch[]> {
  const bestand = await bestandHolen(redis, patterns);
  if (!bestand) return [];
  return keywordSearchMitBestand(bestand, query, topK);
}

/** Wie viele Pfad-Treffer der Sperrschluessel hoechstens zurueckgibt. */
export const PFAD_TREFFER_GRENZE = 20;

/**
 * Der zweite Sperrschluessel: welche Lektionen betreffen DIESELBE DATEI?
 *
 * Warum es ihn gibt (gemessen am 04.09.2026 an 735 Lektionen): der
 * Ersetzungs-Vorschlag sah bis dahin nur die fuenf besten WORT-Treffer. Genau
 * das ist die falsche Auswahl — eine Lektion, die eine aeltere ueberholt,
 * benutzt typischerweise ANDERE Woerter ("laeuft jetzt ueber TEI" ersetzt
 * "laeuft ueber Ollama"). Von 29 erreichbaren Paaren kamen 2 durch.
 *
 * Die drei Zahlen, die den Schluessel tragen — vor dem Bau erhoben:
 *   - 534 von 735 Lektionen (72,7 %) tragen ueberhaupt `file_paths`,
 *     bei den Korrektur-Lektionen 61 von 90 (67,8 %).
 *   - Der Kandidatenkreis je Korrektur-Lektion: Median 1, Mittel 3,0, Max 19.
 *     Ein Sperrschluessel, der 300 Kandidaten liefert, sperrt nichts — dieser
 *     bleibt selbst im schlimmsten Fall unter zwanzig.
 *   - Kein einziger Pfad ist ein Magnet: der haeufigste
 *     (`.github/workflows/ci.yml`) steht in 26 Lektionen.
 *
 * Was er NICHT loest: 23 der 61 Korrektur-Lektionen haben gar keinen
 * Vorgaenger mit gemeinsamem Pfad. Fuer die bleibt es beim Wort-Treffer.
 *
 * Geprueft wird gegen das Feld `file_paths`, nicht gegen den ganzen Text. Ein
 * Pfad, der irgendwo in der Prosa vorkommt, ist kein Beleg dafuer, dass die
 * Lektion diese Datei betrifft. Der Substring-Test davor ist nur ein billiger
 * Vorfilter, damit nicht 735 JSON-Dokumente geparst werden muessen.
 */
export async function treffeUeberDateipfad(
  redis: Redis,
  patterns: string[],
  pfade: readonly string[],
  grenze = PFAD_TREFFER_GRENZE,
): Promise<KeywordMatch[]> {
  const gesucht = [...new Set(
    pfade.map((p) => String(p ?? '').trim().toLowerCase()).filter(Boolean),
  )];
  if (gesucht.length === 0) return [];

  const bestand = await bestandHolen(redis, patterns);
  if (!bestand) return [];

  const treffer: KeywordMatch[] = [];
  for (const doc of bestand.docs) {
    const klein = doc.content.toLowerCase();
    if (!gesucht.some((p) => klein.includes(p))) continue; // billiger Vorfilter
    let eigene: unknown;
    try {
      eigene = (JSON.parse(doc.content) as { file_paths?: unknown }).file_paths;
    } catch { continue; }
    const liste = Array.isArray(eigene) ? eigene : typeof eigene === 'string' ? [eigene] : [];
    const meine = liste.map((p) => String(p).trim().toLowerCase()).filter(Boolean);
    if (!meine.some((p) => gesucht.includes(p))) continue;
    // score/wortBelege bleiben 0: dieser Treffer kommt nicht aus der
    // Wortsuche, und eine erfundene Bewertung waere schlimmer als keine.
    treffer.push({
      key: doc.key, content: doc.content, score: 0, matchedWords: [], wortBelege: 0,
    });
    if (treffer.length >= grenze) break;
  }
  return treffer;
}

/**
 * Wie oft ein Wort in LEKTIONEN steht (nicht in Code-Auszuegen und Kontext).
 *
 * Der Wortbestand enthaelt auch `cachly:idx:*` und `cachly:ctx:*`. Ein Brain
 * mit 20 Lektionen und einem Index von 250 Dateien zaehlt 270 Eintraege, und
 * Woerter, die im Code in jeder Datei stehen ("config", "deploy"), sind dort
 * alltaeglich. Fuer das Wortgewicht (wort-gewicht.ts) gilt aber nur, was in
 * Lektionen steht: sonst wuerde eine Lektion ueber "config" als Alltagswort
 * verschwiegen. Einmal je Bestand berechnet.
 */
const _lektionenZahl = new WeakMap<Wortbestand, number>();
function lektionenZahl(bestand: Wortbestand): number {
  let n = _lektionenZahl.get(bestand);
  if (n === undefined) {
    n = bestand.docs.reduce((z, d) => z + (d.key.startsWith('cachly:lesson:best:') ? 1 : 0), 0);
    _lektionenZahl.set(bestand, n);
  }
  return n;
}

/** Eine Teilfrage, fertig zerlegt: alles, was fuer jeden Eintrag gleich ist. */
interface Teilfrage {
  text: string;
  queryTokens: string[];
  /** Die Woerter, die der Mensch WIRKLICH getippt hat, ohne Synonyme. */
  kernTokens: Set<string>;
  /** Die getippten Woerter, je Wort die Token, in die es zerfaellt. */
  wortGruppen: string[][];
  unscharf: Map<string, Array<[string, number]>>;
}

function bereiteTeilfrageVor(sq: string): Teilfrage | null {
  const queryTokens = tokenize(sq);
  if (queryTokens.length === 0) return null;

  // Die Woerter, die der Mensch WIRKLICH getippt hat — ohne Synonyme.
  //
  // Gebraucht wird das fuer den Titel-Bonus weiter unten. Der teilte bisher
  // durch die ERWEITERTE Fragelaenge, und das ist ein Fehler mit Ansage:
  // eine deutsche Frage wird auf ein Vielfaches aufgeblasen (Englisch,
  // Japanisch, Chinesisch, Koreanisch, Arabisch, Russisch ...), also sank
  // der Bonus mit jedem Synonym, das wir der Tabelle hinzufuegten.
  //
  // Gemessen am 19.08.2026: "Jeder Build laedt alle Abhaengigkeiten neu ..."
  // ergab 26 Tokens fuer 12 getippte Woerter. Ein Titeltreffer zaehlte damit
  // 3/26 statt 3/12 — der Bonus fiel von 1,13 auf 1,06.
  //
  // Das ist die unangenehme Sorte Fehler: die Suche zu verbessern (mehr
  // Synonyme) machte den Titel-Bonus schwaecher. Zwei Stellschrauben, die
  // gegeneinander arbeiteten, ohne dass es jemandem auffiel.
  const kernTokens = new Set(tokenize(sq, { crossLingualExpand: false }));

  // Gebraucht fuer `wortGewicht`: "echten" und "echt" sind EIN Wort und
  // duerfen nicht zweimal als Beleg zaehlen. Token, die in keinem Wort landen,
  // bilden je eine eigene Gruppe.
  const wortGruppen: string[][] = [];
  const verteilt = new Set<string>();
  for (const wort of sq.split(/[^\p{L}\p{N}]+/u)) {
    if (!wort) continue;
    const gr = [...new Set(tokenize(wort, { crossLingualExpand: false }))].filter((t) => kernTokens.has(t));
    if (gr.length === 0) continue;
    wortGruppen.push(gr);
    for (const t of gr) verteilt.add(t);
  }
  for (const t of kernTokens) if (!verteilt.has(t)) wortGruppen.push([t]);
  return { text: sq, queryTokens, kernTokens, wortGruppen, unscharf: new Map() };
}

/**
 * Die Bewertung selbst — alles, was von der FRAGE abhaengt.
 *
 * ── Zwei Schritte seit 23.12.2026, dieselbe Rangliste ──────────────────────
 *
 * 1. Punkte: Wort fuer Wort ueber die Fundstellen (fundstellenFuer) statt
 *    Eintrag fuer Eintrag ueber alle Fragewoerter. Je Eintrag kommen dieselben
 *    Summanden in derselben Reihenfolge zusammen (Reihenfolge der Fragewoerter),
 *    die Gleitkommasumme ist also bitgleich.
 * 2. Belege (Treffer-Woerter, Wortbeleg, Gewicht) nur fuer die Eintraege, die
 *    wirklich zurueckgegeben werden. Vorher entstanden sie fuer tausende.
 *
 * Bewiesen gegen die eingefrorene Fassung: __tests__/wortsuche-gleichheit.test.ts.
 */
function keywordSearchMitBestand(
  bestand: Wortbestand,
  query: string,
  topK: number,
  gewichtSchwellen: WortGewichtSchwellen = STANDARD_SCHWELLEN,
): KeywordMatch[] {
  const { docs, avgDL, docFreq } = bestand;
  const N = docs.length;
  /** Eintraege im ganzen Brain; beim vorlaeufigen Bestand mehr, als hier liegen. */
  const gesamt = bestand.schaetzung?.n ?? N;
  const { indexVon } = fuzzyIndexFuer(docFreq);
  const { von, eintrag, haeufigkeit } = fundstellenFuer(bestand);
  // Nur Lektionen bestimmen, was alltaeglich ist (siehe lektionenZahl).
  // Der billige Vorab-Test spart die Zaehlung bei kleinen Bestaenden.
  const zahl = gesamt >= gewichtSchwellen.mindestBestand ? (bestand.schaetzung?.lektionen ?? lektionenZahl(bestand)) : 0;
  const lektionen = zahl >= gewichtSchwellen.mindestBestand ? zahl : null;
  /** In wie vielen Lektionen steht das Wort? */
  const lektionenMit = (term: string): number => {
    if (bestand.schaetzung) return bestand.schaetzung.df(term);
    const i = indexVon.get(term);
    if (i === undefined) return 0;
    let n = 0;
    for (let p = von[i]; p < von[i + 1]; p++) if (docs[eintrag[p]].key.startsWith('cachly:lesson:best:')) n++;
    return n;
  };

  // Bezugszeitpunkt fuer das Alter. Im Produkt ist es die Uhr. Im Messmodus
  // (CACHLY_RECALL_NUR_LESEN=1) ist es der juengste Zeitstempel im Bestand:
  // die Uhr laeuft zwischen zwei Abrufen weiter, der Faktor aendert sich, und
  // fast gleiche Punktzahlen rutschen durch das Runden zusammen oder
  // auseinander. Ein Datenstand gibt jedes Mal denselben Bezug.
  const bezug = process.env.CACHLY_RECALL_NUR_LESEN === '1'
    ? docs.reduce((m, d) => (d.timestamp && d.timestamp > m ? d.timestamp : m), 0)
    : Date.now();

  /**
   * BM25+ score for a term in a document.
   * Classic BM25: TF_norm = tf*(k1+1) / (tf + k1*(1 - b + b*dl/avgdl))
   * BM25+ adds: + δ  (guarantees long docs with the term still score positively)
   */
  const jeFundstelle = (term: string, tu: (d: number, punkte: number) => void): void => {
    const i = indexVon.get(term);
    if (i === undefined) return;
    const df = bestand.schaetzung?.df(term) ?? von[i + 1] - von[i];
    const idf = Math.log((gesamt - df + 0.5) / (df + 0.5) + 1);
    for (let p = von[i]; p < von[i + 1]; p++) {
      const d = eintrag[p];
      const tf = haeufigkeit[p];
      const dl = docs[d].tokens.length;
      const tfNorm = (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgDL)));
      tu(d, idf * (tfNorm + BM25_DELTA));
    }
  };

  // ── Step 3: Score each sub-query independently ──
  const subQueries = splitMultiQuery(query);
  const bestePunkte = new Float64Array(N);
  const besteFrage: Array<Teilfrage | undefined> = new Array(N);

  for (const sq of subQueries) {
    const teil = bereiteTeilfrageVor(sq);
    if (!teil) continue;
    const { queryTokens, kernTokens, unscharf } = teil;
    const punkte = new Float64Array(N);
    // Bei welchem Fragewort wurde dieser Eintrag zuletzt getroffen?
    const getroffen = new Int32Array(N).fill(-1);

    for (let q = 0; q < queryTokens.length; q++) {
      const qt = queryTokens[q];
      // Ein Wort, das der Mensch getippt hat, zaehlt voll. Ein Synonym, das
      // WIR ergaenzt haben, zaehlt weniger.
      //
      // Grund: die Bruecke von einer Sprache in die andere landet meistens
      // bei allgemeinen Woertern. `Zugriffsprotokoll` wird ueber `protokoll`
      // zu `log`, und `log` steht in hunderten Lektionen. Zaehlt das genauso
      // viel wie ein getipptes seltenes Wort, gewinnt die Breite gegen die
      // Genauigkeit.
      const gewicht = kernTokens.has(qt) ? 1 : SYNONYM_GEWICHT;
      jeFundstelle(qt, (d, p) => { punkte[d] += p * gewicht; getroffen[d] = q; });
      // Unscharfer Treffer, nur wo das Wort selbst fehlt: der erste Kandidat,
      // den der Eintrag enthaelt, zaehlt. Die Kandidaten haengen nur am
      // Wortschatz, nicht am Eintrag, und stehen je Fragewort einmal fest.
      let kandidaten = unscharf.get(qt);
      if (!kandidaten) { kandidaten = fuzzyKandidatenFuer(docFreq, qt); unscharf.set(qt, kandidaten); }
      for (const [term, gewichtung] of kandidaten) {
        jeFundstelle(term, (d, p) => {
          if (getroffen[d] === q) return;
          punkte[d] += p * gewichtung * gewicht;
          getroffen[d] = q;
        });
      }
    }

    // Bigram proximity boost: +50% for each adjacent query term pair found in doc
    const queryBigrams = new Set<string>();
    for (let j = 0; j < queryTokens.length - 1; j++) {
      queryBigrams.add(`${queryTokens[j]}|${queryTokens[j + 1]}`);
    }
    const nachbarn = new Uint16Array(N);
    for (const bg of queryBigrams) {
      // Kandidaten sind nur Eintraege mit dem ersten Wort des Paares. Ein Wort
      // koennte selbst einen Strich enthalten: dann zaehlt jede Trennstelle, je
      // Eintrag hoechstens einmal.
      const gesehen = new Set<number>();
      for (let s = bg.indexOf('|'); s >= 0; s = bg.indexOf('|', s + 1)) {
        const i = indexVon.get(bg.slice(0, s));
        if (i === undefined || !indexVon.has(bg.slice(s + 1))) continue;
        for (let p = von[i]; p < von[i + 1]; p++) {
          const d = eintrag[p];
          if (punkte[d] > 0 && !gesehen.has(d) && docs[d].bigrams.has(bg)) { gesehen.add(d); nachbarn[d]++; }
        }
      }
    }

    const phrase = !process.env.AUS_PHRASE && sq.length >= 4 ? sq.toLowerCase() : null;
    // Titel-Bonus: nur getippte Woerter aendern den Faktor (Synonyme: mal 1).
    const kernFolge = queryTokens.filter((t) => kernTokens.has(t));

    for (let d = 0; d < N; d++) {
      let score = punkte[d];
      if (score <= 0) continue;
      const doc = docs[d];
      if (nachbarn[d] > 0) score *= 1 + 0.5 * (nachbarn[d] / queryBigrams.size);

      // Phrase-match boost: if the raw (lowercased) query appears verbatim in content, 2× boost
      // This rewards docs where the exact phrase exists (vs scattered tokens).
      if (phrase !== null && doc.content.toLowerCase().includes(phrase)) score *= 2.0;

      // Key/title boost: if query terms appear in the Redis key (=title), up to 2× boost
      // Der Titel (Redis-Schluessel) ist das dichteste Feld, das wir haben:
      // `ci:node3-disk-full-zombie-deploy` traegt die Antwort im Namen. Ein
      // Treffer dort ist mehr wert als drei im Fliesstext.
      //
      // Bezugsgroesse sind deshalb die GETIPPTEN Woerter, nicht die erweiterten
      // — siehe kernTokens oben. Und die Obergrenze ist hoeher (2,0 statt 1,5),
      // weil der bisherige Deckel bei langen Fragen nie erreicht wurde.
      let kernHits = 0;
      for (const qt of kernFolge) if (doc.keyTokens.has(qt)) kernHits++;
      if (kernHits > 0) {
        const anteil = kernHits / Math.max(1, kernTokens.size);
        score *= 1 + 1.0 * Math.min(1, anteil * 2);
      }

      // Recency boost
      score *= recencyBoost(doc.timestamp, bezug);

      if (score > 0 && (besteFrage[d] === undefined || score > bestePunkte[d])) {
        bestePunkte[d] = score;
        besteFrage[d] = teil;
      }
    }
  }

  // ── Step 4: Sort by score, return top-K ──
  // Bei gleicher Punktzahl entscheidet der Schluessel, nicht die Lesereihenfolge
  // des Speichers (gleiche Frage, gleicher Bestand, andere
  // Treffer, sobald der Wortbestand neu gebaut wurde und SCAN anders lieferte).
  const reihenfolge: number[] = [];
  for (let d = 0; d < N; d++) if (besteFrage[d] !== undefined) reihenfolge.push(d);
  reihenfolge.sort((a, b) => (bestePunkte[b] - bestePunkte[a])
    || (docs[a].key < docs[b].key ? -1 : docs[a].key > docs[b].key ? 1 : 0));
  const topResults: KeywordMatch[] = [];
  const vergeben = new Set<string>();
  for (const d of reihenfolge) {
    if (topResults.length >= topK) break;
    if (vergeben.has(docs[d].key)) continue;
    vergeben.add(docs[d].key);
    topResults.push(belege(docs[d], bestePunkte[d], besteFrage[d]!));
  }

  /** Was der Treffer ueber sich sagen kann: welche Woerter, wie viel Beleg. */
  function belege(doc: DocEntry, score: number, teil: Teilfrage): KeywordMatch {
    const exakt = new Set<string>();
    const unscharf = new Set<string>();
    const matchedWords = new Set<string>();
    for (const qt of teil.queryTokens) {
      if (doc.tokenFreq.has(qt)) { exakt.add(qt); matchedWords.add(qt); } else if (
        teil.unscharf.get(qt)?.some(([term]) => doc.tokenFreq.has(term))) { unscharf.add(qt); matchedWords.add(`~${qt}`); }
    }
    // Absoluter Wortbeleg: wie viele der GETIPPTEN Kernwoerter stehen
    // wirklich drin? Ergaenzte Synonyme zaehlen hier bewusst nicht mit —
    // sonst koennte die Bruecke in die andere Sprache einen Beleg
    // erzeugen, den der Mensch in seiner Frage nie hatte. Der Kommentar
    // weiter oben sagt, warum: die Bruecke landet bei allgemeinen
    // Woertern, und `log` steht in hunderten Lektionen.
    //
    // Exakt zaehlt 1, unscharf (`~wort`) zaehlt 0,5. Wer "timout" tippt,
    // meint "timeout" — ihm den Treffer wegen zweier Buchstaben zu
    // verschweigen waere der teurere Fehler; ihn allein aber auch nicht
    // als vollen Beleg zu nehmen ist die vorsichtige Mitte.
    let wortBelege = 0;
    for (const kt of teil.kernTokens) {
      if (exakt.has(kt)) wortBelege += 1;
      else if (unscharf.has(kt)) wortBelege += 0.5;
    }
    // Gewicht je getipptem Wort (wort-gewicht.ts). Nur, wenn der Bestand
    // gross genug ist; das Tor sitzt in wortGewichtBerechnen.
    const funde: (number | null)[] = lektionen !== null
      ? teil.wortGruppen.map((gr) => {
        let kleinsterDf: number | null = null;
        for (const t of gr) {
          if (!exakt.has(t)) continue;
          const df = lektionenMit(t);
          if (kleinsterDf === null || df < kleinsterDf) kleinsterDf = df;
        }
        return kleinsterDf;
      })
      : [];
    return {
      key: doc.key,
      content: doc.content,
      score,
      matchedWords: [...matchedWords],
      subQuery: subQueries.length > 1 ? teil.text : undefined,
      wortBelege,
      wortGewicht: wortGewichtBerechnen(funde, lektionen ?? 0, gewichtSchwellen),
    };
  }

  // ── Step 5: Zero-results logging + Did-You-Mean ───────────────────────────
  // HTTP-Modus (viele Schluessel in einem Prozess): weder die Suchanfrage noch der
  // Wortschatz des Brains darf in einem prozessweiten Speicher landen. Sonst
  // schlaegt "Meintest du ..." einem anderen Mandanten Woerter aus FREMDEN Lektionen
  // vor, und /health zeigte fremde Suchanfragen.
  if (topResults.length === 0 && !istMehrmandant()) {
    logZeroResult(query);
    // Rebuild index vocab for Did-You-Mean suggestions
    _indexVocab = new Set<string>();
    for (const doc of docs) for (const t of doc.tokens) _indexVocab.add(t);
  }

  return topResults;
}

// ── Exported for testing ──────────────────────────────────────────────────────
export { tokenize, splitMultiQuery, levenshtein, levenshteinHoechstens2, recencyBoost, extractTimestamp, STOPWORDS,
         katakanaToRomaji, arabicLightStem, expandCrossLingual, rueckwaertsSynonyme, CROSS_LINGUAL_MAP };

// ── Exported for use in index.ts ──────────────────────────────────────────────
export {
  keywordSearch, keywordSearchMitBestand, ZERO_RESULTS_LOG, logZeroResult,
  _indexVocab as indexVocab, zeroResultsTotal, bestandHolen,
};

