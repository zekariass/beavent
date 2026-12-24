import type { Catalogue } from "./en.ts";

// --- vendors (web) ------------------------------------------------------------------------------------------------
// Amharic for event services on the public site and in the account. Copy to be reviewed by a native-speaking editor
// before launch.
export const vendorsWebAm: Catalogue = {
  // Page titles and descriptions for search engines and the browser tab.
  "vendorsWeb.meta.title": "በ{city} የዝግጅት አገልግሎቶች",
  "vendorsWeb.meta.description":
    "ለሰርግ፣ ለምረቃ ወይም ለድርጅት ቀን የምግብ አቅራቢዎች፣ የአበባ ባለሙያዎች፣ ፎቶግራፍ አንሺዎች፣ ዲጄዎች እና ሌሎችም በ{city}። ጥቂት አቅራቢዎችን ዋጋ ይጠይቁ፣ አንዱን ይምረጡ።",
  "vendorsWeb.meta.category.title": "{category} በ{city}",
  "vendorsWeb.meta.category.description":
    "በ{city} ያሉ አቅራቢዎችን ያወዳድሩ፣ ጥቂቶችን ዋጋ ይጠይቁ። ዋጋዎቹ ተ.እ.ታ እና አገልግሎትን ያካትታሉ።",
  "vendorsWeb.meta.vendor.description": "{name}፣ {where}። ለዝግጅትዎ ዋጋ ይጠይቁ።",

  // Directory and list.
  "vendorsWeb.all": "ሁሉም የዝግጅት አገልግሎቶች",
  "vendorsWeb.how.title": "እንዴት እንደሚሰራ",
  "vendorsWeb.how.1": "ስለ ዝግጅትዎ ይንገሩን፣ ጥቂት አቅራቢዎችንም ዋጋ ይጠይቁ።",
  "vendorsWeb.how.2": "ዋጋዎቹን ያወዳድሩ። ዋጋዎቹ ተ.እ.ታ እና አገልግሎትን ያካትታሉ።",
  "vendorsWeb.how.3": "አንዱን ተቀብለው ቅድሚያ ክፍያውን በበይነመረብ ይክፈሉ። ከዚያ በፊት ምንም አይከፈልም።",
  "vendorsWeb.list.intro": "በ{city} ያሉ አቅራቢዎች። ማን ክፍት እንደሆነ ለማየት ቀኑን እና የእንግዶችን ብዛት ይምረጡ።",
  "vendorsWeb.filter.label": "አቅራቢዎቹን አጣሩ",
  "vendorsWeb.home.title": "ዝግጅት ያቅዱ",
  "vendorsWeb.home.body":
    "ለሰርግ፣ ለምረቃ ወይም ለድርጅት ቀን ምግብ፣ አበባ፣ ፎቶ እና ሙዚቃ። ጥቂት አቅራቢዎችን ዋጋ ይጠይቁ፣ ያወዳድሩ፣ ለመያዝም ቅድሚያ ክፍያ ይክፈሉ።",
  "vendorsWeb.home.all": "ሁሉንም የዝግጅት አገልግሎቶች ይመልከቱ",

  // A vendor's page.
  "vendorsWeb.profile.worksFrom": "የሚሰሩበት ቦታ፦ {where}",
  "vendorsWeb.profile.free": "{name} በ{date} ክፍት ነው።",
  "vendorsWeb.profile.noPay": "ዋጋ እስኪቀበሉ ድረስ ምንም አይከፈልም።",
  "vendorsWeb.profile.askTitle": "{name}ን ዋጋ ይጠይቁ",
  "vendorsWeb.profile.photoAlt": "ከ{name} ፎቶ {n} ከ{total}",

  // The request form.
  "vendorsWeb.ask.back": "ወደ {name} ተመለስ",
  "vendorsWeb.ask.dateHint": "እስከ ሁለት ዓመት ድረስ።",
  "vendorsWeb.ask.error.dateFar": "በቀጣዮቹ ሁለት ዓመታት ውስጥ ያለ ቀን ይምረጡ።",
  "vendorsWeb.ask.sending": "በመላክ ላይ…",

  // Account: quotes and bookings of event services.
  "vendorsWeb.account.title": "የዝግጅት አገልግሎቶች",
  "vendorsWeb.account.quotes": "ዋጋዎች",
  "vendorsWeb.account.bookings": "የዝግጅት ቦታ ማስያዣዎች",
  "vendorsWeb.signedOut.title": "ዋጋዎችዎ እና የዝግጅት ቦታ ማስያዣዎችዎ እዚህ ይገኛሉ",
  "vendorsWeb.signedOut.body": "አቅራቢዎች የላኩልዎትን ዋጋዎች እና ያስያዟቸውን የዝግጅት አገልግሎቶች ለማየት ይግቡ።",
  "vendorsWeb.back": "በመለያዎ ውስጥ ያሉ የዝግጅት አገልግሎቶች",
  "vendorsWeb.request.sentBody": "ዋጋ እንደደረሰ በመልእክት እናሳውቅዎታለን።",
  "vendorsWeb.request.quotes": "የሚመርጧቸው ዋጋዎች",
  "vendorsWeb.request.others": "ሌሎች አቅራቢዎች",
  "vendorsWeb.request.asked": "የጠየቋቸው አቅራቢዎች",
  "vendorsWeb.request.budget": "በጀት {amount}",
  "vendorsWeb.request.vendorPage": "የአቅራቢውን ገጽ ይመልከቱ",
  "vendorsWeb.request.addTitle": "ተጨማሪ አቅራቢዎችን ይጠይቁ",
  "vendorsWeb.request.addSend": "{count, plural, one {ሌላ # አቅራቢ ጠይቅ} other {ሌሎች # አቅራቢዎችን ጠይቅ}}",
  "vendorsWeb.request.addDone":
    "{count, plural, one {ጥያቄው ለሌላ # አቅራቢ ተልኳል} other {ጥያቄው ለሌሎች # አቅራቢዎች ተልኳል}}",
  "vendorsWeb.request.addFull": "ይህ ጥያቄ መላክ ወደሚቻልበት ከፍተኛ የአቅራቢዎች ብዛት ደርሷል።",
  "vendorsWeb.request.accepting": "ወደ ክፍያ ገጹ እየወሰድንዎት ነው…",
  "vendorsWeb.request.acceptNote": "ቅድሚያ ክፍያውን በክፍያ ገጹ ላይ ይከፍላሉ። በሚከፍሉበት ጊዜ ቀኑ ለእርስዎ ተይዞ ይቆያል።",

  // A booking and its payment page.
  "vendorsWeb.booking.copyLink": "ሊንኩን ቅዳ",
  "vendorsWeb.booking.copied": "ሊንኩ ተቀድቷል",
  "vendorsWeb.booking.paying": "ቅድሚያ ክፍያውን ለመክፈል የክፍያ ገጹን ይክፈቱ።",
};
