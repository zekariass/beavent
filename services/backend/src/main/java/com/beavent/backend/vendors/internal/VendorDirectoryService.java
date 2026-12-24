package com.beavent.backend.vendors.internal;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.internal.VendorBodies.Card;
import com.beavent.backend.vendors.internal.VendorBodies.CardPage;
import com.beavent.backend.vendors.internal.VendorBodies.Category;
import com.beavent.backend.vendors.internal.VendorBodies.Detail;
import com.beavent.backend.vendors.internal.VendorBodies.GalleryItem;
import com.beavent.backend.vendors.internal.VendorBodies.Money;
import com.beavent.backend.vendors.internal.VendorBodies.PageInfo;
import com.beavent.backend.vendors.internal.VendorBodies.Review;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/**
 * What the public sees of vendors (docs/11 §1): listed organizations with the {@code VENDOR} capability on, an active
 * profile and the category asked for. Read with the system role; nothing here is private.
 */
@Component
public class VendorDirectoryService {

    /** A vendor customers can find and ask: listed, active, capability on, profile active. */
    static final String VISIBLE = """
            p.status = 'ACTIVE' AND o.status IN ('ACTIVE','ONBOARDING') AND o.marketplace_status = 'LISTED'
            AND l.status = 'ACTIVE'
            AND EXISTS (SELECT 1 FROM tenant.organization_capabilities c
                         WHERE c.org_id = o.id AND c.capability = 'VENDOR' AND c.status = 'ENABLED')
            """;

    private static final String BASE = """
            SELECT o.id, o.slug::text AS slug, o.display_name, o.description_i18n, o.logo_file_id, o.cover_file_id,
                   o.cover_alt_text_i18n,
                   o.contact_phone, l.phone AS location_phone, l.timezone, l.currency_code,
                   aa.name AS area, pl.landmark, p.min_guests, p.max_guests, p.deposit_percent, p.free_cancel_days,
                   (SELECT avg(r.rating)::float8 FROM discovery.reviews r
                     WHERE r.org_id = o.id AND r.vendor_booking_id IS NOT NULL AND r.status = 'PUBLISHED') AS rating,
                   (SELECT count(*)::int FROM discovery.reviews r
                     WHERE r.org_id = o.id AND r.vendor_booking_id IS NOT NULL AND r.status = 'PUBLISHED') AS review_count,
                   (SELECT (avg(extract(epoch FROM (d.quoted_at - d.created_at))) / 60)::int FROM vendors.leads d
                     WHERE d.org_id = o.id AND d.quoted_at > now() - interval '90 days'
                    HAVING count(*) >= 3) AS reply_minutes,
                   fp.price_minor AS from_price, fp.pricing AS from_pricing, fp.currency_code AS from_currency
              FROM vendors.profiles p
              JOIN tenant.organizations o ON o.id = p.org_id
              JOIN tenant.locations l ON l.id = p.location_id
              JOIN tenant.places pl ON pl.id = l.place_id
              LEFT JOIN ref.administrative_areas aa ON aa.id = pl.admin_area_id
              LEFT JOIN LATERAL (SELECT k.price_minor, k.pricing, k.currency_code FROM vendors.packages k
                                  WHERE k.org_id = p.org_id AND k.status = 'ACTIVE'
                                    AND (?::uuid IS NULL OR k.category_id = ?::uuid)
                                  ORDER BY k.price_minor LIMIT 1) fp ON true
            """;

    /** The day has room: not closed, fewer bookings than the vendor takes. */
    static final String DAY_OPEN = """
            NOT EXISTS (SELECT 1 FROM vendors.closed_days cd WHERE cd.org_id = p.org_id AND cd.day = ?::date)
            AND (SELECT count(*) FROM vendors.bookings b
                  WHERE b.org_id = p.org_id AND b.event_on = ?::date
                    AND (b.status IN ('CONFIRMED','COMPLETED') OR (b.status = 'HELD' AND b.hold_expires_at > now())))
                < p.events_per_day
            """;

    private final DSLContext system;
    private final VendorReads reads;
    private final VendorSetupService setup;

    VendorDirectoryService(@SystemDb DSLContext system, VendorReads reads, VendorSetupService setup) {
        this.system = system;
        this.reads = reads;
        this.setup = setup;
    }

    public List<Category> categories() {
        return reads.vendorCategories();
    }

