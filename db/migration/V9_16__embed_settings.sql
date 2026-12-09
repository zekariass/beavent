-- =============================================================================
-- 8.6: per-business settings of the embeddable booking widget (`/embed/book/{business}/{location}`).
--
--   * `allowed_origins` is the ONLY source of the widget page's `frame-ancestors`: a page may be framed by exactly these
--     origins and by nobody else. The default (empty) means embedding is denied. The application stores normalised
--     origins only (scheme + host + optional port; https, plus http://localhost for testing when configured); no
--     wildcards, no paths.
--   * `language` and `color_mode` are the defaults the copy-paste snippet and the widget use (tokens only: there are no
--     custom brand colours). NULL language = the business's own default language.
--   * One row per business; written from the console (permission org.settings.manage), read by the public widget page
--     (system role) to build the response header.
-- =============================================================================
CREATE TABLE tenant.embed_settings (
  org_id          uuid PRIMARY KEY REFERENCES tenant.organizations(id),
  allowed_origins text[] NOT NULL DEFAULT '{}' CHECK (cardinality(allowed_origins) <= 10),
  language        text CHECK (language IN ('am','en')),
  color_mode      text NOT NULL DEFAULT 'AUTO' CHECK (color_mode IN ('AUTO','LIGHT','DARK')),
  updated_by      uuid REFERENCES iam.users(id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE tenant.embed_settings IS
  'Embeddable booking widget settings of a business: the origins allowed to frame it (default none), language and colour mode.';

CREATE TRIGGER touch_updated_at BEFORE UPDATE ON tenant.embed_settings
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
SELECT platform.apply_tenant_rls('tenant.embed_settings'::regclass);
GRANT SELECT, INSERT, UPDATE ON tenant.embed_settings TO beavent_app;
GRANT ALL ON tenant.embed_settings TO beavent_system;
