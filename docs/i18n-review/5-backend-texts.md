# Backend-originated texts (SMS, email, codes, calendar words)

107 rows. Placeholders appear in `code`. Columns used_in, placeholders, plural_forms are in the CSV.

| key | area | english | amharic | new | flags |
| --- | --- | --- | --- | --- | --- |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:22 | backend message | String subject = am ? "ቢቨንት · ደህንነት" : "Beavent · security"; | ቢቨንት · ደህንነት |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:32 | backend message | ? "ቢቨንት፦ የቢቨንት ድጋፍ ከሁሉም መሣሪያዎችዎ አስወጥቶዎታል። እንደገና ለመግባት ወደ ስልክዎ የሚላክ ኮድ ይጠቀሙ። ይህን ያልጠየቁ ከሆነ የቢቨንት ድጋፍን ያነጋግሩ።" | ቢቨንት፦ የቢቨንት ድጋፍ ከሁሉም መሣሪያዎችዎ አስወጥቶዎታል። እንደገና ለመግባት ወደ ስልክዎ የሚላክ ኮድ ይጠቀሙ። ይህን ያልጠየቁ ከሆነ የቢቨንት ድጋፍን ያነጋግሩ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:38 | backend message | ? "ቢቨንት፦ መለያዎ ታግዷል፤ ከሁሉም መሣሪያዎችዎም ወጥተዋል። ምክንያቱን ለማወቅ ወይም መለያዎ እንዲመለስ ለመጠየቅ የቢቨንት ድጋፍን ያነጋግሩ።" | ቢቨንት፦ መለያዎ ታግዷል፤ ከሁሉም መሣሪያዎችዎም ወጥተዋል። ምክንያቱን ለማወቅ ወይም መለያዎ እንዲመለስ ለመጠየቅ የቢቨንት ድጋፍን ያነጋግሩ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:44 | backend message | ? "ቢቨንት፦ መለያዎ እንደገና ንቁ ሆኗል። ወደ ስልክዎ በሚላክ ኮድ መግባት ይችላሉ።" | ቢቨንት፦ መለያዎ እንደገና ንቁ ሆኗል። ወደ ስልክዎ በሚላክ ኮድ መግባት ይችላሉ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:49 | backend message | ? "ቢቨንት፦ በመለያዎ ላይ ያለው ስልክ ቁጥር ወደ " + now | ቢቨንት፦ በመለያዎ ላይ ያለው ስልክ ቁጥር ወደ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:50 | backend message | + " ተቀይሯል። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ የቢቨንት ድጋፍን ያነጋግሩ።" |  ተቀይሯል። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ የቢቨንት ድጋፍን ያነጋግሩ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:58 | backend message | ? "ቢቨንት፦ በመለያዎ ላይ ያለው የኢሜይል አድራሻ ወደ " + now | ቢቨንት፦ በመለያዎ ላይ ያለው የኢሜይል አድራሻ ወደ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/SecurityTexts.java:59 | backend message | + " ተቀይሯል። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ የቢቨንት ድጋፍን ያነጋግሩ።" |  ተቀይሯል። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ የቢቨንት ድጋፍን ያነጋግሩ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:78 | backend message | ? business + "፦ ቦታ ተገኝቷል፤ " + date + "፣ " + when + "። እስከ " + hold + " ድረስ ይያዙት፦ " + link | ፦ ቦታ ተገኝቷል፤  \| ፣  \| ። እስከ  \|  ድረስ ይያዙት፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:80 | backend message | return new Message(am ? business + " · የተጠባባቂ ዝርዝር" : business + " · waitlist", offer); |  · የተጠባባቂ ዝርዝር |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:85 | backend message | ? business + "፦ ቀጠሮዎ " + ref + " ተረጋግጧል። " + date + "፣ " + when + "።" + suffix(place, am) | ፦ ቀጠሮዎ  \|  ተረጋግጧል።  \| ፣  \| ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:90 | backend message | ? business + " የቀጠሮ ጥያቄዎን " + ref + " (" + date + "፣ " + when + ") ተቀብሏል። በቅርቡ ያረጋግጣሉ።" |  የቀጠሮ ጥያቄዎን  \| ፣  \| ) ተቀብሏል። በቅርቡ ያረጋግጣሉ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:95 | backend message | ? business + " የቀጠሮ ጥያቄዎን " + ref + " (" + date + "፣ " + when |  የቀጠሮ ጥያቄዎን  \| ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:96 | backend message | + ") መቀበል አልቻለም። እባክዎ ሌላ ሰዓት ይምረጡ።" | ) መቀበል አልቻለም። እባክዎ ሌላ ሰዓት ይምረጡ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:101 | backend message | ? business + " ለቀጠሮ ጥያቄዎ " + ref + " (" + date + "፣ " + when |  ለቀጠሮ ጥያቄዎ  \| ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:102 | backend message | + ") በጊዜው ምላሽ አልሰጠም። እባክዎ ሌላ ሰዓት ይምረጡ።" | ) በጊዜው ምላሽ አልሰጠም። እባክዎ ሌላ ሰዓት ይምረጡ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:107 | backend message | ? business + " ላይ የነበረዎት ቀጠሮ " + ref + " (" + date + "፣ " + when + ") ተሰርዟል።" |  ላይ የነበረዎት ቀጠሮ  \| ፣  \| ) ተሰርዟል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:117 | backend message | ? business + "፦ " | ፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:119 | backend message | ? "የቀጠሮ " + ref + " ቀሪ ሂሳብ " | የቀጠሮ  \|  ቀሪ ሂሳብ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:120 | backend message | : "ቀጠሮዎን " + ref + " (" + date + "፣ " + when + ") ለማረጋገጥ ") | ቀጠሮዎን  \| ፣  \| ) ለማረጋገጥ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:121 | backend message | + amount + " ይክፈሉ፦ " + url + " (እስከ " + by + " ድረስ ክፍት ነው)።" |  ይክፈሉ፦  \|  (እስከ  \|  ድረስ ክፍት ነው)። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:131 | backend message | ? business + "፦ " + amount + " ለቀጠሮ " + ref | ፦  \|  ለቀጠሮ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:132 | backend message | + " በስጦታ ካርድዎ ላይ ወይም በሒሳብዎ ውስጥ ተመልሷል። ቀጣይ ቀጠሮ ሲይዙ መጠቀም ይችላሉ።" |  በስጦታ ካርድዎ ላይ ወይም በሒሳብዎ ውስጥ ተመልሷል። ቀጣይ ቀጠሮ ሲይዙ መጠቀም ይችላሉ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:139 | backend message | ? business + "፦ " + amount + " ተመላሽ ተልኳል። ቀጠሮ " + ref + "።" | ፦  \|  ተመላሽ ተልኳል። ቀጠሮ  \| ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:148 | backend message | ? business + "፦ ለቀጠሮ " + ref + " የጠየቁት ተመላሽ ተፈቅዷል፤ " + amount + " ወደ እርስዎ በመመለስ ላይ ነው።" | ፦ ለቀጠሮ  \|  የጠየቁት ተመላሽ ተፈቅዷል፤  \|  ወደ እርስዎ በመመለስ ላይ ነው። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:153 | backend message | ? business + "፦ ለቀጠሮ " + ref + " የጠየቁት ተመላሽ አልተፈቀደም።" + (note.isEmpty() ? "" : " " + note) | ፦ ለቀጠሮ  \|  የጠየቁት ተመላሽ አልተፈቀደም። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:158 | backend message | ? business + "፦ ቀጠሮዎ " + ref + " ወደ " + date + "፣ " + when + " ተዛውሯል።" | ፦ ቀጠሮዎ  \|  ወደ  \| ፣  \|  ተዛውሯል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:163 | backend message | ? business + "፦ በ" + date + " የነበረው ጉብኝትዎ እንዴት ነበር? በአንድ ደቂቃ ውስጥ ደረጃ ይስጡ፦ " + link | ፦ በ \|  የነበረው ጉብኝትዎ እንዴት ነበር? በአንድ ደቂቃ ውስጥ ደረጃ ይስጡ፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:168 | backend message | ? "ማስታወሻ፦ ነገ " + date + "፣ " + when + " በ" + business + "። ቀጠሮ " + ref + "።" + suffix(place, am) | ማስታወሻ፦ ነገ  \| ፣  \|  በ \| ። ቀጠሮ  \| ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:173 | backend message | ? "ማስታወሻ፦ ዛሬ " + when + " በ" + business + "። ቀጠሮ " + ref + "።" | ማስታወሻ፦ ዛሬ  \|  በ \| ። ቀጠሮ  \| ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:177 | backend message | String subject = am ? business + " · ቀጠሮ " + ref : business + " · booking " + ref; |  · ቀጠሮ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:189 | backend message | String when = date(start, lang) + (am ? "፣ " : ", ") + time(start.toLocalTime(), lang); | ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:206 | backend message | business + " · አዲስ ቀጠሮ " + ref, |  · አዲስ ቀጠሮ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:207 | backend message | business + "፦ አዲስ ቀጠሮ " + ref + " ከ" + customer + "፦ " + services + "፣ " + when + with | ፦ አዲስ ቀጠሮ  \|  ከ \| ፦  \| ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:208 | backend message | + "። " + link) | ።  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:216 | backend message | business + " · የቀጠሮ ጥያቄ " + ref, |  · የቀጠሮ ጥያቄ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:217 | backend message | business + "፦ የቀጠሮ ጥያቄ " + ref + " ከ" + customer + "፦ " + services + "፣ " + when + with | ፦ የቀጠሮ ጥያቄ  \|  ከ \| ፦  \| ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:218 | backend message | + "። ይቀበሉ ወይም አይቀበሉ፦ " + link) | ። ይቀበሉ ወይም አይቀበሉ፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:226 | backend message | business + " · ቀጠሮ ተሰርዟል " + ref, |  · ቀጠሮ ተሰርዟል  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:227 | backend message | business + "፦ " + customer + " ቀጠሮ " + ref + " (" + services + "፣ " + when + ") ሰርዘዋል።") | ፦  \|  ቀጠሮ  \| ፣  \| ) ሰርዘዋል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:242 | backend message | String why = reason.isBlank() ? "" : (am ? " ምክንያት፦ " : " Reason: ") + reason + (am ? "።" : "."); |  ምክንያት፦  \| ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:249 | backend message | business + " · አዲስ ግምገማ", |  · አዲስ ግምገማ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:250 | backend message | business + "፦ ለ" + place + " አዲስ የ" + rating + " ኮከብ ግምገማ ደርሷል። ያንብቡና ይመልሱ፦ " + link) | ፦ ለ \|  አዲስ የ \|  ኮከብ ግምገማ ደርሷል። ያንብቡና ይመልሱ፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:261 | backend message | business + " · አዲስ የዝግጅት ግምገማ", |  · አዲስ የዝግጅት ግምገማ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:262 | backend message | business + "፦ ለዝግጅቱ «" + place + "» አዲስ የ" + rating + " ኮከብ ግምገማ ደርሷል። ያንብቡና ይመልሱ፦ " | ፦ ለዝግጅቱ « \| » አዲስ የ \|  ኮከብ ግምገማ ደርሷል። ያንብቡና ይመልሱ፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:272 | backend message | business + " · ግምገማ ወርዷል", |  · ግምገማ ወርዷል |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:273 | backend message | "ቢቨንት ለ" + business + " (" + place + ") የጻፉትን ግምገማ አውርዶታል። አይቆጠርም፤ መለወጥም አይቻልም።" + why) | ቢቨንት ለ \| ) የጻፉትን ግምገማ አውርዶታል። አይቆጠርም፤ መለወጥም አይቻልም። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:281 | backend message | business + " · ግምገማ ተመልሷል", "ለ" + business + " (" + place + ") የጻፉት ግምገማ እንደገና ታይቷል።") |  · ግምገማ ተመልሷል \| ለ \| ) የጻፉት ግምገማ እንደገና ታይቷል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:289 | backend message | business + " · ግምገማ ወርዷል", business + "፦ ያሳወቁት የ" + place + " ግምገማ በቢቨንት ወርዷል።") |  · ግምገማ ወርዷል \| ፦ ያሳወቁት የ \|  ግምገማ በቢቨንት ወርዷል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:295 | backend message | business + " · ግምገማ ቀጥሏል", |  · ግምገማ ቀጥሏል |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:296 | backend message | business + "፦ ያሳወቁትን የ" + place + " ግምገማ ቢቨንት መርምሮ እንዲቆይ ወስኗል።") | ፦ ያሳወቁትን የ \|  ግምገማ ቢቨንት መርምሮ እንዲቆይ ወስኗል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:307 | backend message | business + " · በቢቨንት", |  · በቢቨንት |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:308 | backend message | business + "፦ አሁን በቢቨንት ላይ ተዘርዝረዋል። ሰዎች በፍለጋ ሊያገኟችሁ ይችላሉ።") | ፦ አሁን በቢቨንት ላይ ተዘርዝረዋል። ሰዎች በፍለጋ ሊያገኟችሁ ይችላሉ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:315 | backend message | business + " · ከቢቨንት ወርዷል", "ቢቨንት " + business + "ን ከገበያ ቦታው አውርዶታል።" + why) |  · ከቢቨንት ወርዷል \| ቢቨንት  \| ን ከገበያ ቦታው አውርዶታል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:322 | backend message | business + " · ጥያቄ ተመልሷል", |  · ጥያቄ ተመልሷል |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:323 | backend message | "ቢቨንት " + business + " ለመዘርዘር ያቀረቡትን ጥያቄ መልሶታል።" + why) | ቢቨንት  \|  ለመዘርዘር ያቀረቡትን ጥያቄ መልሶታል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:340 | backend message | String when = date(from, lang) + "፣ " + time(from.toLocalTime(), lang); | ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:343 | backend message | business + " · የክፍያ መቀበያ መለያ", |  · የክፍያ መቀበያ መለያ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:344 | backend message | business + "፦ የክፍያ መቀበያ መለያው ወደ " + account + " ተቀይሯል። ክፍያ ወደዚህ መለያ መላክ የሚጀምረው ከ" + when | ፦ የክፍያ መቀበያ መለያው ወደ  \|  ተቀይሯል። ክፍያ ወደዚህ መለያ መላክ የሚጀምረው ከ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:345 | backend message | + " በኋላ ነው። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ ያሳውቁን።") |  በኋላ ነው። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ ያሳውቁን። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:364 | backend message | valid = am ? " እስከ " + date(z, lang) + " ድረስ ያገለግላል።" : " Valid until " + date(z, lang) + "."; |  እስከ  \|  ድረስ ያገለግላል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:371 | backend message | business + " · የስጦታ ካርድ", |  · የስጦታ ካርድ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:373 | backend message | ? "የ" + business + " የስጦታ ካርድ ተሰጥቶዎታል፦ " | የ \|  የስጦታ ካርድ ተሰጥቶዎታል፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:374 | backend message | : sender + " የ" + business + " የስጦታ ካርድ ልኮልዎታል፦ ") |  የ \|  የስጦታ ካርድ ልኮልዎታል፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:375 | backend message | + amount + "። ኮድ፦ " + code + "።" + quote + valid | ። ኮድ፦  \| ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:376 | backend message | + " ቀጠሮ ሲይዙ በክፍያ ላይ ይጠቀሙት፦ " + url) |  ቀጠሮ ሲይዙ በክፍያ ላይ ይጠቀሙት፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:398 | backend message | String when = date(start, lang) + (am ? "፣ " : ", ") + time(start.toLocalTime(), lang); | ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:406 | backend message | business + " · ተሰርዟል", |  · ተሰርዟል |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:407 | backend message | business + "፦ «" + title + "» (" + when + ") ተሰርዟል። ትኬቶችዎ (ትዕዛዝ " + order | ፦ « \| ) ተሰርዟል። ትኬቶችዎ (ትዕዛዝ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:408 | backend message | + ") ከዚህ በኋላ አያገለግሉም።" + (paid ? " " + amount + " ወደ እርስዎ ይመለሳል።" : "")) | ) ከዚህ በኋላ አያገለግሉም። \|  ወደ እርስዎ ይመለሳል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:417 | backend message | String was = date(before, lang) + (am ? "፣ " : ", ") + time(before.toLocalTime(), lang); | ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:426 | backend message | business + " · ተዛውሯል", |  · ተዛውሯል |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:427 | backend message | business + "፦ «" + title + "» ከ" + was + " ወደ " + when + " ተዛውሯል። ትኬቶችዎ (ትዕዛዝ " + order | ፦ « \| » ከ \|  ወደ  \|  ተዛውሯል። ትኬቶችዎ (ትዕዛዝ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:428 | backend message | + ") አሁንም ያገለግላሉ።" | ) አሁንም ያገለግላሉ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:429 | backend message | + (until == null ? "" : " መገኘት ካልቻሉ እስከ " + until + " ድረስ ገንዘብዎን መመለስ ይችላሉ።") |  መገኘት ካልቻሉ እስከ  \|  ድረስ ገንዘብዎን መመለስ ይችላሉ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:453 | backend message | String when = date(start, lang) + (am ? "፣ " : ", ") + time(start.toLocalTime(), lang); | ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:460 | backend message | ? "አስተማሪው " + instructor + "፣ ክፍሉ " + room + " ነው" | አስተማሪው  \| ፣ ክፍሉ  \|  ነው |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:463 | backend message | change = am ? "አስተማሪው " + instructor + " ነው" : "is taught by " + instructor; | አስተማሪው  \|  ነው |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:465 | backend message | change = am ? "ክፍሉ " + room + " ነው" : "is in " + room; | ክፍሉ  \|  ነው |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:469 | backend message | business + " · የክፍል ለውጥ", |  · የክፍል ለውጥ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:470 | backend message | business + "፦ «" + title + "» (" + when + ") " + change + "። ትኬትዎ አሁንም ያገለግላል። " + link) | ፦ « \| ። ትኬትዎ አሁንም ያገለግላል።  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:485 | backend message | business + " · ደረሰኝ " + number, |  · ደረሰኝ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:486 | backend message | business + "፦ ደረሰኝ " + number + "፣ " + amount + "። ለማየት ወይም ለማተም፦ " + link) | ፦ ደረሰኝ  \| ፣  \| ። ለማየት ወይም ለማተም፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:501 | backend message | ? new Message(business + " · ክፍያ ተልኳል", business + "፦ " + amount + " ወደ " + account + " ተልኳል።") |  · ክፍያ ተልኳል \| ፦  \|  ወደ  \|  ተልኳል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:505 | backend message | String why = note.isBlank() ? "" : (am ? " ምክንያት፦ " : " Reason: ") + note + (am ? "።" : "."); |  ምክንያት፦  \| ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:508 | backend message | business + " · ክፍያ አልተላከም", |  · ክፍያ አልተላከም |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:509 | backend message | business + "፦ ወደ " + account + " የተዘጋጀው የ" + amount | ፦ ወደ  \|  የተዘጋጀው የ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:510 | backend message | + " ክፍያ አልተላከም። ገንዘቡ በሒሳብዎ ውስጥ ነው፤ እንደገና ይሞከራል።" + why) |  ክፍያ አልተላከም። ገንዘቡ በሒሳብዎ ውስጥ ነው፤ እንደገና ይሞከራል። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:522 | backend message | return (am ? "ብር " : "Br ") + number; | ብር  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/Texts.java:526 | backend message | return place.isBlank() ? "" : " " + place + (am ? "።" : "."); | ። |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:30 | backend message | return Texts.date(at, lang) + (lang.equals("am") ? "፣ " : ", ") + Texts.time(at.toLocalTime(), lang); | ፣  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:63 | backend message | if (more > 0) serials += am ? " እና ሌሎች " + more : " and " + more + " more"; |  እና ሌሎች  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:67 | backend message | business + " · ትኬቶችዎ", |  · ትኬቶችዎ |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:68 | backend message | business + "፦ ወደ «" + title + "» (" + when + ") ትኬቶችዎ ዝግጁ ናቸው። ቁጥር፦ " + serials + "። ለመክፈት፦ " | ፦ ወደ « \| ) ትኬቶችዎ ዝግጁ ናቸው። ቁጥር፦  \| ። ለመክፈት፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:86 | backend message | named == null \|\| String.valueOf(named).isBlank() ? (am ? "አንድ ሰው" : "Someone") : String.valueOf(named); | አንድ ሰው |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:90 | backend message | from + " ትኬት ልኮልዎታል", |  ትኬት ልኮልዎታል |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:91 | backend message | business + "፦ " + from + " ወደ «" + title + "» (" + when + ") ትኬት ልኮልዎታል። እስከ " + until | ፦  \|  ወደ « \| ) ትኬት ልኮልዎታል። እስከ  |  |  |
| services/backend/src/main/java/com/beavent/backend/comms/internal/TicketTexts.java:92 | backend message | + " ድረስ ይቀበሉ፦ " + link) |  ድረስ ይቀበሉ፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/events/internal/BoxOfficeService.java:592 | backend message | ? "Beavent፦ ለ" + title + " የትኬት ኮዶችዎ፦ " + serials + "። ትዕዛዝ " + number + "። በበሩ ላይ ያሳዩ።" | Beavent፦ ለ \|  የትኬት ኮዶችዎ፦  \| ። ትዕዛዝ  \| ። በበሩ ላይ ያሳዩ። |  |  |
| services/backend/src/main/java/com/beavent/backend/identity/internal/Otps.java:138 | backend message | target, "am".equals(language) ? "የBeavent ማረጋገጫ ኮድ" : "Your Beavent code", message(code, language)); | የBeavent ማረጋገጫ ኮድ |  |  |
| services/backend/src/main/java/com/beavent/backend/identity/internal/Otps.java:181 | backend message | ? "የBeavent ማረጋገጫ ኮድዎ " + code + " ነው። ለማንም አያጋሩ።" | የBeavent ማረጋገጫ ኮድዎ  \|  ነው። ለማንም አያጋሩ። |  |  |
| services/backend/src/main/java/com/beavent/backend/marketing/internal/AutomationDefaults.java:16 | backend message | "am", "ሰላም `{name}`፣ ካለፈው ጉብኝትዎ ጥቂት ጊዜ አልፏል። እንደገና ለመያዝ ዝግጁ ነዎት?"); | ሰላም `{name}`፣ ካለፈው ጉብኝትዎ ጥቂት ጊዜ አልፏል። እንደገና ለመያዝ ዝግጁ ነዎት? |  |  |
| services/backend/src/main/java/com/beavent/backend/marketing/internal/AutomationDefaults.java:20 | backend message | "am", "ሰላም `{name}`፣ ናፍቀውናል! ተመልሰው ቀጣዩን ጉብኝትዎን ይያዙ።"); | ሰላም `{name}`፣ ናፍቀውናል! ተመልሰው ቀጣዩን ጉብኝትዎን ይያዙ። |  |  |
| services/backend/src/main/java/com/beavent/backend/marketing/internal/AutomationDefaults.java:24 | backend message | "am", "መልካም ልደት `{name}`! ከሁላችንም ዘንድ መልካም ቀን እንመኛለን።"); | መልካም ልደት `{name}`! ከሁላችንም ዘንድ መልካም ቀን እንመኛለን። |  |  |
| services/backend/src/main/java/com/beavent/backend/marketing/internal/Messages.java:36 | backend message | return personal(text, firstName) + " " + link + " " + (am ? "ለማቆም፦ " : "Stop: ") + stop; | ለማቆም፦  |  |  |
| services/backend/src/main/java/com/beavent/backend/marketing/internal/Messages.java:44 | backend message | + (am ? "ከ" + business + " ዜና እና ቅናሾችን መቀበል ለማቆም፦ " : "To stop news and offers from " + business + ": ") | ከ \|  ዜና እና ቅናሾችን መቀበል ለማቆም፦  |  |  |
| packages/venue/src/index.ts:212 | backend message | const sep = language === "am" ? "፣ " : ", "; | ፣  |  |  |
