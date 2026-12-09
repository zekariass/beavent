package com.beavent.backend.discovery.internal;

import com.beavent.backend.discovery.Saved;
import com.beavent.backend.discovery.Search;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/** Saved places and events, kept in {@code discovery.saved_items}. Every query names the person, so one cannot see another's. */
@Component
class SavedService implements Saved {

    private final DSLContext system;
    private final Search search;

    SavedService(@SystemDb DSLContext system, Search search) {
        this.system = system;
        this.search = search;
    }

    /** The person's saved listings of one kind, newest first, as search rows with the time they were saved. */
    private Map<Search.Item, Instant> saved(UUID userId, String kind, Instant now) {
        List<Record> rows = system.resultQuery(
                        "SELECT s.listing_id, s.created_at FROM discovery.saved_items s"
                                + " JOIN discovery.listings l ON l.id = s.listing_id"
                                + " WHERE s.user_id = ? AND l.kind = ? ORDER BY s.created_at DESC, s.id DESC",
                        userId,
                        kind)
                .fetch();
        List<UUID> ids = new ArrayList<>();
        Map<UUID, Instant> savedAt = new java.util.HashMap<>();
        for (Record row : rows) {
            UUID id = row.get("listing_id", UUID.class);
            ids.add(id);
            savedAt.put(id, row.get("created_at", OffsetDateTime.class).toInstant());
        }
        Map<Search.Item, Instant> out = new java.util.LinkedHashMap<>();
        for (Search.Item item : search.items(ids, now)) {
            out.put(item, savedAt.get(item.id()));
        }
        return out;
    }

    @Override
    public List<Entry> list(UUID userId, Instant now) {
        List<Entry> out = new ArrayList<>();
        saved(userId, "LOCATION", now).forEach((item, at) -> out.add(new Entry(at, item)));
        return out;
    }

    @Override
    public List<EventEntry> events(UUID userId, Instant now) {
        List<EventEntry> out = new ArrayList<>();
        saved(userId, "EVENT", now).forEach((item, at) -> out.add(new EventEntry(at, item)));
        return out;
    }

    @Override
    public void save(UUID userId, UUID locationId) {
        UUID listing = system.resultQuery(
                        "SELECT id FROM discovery.listings WHERE location_id = ? AND is_listed", locationId)
                .fetchOne(0, UUID.class);
        if (listing == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "This place is not on Beavent.");
        }
        system.execute(
                "INSERT INTO discovery.saved_items (user_id, listing_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                userId,
                listing);
    }

    @Override
    public void unsave(UUID userId, UUID locationId) {
        system.execute(
                "DELETE FROM discovery.saved_items WHERE user_id = ?"
                        + " AND listing_id IN (SELECT id FROM discovery.listings WHERE location_id = ?)",
                userId,
                locationId);
    }

    @Override
    public void saveEvent(UUID userId, UUID eventId) {
        UUID listing = system.resultQuery("SELECT id FROM discovery.listings WHERE event_id = ? AND is_listed", eventId)
                .fetchOne(0, UUID.class);
        if (listing == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "This event is not on Beavent.");
        }
        system.execute(
                "INSERT INTO discovery.saved_items (user_id, listing_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                userId,
                listing);
    }

    @Override
    public void unsaveEvent(UUID userId, UUID eventId) {
        system.execute(
                "DELETE FROM discovery.saved_items WHERE user_id = ?"
                        + " AND listing_id IN (SELECT id FROM discovery.listings WHERE event_id = ?)",
                userId,
                eventId);
    }
}
