package com.beavent.backend.files;

import java.net.URL;
import java.time.Instant;
import java.util.UUID;

/**
 * File access for other modules: signed URLs for staff review (audited by the caller) and public image URLs for
 * galleries and profiles.
 */
public interface FileAccess {

    record SignedUrl(URL url, Instant expiresAt) {}

    /**
     * A short-lived download URL for a processed (clean) file, regardless of organization.
     *
     * @throws com.beavent.backend.platform.ApiException NOT_FOUND / CONFLICT if missing or not processed
     */
    SignedUrl signedUrl(UUID fileId);

    /**
     * Like {@link #signedUrl(UUID)} with a lifetime of the caller's choosing (at most 15 minutes): a person's own file
     * they open from a link the app gives them (the download of their data).
     */
    SignedUrl signedUrl(UUID fileId, java.time.Duration ttl);

    /**
     * Stores a file the platform made for a person (the download of their data): private bucket, ready at once (it is
     * not an upload, so there is nothing to scan), owned by {@code ownerUserId}.
     *
     * @param purpose a file purpose such as {@code EXPORT}
     * @param retentionUntil when the file may be deleted, or {@code null}
     * @return the file's id
     */
    UUID storeGenerated(
            UUID ownerUserId,
            String purpose,
            String fileName,
            String contentType,
            byte[] content,
            Instant retentionUntil);

    /** Deletes a file: the stored object goes, the row is marked deleted. Deleting a deleted file changes nothing. */
    void delete(UUID fileId);

    /**
     * Deletes every file a person owns for themselves (avatar, downloads of their data), not organization files.
     *
     * @return files deleted
     */
    int deleteOwnedBy(UUID ownerUserId);

    /** A processed public image: its URL and smaller variants by name (w320, w960). */
    record PublicImage(UUID fileId, UUID orgId, String purpose, String url, java.util.Map<String, String> variants) {}

    /** The public image, if the file is a processed (clean) public file. */
    java.util.Optional<PublicImage> publicImage(UUID fileId);
}
