import type { waitlistByHandEn } from "./waitlist-by-hand.en.ts";

// --- waitlist: the business offers a time by hand ---------------------------------------------------------------------
// Native-speaker review pending (doc 06): every line here is new.
export const waitlistByHandAm: Record<keyof typeof waitlistByHandEn, string> = {
  "waitlist-by-hand.offer": "ሰዓት ይስጡ",
  "waitlist-by-hand.title": "ሰዓት ይስጡ",
  "waitlist-by-hand.intro":
    "ነጻ ሰዓት ይምረጡ። ሰዓቱ ይያዝላቸዋል፣ እንደ ተጠባባቂ ዝርዝሩ ሌሎች ጥሪዎች በጽሑፍ መልዕክት ይነገራቸዋል። ከጠየቁት ውጭ ያሉ ሰዓቶችም ይታያሉ።",
  "waitlist-by-hand.for": "ለ{name} · {service}",
  "waitlist-by-hand.asked": "የጠየቁት፦ {when}",
  "waitlist-by-hand.slotWith": "{time} ከ{name} ጋር",
  "waitlist-by-hand.chosen": "{day} · {time} ከ{name} ጋር",
  "waitlist-by-hand.chooseFirst": "መጀመሪያ ሰዓት ይምረጡ።",
  "waitlist-by-hand.confirm": "ይህን ሰዓት ይስጡ",
  "waitlist-by-hand.cancel": "ተው",
  "waitlist-by-hand.close": "ዝጋ",
  "waitlist-by-hand.emptyDay": "በዚህ ቀን ነጻ ሰዓት የለም።",
  "waitlist-by-hand.emptyWeek": "በእነዚህ ሰባት ቀናት ነጻ ሰዓት የለም።",
  "waitlist-by-hand.later": "የሚቀጥሉት ሰባት ቀናት",
  "waitlist-by-hand.earlier": "ያለፉት ሰባት ቀናት",
  "waitlist-by-hand.loadError": "ነጻ ሰዓቶቹን መጫን አልቻልንም።",
  "waitlist-by-hand.offeredUntil": "ተሰጥቷል፦ {time} · እስከ {until} ድረስ ተይዟል",
  "waitlist-by-hand.done": "ተሰጥቷል። እስከ {until} ድረስ መልስ መስጠት ይችላሉ።",
  "waitlist-by-hand.problem.offerOpen": "ይህ ሰው አስቀድሞ የተሰጠው ሰዓት አለ። መልሳቸውን ወይም ጊዜው እስኪያልፍ ይጠብቁ።",
  "waitlist-by-hand.problem.notWaiting":
    "ይህ ሰው ከእንግዲህ አይጠብቅም፤ ቀጠሮ ይዘዋል፣ ከዝርዝሩ ወጥተዋል ወይም የጠየቁት ቀናት አልፈዋል።",
};
