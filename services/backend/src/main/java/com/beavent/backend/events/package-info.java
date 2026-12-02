/**
 * Events (plan Stage 6, step 6.1): an organizer writes an event (details in each language, category, cover, agenda and
 * other content), gives it a date and a place (its own location, a shared venue, or online), and publishes it. A new
 * organizer's first event is reviewed by platform staff before it goes live. Tickets and capacity (6.3), recurring
 * schedules (6.2), checkout (6.4) and the rest of Stage 6 build on this.
 *
 * <p>Public API: {@link com.beavent.backend.events.Events} (authoring), {@link com.beavent.backend.events.EventPages} (the event page), {@link com.beavent.backend.events.Tickets} (ticket types, capacity, holds), {@link com.beavent.backend.events.Checkout} (buying), {@link com.beavent.backend.events.TicketCredentials} (the tickets an order makes: QR text, serial, voiding), {@link com.beavent.backend.events.TicketTransfers} (giving a ticket to someone else, with a new QR), {@link com.beavent.backend.events.Doors} (scanner devices and door staff) and {@link com.beavent.backend.events.Scanning} (the offline manifest and scans).
 */
@org.springframework.modulith.ApplicationModule(displayName = "Events")
package com.beavent.backend.events;
