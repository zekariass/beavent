package com.beavent.backend.vendors;

import java.time.Instant;

/** The time-driven steps of vendor bookings (run every minute by the module's worker; tests call them directly). */
public interface VendorSweeps {

    /**
     * Releases days held for deposits that were not paid in time: the booking and its order expire, the payment is
     * stopped and the request is open again.
     *
     * @return how many holds were released
     */
    int expireHolds(Instant now);

    /**
     * Completes confirmed bookings whose event day has ended: a rest nobody recorded counts as settled directly with
     * the vendor, the order is completed and Beavent's fee on the rest is charged to the vendor.
     *
     * @return how many bookings were completed
     */
    int completeEnded(Instant now);

    /**
     * Closes quotes past their validity and requests whose event day has passed without a booking.
     *
     * @return how many quotes and requests were closed
     */
    int expireStale(Instant now);
}
