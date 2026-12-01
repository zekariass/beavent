/**
 * Events (plan Stage 6, step 6.1): an organizer writes an event (details in each language, category, cover, agenda and
 * other content), gives it a date and a place (its own location, a shared venue, or online), and publishes it. A new
 * organizer's first event is reviewed by platform staff before it goes live. Tickets and capacity (6.3), recurring
 * schedules (6.2), checkout (6.4) and the rest of Stage 6 build on this.
 *
 * <p>Public API: {@link com.beavent.backend.events.Events}.
 */
@org.springframework.modulith.ApplicationModule(displayName = "Events")
package com.beavent.backend.events;
