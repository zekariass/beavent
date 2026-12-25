/**
 * Event vendors (docs/11): organizations with the {@code VENDOR} capability that cater, decorate, photograph or play
 * at a customer's event. A customer asks up to N vendors of one category for a quote, accepts one and pays its deposit
 * online through the existing order and payment flow; the other vendors are told. A vendor answers from an inbox,
 * keeps booked and closed days and is paid like any other seller.
 *
 * <p>Public API: {@link com.beavent.backend.vendors.VendorSweeps} and {@link com.beavent.backend.vendors.VendorOversight}
 * (what platform staff may do). Payments learn about paid vendor orders through
 * {@link com.beavent.backend.payments.PaymentFulfilment}.
 */
@org.springframework.modulith.ApplicationModule(displayName = "Vendors")
package com.beavent.backend.vendors;
