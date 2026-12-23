/**
 * Admin console backend (plan step 0.10): staff-only API under {@code /v1/admin}. Access needs an admin-console
 * token (phone/email code or Google) and an active staff role; sensitive actions need a fresh code (step-up); permissions are scoped to markets. Runs on the system
 * role (cross-organization) and filters by the staff member's markets itself; every change carries a reason and is
 * audited. Staff roles themselves are managed here too (super admin only). One public endpoint,
 * {@code GET /v1/public/support}, serves a market's support contacts to the Help screens.
 */
@org.springframework.modulith.ApplicationModule(displayName = "Admin console")
package com.beavent.backend.admin;
