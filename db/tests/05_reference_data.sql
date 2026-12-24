-- Reference data in both languages: every category, bank and public holiday has an English and an Amharic name, so the
-- apps never show English words on an Amharic screen. The category table also refuses a new row without both names.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v text;
BEGIN
  SELECT string_agg(kind || '.' || code, ', ') INTO v FROM ref.categories
   WHERE coalesce(name_i18n ->> 'en', '') = '' OR coalesce(name_i18n ->> 'am', '') = '';
  IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL [categories without an English and an Amharic name]: %', v; END IF;

  SELECT string_agg(country_code || '.' || code, ', ') INTO v FROM ref.banks
   WHERE coalesce(name_i18n ->> 'en', '') = '' OR coalesce(name_i18n ->> 'am', '') = '';
  IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL [banks without an English and an Amharic name]: %', v; END IF;

  SELECT string_agg(country_code || '.' || holiday_date, ', ') INTO v FROM ref.public_holidays
   WHERE country_code = 'ET' AND (coalesce(name_i18n ->> 'en', '') = '' OR coalesce(name_i18n ->> 'am', '') = '');
  IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL [Ethiopian holidays without an English and an Amharic name]: %', v; END IF;

  SELECT string_agg(country_code || '.' || path::text, ', ') INTO v FROM ref.administrative_areas
   WHERE country_code = 'ET' AND (coalesce(name_i18n ->> 'en', '') = '' OR coalesce(name_i18n ->> 'am', '') = '');
  IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL [Ethiopian areas without an English and an Amharic name]: %', v; END IF;

  BEGIN
    INSERT INTO ref.categories (kind, vertical, code, name_i18n, sort_order)
    VALUES ('PRODUCT', 'RETAIL', 'TEST_ENGLISH_ONLY', '{"en":"English only"}', 99);
    RAISE EXCEPTION 'FAIL [a category with an English name only was accepted]';
  EXCEPTION WHEN check_violation THEN
    NULL;  -- expected
  END;
END $$;

ROLLBACK;
