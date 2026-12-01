package com.beavent.backend.payments.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code beavent.recovery.*}: what the platform risks when it funds a seller's refunds (plan 5.3, docs/04 §8). An
 * organization's own risk profile ({@code trust.risk_profiles.max_outstanding_receivable_minor}) overrides the cap.
 *
 * @param defaultExposureCapMinor most a seller may owe for refunds the platform paid for them, in minor units, when their
 *     risk profile sets no limit (Br 50,000)
 * @param floatMinimumMinor the refund float at a provider account is low when it holds less than this after the refunds
 *     already promised
 */
@ConfigurationProperties("beavent.recovery")
public record RecoveryProperties(
        @DefaultValue("5000000") long defaultExposureCapMinor,
        @DefaultValue("0") long floatMinimumMinor) {}
