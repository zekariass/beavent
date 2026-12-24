/**
 * Privacy rights of a person (B6, docs/security/data-protection.md): a download of their data, built in the background
 * and offered as a short-lived signed link; the deletion of their account after a grace period, refused or postponed
 * while something is still open; a pause of the account. Requests are kept in {@code platform.data_subject_requests};
 * what is erased and what is kept is {@code RetentionPolicy}. Runs on the system role; the account itself is closed
 * through {@link com.beavent.backend.identity.AccountControl}.
 *
 * <p>Public API: {@link com.beavent.backend.privacy.PrivacyRequests} (the staff view in the admin console) and
 * {@link com.beavent.backend.privacy.PrivacySweeps} (the time-driven steps, run by the module's worker; tests call them
 * directly).
 */
@org.springframework.modulith.ApplicationModule(displayName = "Privacy")
package com.beavent.backend.privacy;
