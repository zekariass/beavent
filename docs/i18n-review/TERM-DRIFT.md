# Amharic terms that drift (for the native-speaker review)

Written by the i18n consistency pass (25 Dec 2026). Counts are strings of `am.ts` (and its part files) that contain the
term, so inflections are included. Nothing here was changed: each row needs a native speaker to pick the form. The one
decision already made is **ትኬት** for "ticket" (never ቲኬት); all 28 remaining ቲኬት forms were changed.

Also done in the same pass: the Latin "SMS" and the transliteration ኤስኤምኤስ in Amharic text became **አጭር መልዕክት**
(the dominant form, 10 uses before). Kept on purpose: the key names `…SMS…`, and the technical or product words listed under
"Latin words left in Amharic text" below.

## Top drifted terms

| meaning | variants (strings) | note for the reviewer |
| --- | --- | --- |
| message | መልዕክት 39, መልእክት 29 | same word, two spellings |
| device | መሣሪያ 24, መሳሪያ 7 | spelling |
| staff member | ሠራተኛ 22 / ሠራተኞች 18, ሰራተኛ 2 / ሰራተኞች 5 | spelling (ሠ or ሰ) |
| work / working | ሥራ 40, ሰራ 55 | spelling (ሥ or ሰ) |
| type / kind | ዓይነት 18 (የትኬት ዓይነት 1), አይነት 9 (የትኬት አይነት 7) | spelling (ዓ or አ) |
| free | ነጻ 42, ነፃ 2 | spelling |
| picture | ፎቶ 28, ሥዕል 21, ምስል 2 | pick one for "photo" and one for "image" |
| notification | ማሳወቂያ 24, ማስታወቂያ 12, ማሳሰቢያ 3 | ማስታወቂያ also means "advertisement" |
| calendar | ቀን መቁጠሪያ 23, የቀን መቁጠሪያ 9, ቀን አቆጣጠር 5, ካሌንደር 1 | one term for the calendar view and the Ethiopian/Gregorian calendar |
| link | አገናኝ 32, ሊንክ 9 | |
| report | ዘገባ 30, ሪፖርት 9 | |
| business | ንግድ 88, ቢዝነስ 9 | "Beavent for business" strings |
| account | መለያ 130, ሂሳብ 30 (money sense too), አካውንት 1 | |
| booking | ቀጠሮ 144 (appointment), ቦታ ማስያዣ 42, ቦታ ማስያዝ 12, ማስያዣ 44, ማስያዝ 24 | the product keeps "Bookings" in English (owner decision); check the rest |
| organizer | አዘጋጅ 9, አስተናጋጅ 2 | |
| gift card | የስጦታ ካርድ 18, ስጦታ ካርድ 19 | |
| promo code | የቅናሽ ኮድ 2, ቅናሽ ኮድ 2 | |
| scan | ይቃኙ 5 / መቃኘት 6 / ቅኝት 9, ስካን 7 | |
| quote (price offer) | ዋጋ ጥያቄ 7, ጥቅስ 6, የዋጋ ጥቅስ 1, ኮት 2 | vendor quotes; "quote" may mean the request or the offer |
| phone | ስልክ 159, ሞባይል 6 | |
| brand name in Amharic text | ቢቨንት 82, Beavent 16 (for example "የBeavent ድጋፍ", "የBeavent መተግበሪያ") | owner decision: Ge'ez or Latin brand in running Amharic text; the backend email subjects use "የBeavent" too |
| button imperative | ያስቀምጡ 29 / አስቀምጥ 28; ያረጋግጡ 50 / አረጋግጥ 16; ይሰርዙ 27 / ሰርዝ 33; ይግቡ 54 / ግባ 42 | polite plural ("ያስቀምጡ") against bare imperative ("አስቀምጥ"): one register for buttons |
| wait list | ተጠባባቂ ዝርዝር 25, መጠባበቂያ 4 | |

## Latin words left in Amharic text (checked, kept)

Technical or product terms with no settled Amharic word, or format examples that must stay Latin: `npx expo run:ios`, `eas build`,
`EAS`, `eas init` (notifications developer hint), `X-Forwarded-For`, `beavent.support.*`, `slug` (organization address),
`example.com` addresses, `HH:mm`, `MON-SAT`, `ZIP`, `AI`, `API`, `KYB`, `KYC`, `Ctrl`, `.ics`, `Google Calendar`, `English` (language name),
`Behind the stadium` (an English example). Candidates a native speaker may want to translate: `slug`
(`admin.orgs.searchPlaceholder`), `ZIP` (`yourData.export.downloadHint`), `AI` in `admin.capability.AI_CONCIERGE`.
