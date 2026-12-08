package com.beavent.backend.commerce;

import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * What "give back everything that is left" means for a sale whose module knows better than the lines do, implemented by
 * the module that sold it (the series pass of a class gives back only the dates still to come, plan 6.7). The module that
 * gives money back for sales (the business's refund, plan 5.1) asks every implementation about an order and applies the
 * answer; an order none of them owns is refunded by its lines as before.
 */
public interface RefundScope {

    /** {@code PASS_FUTURE_DATES_ONLY}: the lines of a series pass give back only the dates not yet started. */
    String PASS_FUTURE_DATES_ONLY = "PASS_FUTURE_DATES_ONLY";

    /**
     * What a refund of the whole of an order gives back.
     *
     * @param code why the amount is what it is (an open value; a client shows its own words for the ones it knows)
     * @param itemsLeft how many parts of the sale (dates) are still given back
     * @param itemsTotal how many parts the sale had
     * @param lineMinor the amount each order line gives back (a line missing from the map follows its balance)
     * @param itemLines the lines that carry the parts (the ticket line of a pass): asking for one of them is asking for
     *     the whole refund, and settles the parts
     */
    record Scope(String code, int itemsLeft, int itemsTotal, Map<UUID, Long> lineMinor, Set<UUID> itemLines) {
        public long totalMinor() {
            return lineMinor.values().stream().mapToLong(Long::longValue).sum();
        }
    }

    /** The scope of an order this module sold; empty for an order that is not its own. */
    Optional<Scope> scope(UUID orgId, UUID orderId, Instant now);

    /**
     * Records that the money of a whole refund of the order moved (the parts it paid for are settled, the tickets of them
     * are taken back). Safe to repeat: called again for the same order it finds nothing more to do.
     */
    void refunded(UUID orgId, UUID orderId, Instant now);
}
