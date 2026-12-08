package com.beavent.backend.discovery;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * The places and events a person saved (the Saved tab, plan step 8.2). Only places and events that are listed on the
 * marketplace can be saved, and a saved place that is later taken off the marketplace, or an event that is over,
 * drops out of the list (a place comes back if it is listed again).
 */
public interface Saved {

    record Entry(Instant savedAt, Search.Item place) {}

    /** A saved event; {@code event} is a search row of kind {@code EVENT}. */
    record EventEntry(Instant savedAt, Search.Item event) {}

    /** The person's saved places, newest first. */
    List<Entry> list(UUID userId, Instant now);

    /** The person's saved events that are still on sale or to come, newest saved first. */
    List<EventEntry> events(UUID userId, Instant now);

    /** Saves a listed place; saving it again changes nothing. {@code NOT_FOUND} when it is not on the marketplace. */
    void save(UUID userId, UUID locationId);

    /** Takes a place off the list; nothing happens when it was not saved. */
    void unsave(UUID userId, UUID locationId);

    /** Saves a listed event; saving it again changes nothing. {@code NOT_FOUND} when it is not on the marketplace. */
    void saveEvent(UUID userId, UUID eventId);

    /** Takes an event off the list; nothing happens when it was not saved. */
    void unsaveEvent(UUID userId, UUID eventId);
}
