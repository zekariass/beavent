package com.beavent.backend.payments.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code beavent.refunds.*}: when a refund the business starts needs a fresh one-time code (step-up; plan 9.2, docs/04 §8).
 *
 * @param stepUpThresholdMinor a refund of more than this (in minor units of ETB, the amount of the one refund being
 *     made, not the order's total) needs a fresh code; one at or below it does not (Br 5,000). A refund in any other
 *     currency always needs one.
 */
@ConfigurationProperties("beavent.refunds")
public record RefundProperties(@DefaultValue("500000") long stepUpThresholdMinor) {}
