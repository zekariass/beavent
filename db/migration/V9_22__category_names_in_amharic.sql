-- 9.22: Amharic names for the categories that were seeded with an English name only (V1_21), so the apps no longer show
-- English words in the middle of an Amharic screen. Only a missing `am` is filled in: a name already set stays as it is.
-- The check at the end keeps new categories honest: every category has an English and an Amharic name.
UPDATE ref.categories c
   SET name_i18n = c.name_i18n || jsonb_build_object('am', v.am)
  FROM (VALUES
    ('BUSINESS','AESTHETIC_CLINIC','የውበት ክሊኒክ'),
    ('BUSINESS','DENTAL','የጥርስ ሕክምና'),
    ('BUSINESS','YOGA_STUDIO','ዮጋ እና ፒላቲስ'),
    ('SERVICE','BROWS_LASHES','ቅንድብ እና ሽፋሽፍት'),
    ('SERVICE','SKIN','የፊት እና የቆዳ እንክብካቤ'),
    ('SERVICE','HAIR_REMOVAL','ፀጉር ማስወገድ'),
    ('SERVICE','BODY','የሰውነት እንክብካቤ'),
    ('SERVICE','PERSONAL_TRAINING','የግል አሰልጣኝ'),
    ('EVENT','NIGHTLIFE','የምሽት መዝናኛ'),
    ('EVENT','BUSINESS','ንግድ እና ሙያ'),
    ('EVENT','TECH','ቴክኖሎጂ'),
    ('EVENT','FOOD_DRINK','ምግብ እና መጠጥ'),
    ('EVENT','RELIGIOUS','ሃይማኖት እና መንፈሳዊነት'),
    ('EVENT','COMMUNITY','ማኅበረሰብ እና ባህል'),
    ('EVENT','SPORTS','ስፖርት እና የአካል ብቃት'),
    ('EVENT','EDUCATION','ትምህርት እና ወርክሾፖች'),
    ('EVENT','WELLNESS_RETREAT','ጤና እና ዕረፍት'),
    ('EVENT','FASHION_BEAUTY','ፋሽን እና ውበት'),
    ('EVENT','CHARITY','በጎ አድራጎት'),
    ('EVENT','TOURS','ጉብኝቶች እና ልምዶች'),
    ('PRODUCT','HAIR_CARE','የፀጉር እንክብካቤ'),
    ('PRODUCT','SKIN_CARE','የቆዳ እንክብካቤ'),
    ('PRODUCT','NAIL_CARE','የጥፍር እንክብካቤ'),
    ('PRODUCT','MERCHANDISE','ሸቀጦች')
  ) AS v(kind, code, am)
 WHERE c.kind = v.kind AND c.code = v.code AND NOT (c.name_i18n ? 'am');

ALTER TABLE ref.categories
  ADD CONSTRAINT categories_name_languages_check
  CHECK (coalesce(name_i18n ->> 'en', '') <> '' AND coalesce(name_i18n ->> 'am', '') <> '');
