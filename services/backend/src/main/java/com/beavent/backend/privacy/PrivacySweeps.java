package com.beavent.backend.privacy;

import java.time.Instant;

/** The time-driven steps of privacy requests (run every minute by the module's worker; tests call them directly). */
public interface PrivacySweeps {

    /**
     * Builds the downloads that were asked for and are due (a failed try waits, then tries again; after the last try
     * the request is marked failed for staff to retry).
     *
     * @return downloads made ready
     */
    int buildExports(Instant now);

    /**
     * Deletes the files of downloads past their time.
     *
     * @return downloads expired
     */
    int expireExports(Instant now);

    /**
     * Carries out deletions whose grace period is over: postponed while something is still open, otherwise the
     * account is closed and the personal data erased (financial records kept, anonymised).
     *
     * @return accounts erased
     */
    int runErasures(Instant now);
}
