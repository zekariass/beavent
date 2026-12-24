import type { Catalogue } from "./en.ts";

// Amharic for the business app and console additions. Copy to be reviewed by a native-speaking editor before launch.
export const businessAppGapsAm: Catalogue = {
  "business-app-gaps.inbox.intro": "ንግድዎ የሰማው፦ ቀጠሮዎች፣ ጥያቄዎች፣ ግምገማዎችና ክፍያዎች።",
  "business-app-gaps.inbox.empty.body": "የንግድዎ አዲስ ቀጠሮዎች፣ የዋጋ ጥያቄዎች፣ ግምገማዎችና ክፍያዎች እዚህ ይታያሉ።",
  "business-app-gaps.inbox.web": "በአሳሽዎ ይከፈታል",
  "business-app-gaps.waitlist.hint": "ጊዜ የሚጠብቁ ሰዎች",
  "business-app-gaps.waitlist.heldUntil": "እስከ {time} ድረስ ተይዟል",
  "business-app-gaps.waitlist.forbidden": "የእርስዎ ሚና ተጠባባቂ ዝርዝሩን አያሳይም።",
  "business-app-gaps.clients.hint": "ደንበኛ ይፈልጉ፣ ይጨምሩ ወይም ይክፈቱ",
  "business-app-gaps.clients.lastVisit": "የመጨረሻ ጉብኝት {date}",
  "business-app-gaps.clients.visitsCount": "{count, plural, =1 {# ጉብኝት} other {# ጉብኝቶች}}",
  "business-app-gaps.clients.forbidden": "የእርስዎ ሚና ደንበኞችን አያሳይም።",
  "business-app-gaps.clients.added": "ደንበኛው ተጨምሯል",
  "business-app-gaps.clients.nameNeeded": "የደንበኛውን ስም ይጻፉ።",
  "business-app-gaps.clients.phoneHidden": "የእርስዎ ሚና ስልክ ቁጥሮችን አያሳይም።",
  "business-app-gaps.visit.gone": "ይህ ቀጠሮ ከቀን መቁጠሪያው ውስጥ የለም። ተሰርዞ ወይም ተዛውሮ ሊሆን ይችላል።",
} as const;
