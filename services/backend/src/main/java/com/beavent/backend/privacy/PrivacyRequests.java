package com.beavent.backend.privacy;

import java.util.UUID;

/** What staff do with privacy requests (the admin module decides who may and lists them). */
public interface PrivacyRequests {

    /**
     * Tries a failed request again: a download is queued again, a deletion is due again now (still postponed if
     * something is open). Audited with the staff member and the reason.
     *
     * @throws com.beavent.backend.platform.ApiException NOT_FOUND, or CONFLICT when the request has not failed
     */
    void retry(UUID requestId, UUID actorUserId, String reason);
}