    public CardPage search(String categoryCode, LocalDate date, Integer guests, UUID areaId, String cursor, int limit) {
        Category category = reads.vendorCategory(categoryCode);
        int offset = 0;
        if (cursor != null) {
            try {
                offset = Integer.parseInt(Cursors.decode(cursor, 1).getFirst());
            } catch (NumberFormatException e) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Invalid cursor.");
            }
        }
        List<Object> binds = new ArrayList<>(List.of(category.id(), category.id()));
        StringBuilder sql = new StringBuilder(BASE).append(" WHERE ").append(VISIBLE);
        sql.append(" AND EXISTS (SELECT 1 FROM vendors.profile_categories pc WHERE pc.org_id = p.org_id"
                + " AND pc.category_id = ?::uuid)");
        binds.add(category.id());
        if (guests != null) {
            sql.append(
                    " AND (p.min_guests IS NULL OR p.min_guests <= ?) AND (p.max_guests IS NULL OR p.max_guests >= ?)");
            binds.add(guests);
            binds.add(guests);
        }
        if (areaId != null) {
            sql.append("""
                     AND (NOT EXISTS (SELECT 1 FROM tenant.service_areas sa WHERE sa.location_id = p.location_id AND sa.is_active)
                          OR EXISTS (SELECT 1 FROM tenant.service_areas sa
                                       JOIN ref.administrative_areas sx ON sx.id = sa.admin_area_id
                                       JOIN ref.administrative_areas want ON want.id = ?::uuid
                                      WHERE sa.location_id = p.location_id AND sa.is_active
                                        AND (sx.path @> want.path OR want.path @> sx.path)))
                    """);
            binds.add(areaId);
        }
        if (date != null) {
            sql.append(" AND ").append(DAY_OPEN);
            binds.add(date);
            binds.add(date);
        }
        sql.append(" ORDER BY rating DESC NULLS LAST, review_count DESC, o.display_name, o.id OFFSET ? LIMIT ?");
        binds.add(offset);
        binds.add(limit + 1);
        List<Record> rows = system.resultQuery(sql.toString(), binds.toArray()).fetch();
        boolean more = rows.size() > limit;
        List<Card> items = new ArrayList<>();
        for (Record r : more ? rows.subList(0, limit) : rows) {
            items.add(card(r, date == null ? null : Boolean.TRUE));
        }
        return new CardPage(items, new PageInfo(more ? Cursors.encode(String.valueOf(offset + limit)) : null));
    }

    private Card card(Record r, Boolean available) {
        UUID orgId = r.get("id", UUID.class);
        return new Card(
                orgId,
                r.get("slug", String.class),
                r.get("display_name", String.class),
                reads.textOrNull(r.get("description_i18n", JSONB.class)),
                reads.categoriesOf(orgId),
                reads.image(r.get("logo_file_id", UUID.class)),
                reads.image(r.get("cover_file_id", UUID.class)),
                r.get("cover_file_id") == null ? null : reads.textOrNull(r.get("cover_alt_text_i18n", JSONB.class)),
                r.get("area", String.class),
                r.get("landmark", String.class),
                round(r.get("rating", Double.class)),
                r.get("review_count", Integer.class),
                fromPrice(r),
                r.get("from_pricing", String.class),
                available,
                r.get("reply_minutes", Integer.class));
    }

    private static Double round(Double rating) {
        return rating == null ? null : Math.round(rating * 10) / 10.0;
    }

    private static Money fromPrice(Record r) {
        Long price = r.get("from_price", Long.class);
        return price == null
                ? null
                : new Money(price, r.get("from_currency", String.class).trim());
    }

    /** Whether a visible vendor can take an event on the day (not closed, not full). */
    boolean dayOpen(UUID orgId, LocalDate date) {
        return system.fetchExists(system.selectOne()
                .from("vendors.profiles p")
                .where("p.org_id = ?::uuid AND " + DAY_OPEN, orgId, date, date));
    }

    public Detail detail(UUID vendorId, LocalDate date, Instant now) {
        Record r = system.resultQuery(BASE + " WHERE " + VISIBLE + " AND o.id = ?::uuid", null, null, vendorId)
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such vendor.");
        Card card = card(r, date == null ? null : dayOpen(vendorId, date));
        List<GalleryItem> gallery = system.resultQuery("""
                        SELECT g.file_id, g.alt_text_i18n FROM catalog.gallery_items g
                          JOIN vendors.profiles p ON p.org_id = g.org_id
                         WHERE g.org_id = ? AND (g.location_id IS NULL OR g.location_id = p.location_id)
                           AND g.service_id IS NULL AND g.product_id IS NULL AND g.staff_id IS NULL AND g.event_id IS NULL
                         ORDER BY g.sort_order, g.created_at LIMIT 12
                        """, vendorId).fetch().stream()
                .map(g -> {
                    String url = reads.image(g.get("file_id", UUID.class));
                    return url == null
                            ? null
                            : new GalleryItem(url, reads.textOrNull(g.get("alt_text_i18n", JSONB.class)));
                })
                .filter(java.util.Objects::nonNull)
                .toList();
        List<Review> reviews = system.resultQuery("""
                        SELECT r.id, r.rating, r.body, r.author_user_id, r.created_at,
                               (u.paused_at IS NOT NULL) AS author_paused
                          FROM discovery.reviews r LEFT JOIN iam.users u ON u.id = r.author_user_id
                         WHERE r.org_id = ? AND r.vendor_booking_id IS NOT NULL AND r.status = 'PUBLISHED'
                         ORDER BY r.created_at DESC LIMIT 10
                        """, vendorId).fetch().stream()
                .map(v -> new Review(
                        v.get("id", UUID.class),
                        v.get("rating", Integer.class),
                        v.get("body", String.class),
                        // A paused account's name is not shown (docs/security/data-protection.md).
                        Boolean.TRUE.equals(v.get("author_paused", Boolean.class))
                                ? ""
                                : reads.givenName(v.get("author_user_id", UUID.class)),
                        v.get("created_at", java.time.OffsetDateTime.class).toInstant()))
                .toList();
        String phone = r.get("location_phone", String.class) != null
                ? r.get("location_phone", String.class)
                : r.get("contact_phone", String.class);
        return new Detail(
                vendorId,
                card.slug(),
                card.name(),
                card.description(),
                card.categories(),
                card.logoUrl(),
                card.coverUrl(),
                card.coverAltText(),
                card.area(),
                card.landmark(),
                phone,
                card.rating(),
                card.reviewCount(),
                r.get("min_guests", Integer.class),
                r.get("max_guests", Integer.class),
                r.get("deposit_percent", Integer.class),
                r.get("free_cancel_days", Integer.class),
                card.typicalReplyMinutes(),
                r.get("timezone", String.class),
                r.get("currency_code", String.class).trim(),
                card.fromPrice(),
                card.fromPricing(),
                card.available(),
                setup.packages(vendorId, true),
                gallery,
                reviews);
    }
}
