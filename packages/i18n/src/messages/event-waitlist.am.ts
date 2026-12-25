import type { eventWaitlistEn } from "./event-waitlist.en.ts";

// --- event waitlist and "remind me" (B7) ---------------------------------------------------------------------------
// Native-speaker review pending (doc 06): every line here is new.
export const eventWaitlistAm: Record<keyof typeof eventWaitlistEn, string> = {
  "event-waitlist.soldOut.body":
    "የዚህ ቀን ትኬቶች በሙሉ ተሽጠዋል። በተጠባባቂ ዝርዝር ይመዝገቡ፤ ትኬት ከተመለሰ ይያዝልዎታል፣ እንነግርዎታለን።",
  "event-waitlist.join": "በተጠባባቂ ዝርዝር ይመዝገቡ",
  "event-waitlist.onIt": "በተጠባባቂ ዝርዝር ላይ ነዎት · ተራ {position}",
  "event-waitlist.onItPlain": "በተጠባባቂ ዝርዝር ላይ ነዎት",
  "event-waitlist.view": "ዝርዝሩን ይመልከቱ",

  "event-waitlist.join.title": "በተጠባባቂ ዝርዝር ይመዝገቡ",
  "event-waitlist.join.intro":
    "ትኬት ከተመለሰ፣ የሚጠባበቁ ሰዎች በተመዘገቡበት ቅደም ተከተል ይሰጣቸዋል። የእርስዎን ለአጭር ጊዜ ይዘን እንነግርዎታለን።",
  "event-waitlist.join.ticket": "ትኬት",
  "event-waitlist.join.quantity": "ስንት ትኬት",
  "event-waitlist.join.consent": "ትኬት ሲመለስ በጽሑፍ መልዕክት፣ በኢሜይል ወይም በመተግበሪያ ማሳወቂያ ይንገሩኝ",
  "event-waitlist.join.consentRequired": "ትኬት ሲመለስ እንድንነግርዎ ሳጥኑን ምልክት ያድርጉ።",
  "event-waitlist.join.submit": "በተጠባባቂ ዝርዝር ይመዝገቡ",
  "event-waitlist.join.signIn": "በተጠባባቂ ዝርዝር ለመመዝገብ በስልክዎ ይግቡ።",
  "event-waitlist.joined.title": "በተጠባባቂ ዝርዝር ላይ ነዎት",
  "event-waitlist.joined.body": "ለ{ticket} ተራዎ {position} ነው። ትኬት ከተመለሰ እንነግርዎታለን።",

  "event-waitlist.section": "የዝግጅት ተጠባባቂ ዝርዝሮች",
  "event-waitlist.title": "ተጠባባቂ ዝርዝር",
  "event-waitlist.wanted": "{count} ትኬት · {ticket}",
  "event-waitlist.position": "ተራ {position}",
  "event-waitlist.status.WAITING": "ትኬት እየጠበቁ ነው",
  "event-waitlist.status.OFFERED": "ትኬቶች ተይዘውልዎታል",
  "event-waitlist.status.CONVERTED": "ከተጠባባቂ ዝርዝሩ ትኬት ገዝተዋል።",
  "event-waitlist.status.EXPIRED": "በተጠባባቂ ዝርዝሩ ላይ የነበረዎት ቦታ አብቅቷል።",
  "event-waitlist.status.CANCELLED": "ከተጠባባቂ ዝርዝሩ ወጥተዋል።",
  "event-waitlist.closed.WAITLIST_CLOSED": "አዘጋጁ ተጠባባቂ ዝርዝሩን ዘግቷል።",
  "event-waitlist.closed.OFFER_EXPIRED": "የተያዘልዎት ጊዜ አልፎ ለሚቀጥለው ሰው ተሰጥቷል።",
  "event-waitlist.closed.SALES_ENDED": "የዚህ ቀን የትኬት ሽያጭ አብቅቷል።",
  "event-waitlist.offer.title": "ትኬት ተገኝቶልዎታል",
  "event-waitlist.offer.body": "{count} ትኬት ተይዞልዎታል። ጊዜው ሳያልቅ ይግዙ፤ ካልፈለጉ ለሚቀጥለው ሰው ይልቀቁ።",
  "event-waitlist.offer.heldFor": "ተይዞልዎታል፦ {time} ቀርቷል",
  "event-waitlist.offer.heldUntil": "እስከ {time} ተይዟል",
  "event-waitlist.offer.buy": "ትኬት ይግዙ",
  "event-waitlist.offer.letGo": "ይልቀቁ",
  "event-waitlist.offer.expired": "የተያዘልዎት ጊዜ አልፎ ለሚቀጥለው ሰው ተሰጥቷል። እንደገና መመዝገብ ይችላሉ።",
  "event-waitlist.joinAgain": "እንደገና ይመዝገቡ",
  "event-waitlist.leave": "ከተጠባባቂ ዝርዝሩ ይውጡ",
  "event-waitlist.leaveTitle": "ከተጠባባቂ ዝርዝሩ ይወጣሉ?",
  "event-waitlist.leaveBody": "ተራዎን ያጣሉ። እንደገና መመዝገብ ይችላሉ፤ ግን ከመጨረሻ ይጀምራሉ።",
  "event-waitlist.leaveOfferBody": "የተያዙልዎት ትኬቶች ለሚቀጥለው ሰው ይሰጣሉ።",
  "event-waitlist.stay": "በዝርዝሩ ላይ ልቆይ",
  "event-waitlist.left": "ከተጠባባቂ ዝርዝሩ ወጥተዋል።",
  "event-waitlist.gone": "ይህን የተጠባባቂ ዝርዝር ቦታ አላገኘነውም።",
  "event-waitlist.signedOut": "ተጠባባቂ ዝርዝርዎን ለማየት ይግቡ።",
  "event-waitlist.seeEvent": "ዝግጅቱን ይመልከቱ",
  "event-waitlist.checkout.fromOffer": "ከተጠባባቂ ዝርዝር የተያዘልዎት፦ እስከ {count} ትኬት፣ እስከ {time} ድረስ።",
  "event-waitlist.checkout.expired": "የተያዘልዎት ጊዜ አልፏል፤ እነዚህ ትኬቶች ከዚህ በኋላ አልተያዙልዎትም።",

  "event-waitlist.remind": "አስታውሱኝ",
  "event-waitlist.remind.body": "ትኬቶችዎን ለመምረጥ ያኔ ተመልሰው ይምጡ፤ ወይም እኛ እናስታውስዎታለን።",
  "event-waitlist.reminded": "ትኬቶች ለሽያጭ ሲወጡ እናስታውስዎታለን።",
  "event-waitlist.remind.cancel": "ማስታወሻውን ይሰርዙ",
  "event-waitlist.remind.cancelled": "ማስታወሻው ተሰርዟል።",
  "event-waitlist.remind.signIn": "እንድናስታውስዎ በስልክዎ ይግቡ።",
  "event-waitlist.reminders.section": "ማስታወሻዎች",
  "event-waitlist.reminders.item": "ትኬቶች ለሽያጭ ሲወጡ እንነግርዎታለን",

  "event-waitlist.console.title": "ተጠባባቂ ዝርዝር",
  "event-waitlist.console.off": "ተጠባባቂ ዝርዝሩ ጠፍቷል። ሰዎች ለተሸጡ ትኬቶች እንዲጠባበቁ በቅንብሮች ውስጥ ያብሩት።",
  "event-waitlist.console.intro":
    "ትኬት ሲመለስ ለሚጠባበቁ ሰዎች በተመዘገቡበት ቅደም ተከተል ይሰጣል፤ ለ{minutes} ደቂቃ ይያዝላቸዋል።",
  "event-waitlist.console.empty": "የሚጠባበቅ ሰው የለም።",
  "event-waitlist.console.date": "ቀን",
  "event-waitlist.console.ticket": "ትኬት",
  "event-waitlist.console.people": "የሚጠባበቁ ሰዎች",
  "event-waitlist.console.tickets": "የተፈለጉ ትኬቶች",
  "event-waitlist.console.held": "ለሰዎች የተያዙ",
  "event-waitlist.console.offers": "የተያዙ ትኬቶች",
  "event-waitlist.console.noOffers": "አሁን ለማንም የተያዘ ትኬት የለም።",
  "event-waitlist.console.offerRow": "{count} ትኬት እስከ {time} ተይዟል",
  "event-waitlist.console.reminders":
    "{count, plural, =0 {ሽያጭ ሲጀመር እንዲነገረው የጠየቀ የለም።} other {ሽያጭ ሲጀመር እንዲነገራቸው # ሰዎች ጠይቀዋል።}}",
  "event-waitlist.console.converted":
    "{count, plural, =0 {ከተጠባባቂ ዝርዝሩ እስካሁን ትዕዛዝ የለም።} other {ከተጠባባቂ ዝርዝሩ # ትዕዛዞች።}}",
  "event-waitlist.console.offRule":
    "ካጠፉት፣ አሁንም የሚጠባበቁ ሰዎች ቦታ ያበቃል፣ ይነገራቸዋል። ለአንድ ሰው የተያዙ ትኬቶች እስኪገዙ ወይም ጊዜው እስኪያልፍ ድረስ ይቆያሉ።",

  "event-waitlist.someSoldOut":
    "አንዳንድ ትኬቶች ተሽጠው አልቀዋል። በተጠባባቂ ዝርዝሩ ይግቡ፤ ትኬቶቹ ከተመለሱ እንይዝልዎታለን፣ እንነግርዎታለን።",
  // The website (keys the web pages add go above this line).

  // The consumer app (keys the app screens add go below this line).
};
