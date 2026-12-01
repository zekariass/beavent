package com.beavent.backend.payments.internal;

import com.beavent.backend.platform.SystemDb;
import java.util.Map;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * For tests that start the application with Chapa as the provider: the database is shared with the tests that run with
 * ArifPay, and starting up points the platform's routes at the active provider. {@link #backToArifPay} points them back.
 */
@Component
public class ProviderSwitch {

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final ActiveProvider providers;

    private final SellerAccounts sellers;

    ProviderSwitch(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            ActiveProvider providers,
            SellerAccounts sellers) {
        this.system = system;
        this.transactions = transactions;
        this.providers = providers;
        this.sellers = sellers;
    }

    /** The seller's subaccount at the provider, created from their verified payout account when it is not there yet. */
    public String subAccountOf(java.util.UUID orgId) {
        return sellers.ensureSubAccount(orgId);
    }

    public void backToArifPay() {
        new ProviderAccounts(
                        system,
                        transactions,
                        new ActiveProvider(
                                providers.byCode("ARIFPAY").orElseThrow(), Map.of(), providers.environment()))
                .register();
    }
}
