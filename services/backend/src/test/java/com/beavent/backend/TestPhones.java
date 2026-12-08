package com.beavent.backend;

import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Mobile numbers for tests. A person is identified by their number, so two tests that draw the same one share an
 * account (and the per-number code limits). Drawing at random out of the 100 million numbers of the range collides now
 * and then in a run that creates a few thousand people (the birthday problem: about one run in forty at 3,000), so
 * this hands out a different number on every call for the whole run, starting from a random point so a later run
 * against the same database does not begin where the last one ended.
 */
public final class TestPhones {

    private static final long RANGE = 100_000_000L;

    private static final AtomicLong NEXT =
            new AtomicLong(ThreadLocalRandom.current().nextLong(RANGE));

    private TestPhones() {}

    /** An Ethiopian mobile number ({@code +2519xxxxxxxx}) that no earlier call in this JVM returned. */
    public static String next() {
        return "+2519" + String.format("%08d", NEXT.getAndIncrement() % RANGE);
    }
}
