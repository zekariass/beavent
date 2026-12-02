package com.beavent.backend;

import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Client addresses for tests. The API limits many calls per address and per minute, and every request of a test run comes
 * from the same machine, so a test that needs its own counters sends from its own address. Picking one at random out of a
 * few hundred made two busy tests share a counter now and then (a 429 in an unrelated test); this hands out a different
 * address on every call for the whole run, starting from a random point so a later run against the same Redis does not
 * begin where the last one ended.
 */
public final class TestAddresses {

    private static final AtomicInteger NEXT =
            new AtomicInteger(ThreadLocalRandom.current().nextInt(0, 1 << 20));

    private TestAddresses() {}

    /** A private-range IPv4 address (10.x.y.z) that no earlier call in this JVM returned. */
    public static String next() {
        int n = NEXT.getAndIncrement() & 0xFFFFFF;
        return "10." + ((n >> 16) & 0xFF) + "." + ((n >> 8) & 0xFF) + "." + Math.max(1, n & 0xFF);
    }
}
