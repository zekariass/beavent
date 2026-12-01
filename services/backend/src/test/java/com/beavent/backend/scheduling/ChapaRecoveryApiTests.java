package com.beavent.backend.scheduling;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ledger.Ledger.Account;
import com.beavent.backend.ledger.Ledger.Code;
import com.beavent.backend.ledger.Ledger.Links;
import com.beavent.backend.ledger.Ledger.Posting;
import com.beavent.backend.ledger.Postings;
import com.beavent.backend.payments.FakeChapa;
import com.beavent.backend.payments.Recoveries;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.payments.SellerFinance;
import com.beavent.backend.payments.internal.ProviderSwitch;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Plan 5.3, Chapa mode end to end (the application runs with Chapa as the provider, against Chapa in-process): the
 * seller is paid by the provider, so a refund is paid from the platform's balance and the seller owes it; their next
 * payments carry a capped part of it in the split until it is paid; a seller who owes too much is not lent more; the
 * refund float is watched; and an invoice is paid by a transfer finance records. The books stay balanced throughout.
 */
@TestPropertySource(properties = "beavent.payments.provider=CHAPA")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ChapaRecoveryApiTests extends PayoutTestSupport {

    @TestConfiguration(proxyBeanMethods = false)
    static class ChapaInProcess {
        @Bean(destroyMethod = "close")
        FakeChapa fakeChapa() {
            return new FakeChapa();
        }

        @Bean
        DynamicPropertyRegistrar chapaProperties(FakeChapa chapa) {
            return registry -> {
                registry.add("beavent.payments.chapa.base-url", chapa::url);
                registry.add("beavent.payments.chapa.secret-key", () -> FakeChapa.KEY);
            };
        }
    }

    @Autowired
    FakeChapa chapa;

    @Autowired
    Recoveries recoveries;

    @Autowired
    Refunds refunds;

    @Autowired
    SellerFinance finance;

    @Autowired
    ProviderSwitch providerSwitch;

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    @AfterAll
    void arifPayIsTheProviderAgain() {
        providerSwitch.backToArifPay();
    }

    private Shop chapaShop() throws Exception {
        Shop shop = shop(true);
        // The account number is sealed for real: the subaccount is created from it.
        system.execute(
                "update payments.payout_accounts set details_secret_ref = ? where org_id = ?::uuid",
                box.seal("1000123456789"),
                shop.salon().id());
        assertThat(providerSwitch.subAccountOf(shop.salon().id()))
                .as("the seller's subaccount at Chapa")
                .isNotNull();
        return shop;
    }

    /** A customer books, pays the Br 100 deposit at Chapa's page, and the booking is confirmed. */
    private Paid payAtChapa(Shop shop, int daysAhead) throws Exception {
        Paid unpaid = bookUnpaid(shop, daysAhead);
        String id = unpaid.appointmentId();
        String reference = call(
                        post("/v1/me/appointments/" + id + "/payment"), Map.of("language", "en"), unpaid.token())
                .text("attemptId");
        chapa.pay(reference);
        Call checked = call(post("/v1/me/appointments/" + id + "/payment/check"), null, unpaid.token());
        assertThat(checked.text("status")).isEqualTo("CONFIRMED");
        return new Paid(id, reference, unpaid.token(), unpaid.phone());
    }

    private String orderOf(Paid paid) {
        return system.fetchValue(
                        "select order_id from scheduling.appointments where id = ?::uuid", paid.appointmentId())
                .toString();
    }

    private Call giveBack(Shop shop, String order, long amountMinor) throws Exception {
        return callInvalid(
                post(shop.salon().path("/orders/" + order + "/refunds")),
                Map.of("amountMinor", amountMinor, "reason", "GOODWILL", "note", "The visit was called off"),
                shop.salon().owner().token());
    }

    private long refundsOwed(Shop shop) {
        return ledger.balance(
                Account.seller(Code.SELLER_RECEIVABLE, shop.salon().id()), "ETB");
    }

    /** Chapa has been told, has paid, and the next look at it settles the refund. */
    private void chapaPaysTheRefunds() {
        refunds.processApiRefunds(Instant.now()); // start the ones approved
        chapa.finishRefunds();
        refunds.processApiRefunds(Instant.now()); // see them done
    }

    @Test
    void aRefundTheSellerOwesIsRecoveredFromTheNextPaymentsWithinTheCapThenByInvoiceAndTheBooksBalance()
            throws Exception {
        Shop shop = chapaShop();
        UUID org = shop.salon().id();
        UUID staff = reviewer();

        // A deposit of Br 100 is paid at Chapa: the seller gets Br 88.50 at their bank, the platform keeps Br 11.50.
        Paid first = payAtChapa(shop, 3);
        assertThat(chapa.payment(first.attemptId()).platformKeepsMinor()).isEqualTo(1_150);
        assertThat(chapa.payment(first.attemptId()).subAccount).isNotBlank();
        assertThat(refundsOwed(shop)).isZero();

        // The business gives all of it back. Chapa pays the customer from the platform's balance: the seller owes it.
        Call back = giveBack(shop, orderOf(first), 10_000);
        assertThat(back.status()).as(String.valueOf(back.body())).isEqualTo(201);
        assertThat(back.body().get("given").get(0).get("method").asString()).isEqualTo("ORIGINAL_METHOD");
        chapaPaysTheRefunds();
        assertThat(chapa.refunds())
                .singleElement()
                .satisfies(r -> assertThat(r.amountMinor()).isEqualTo(10_000));
        assertThat(refundsOwed(shop))
                .as("what the seller was paid at source, less the fees the platform gives back")
                .isEqualTo(8_850);
        assertThat(recoveries.standing(org, "ETB").refundsOwedMinor()).isEqualTo(8_850);
        assertThat(ledgerSum()).isZero();

        // The next payment's split carries a fifth of what the seller would be paid, towards the debt.
        Paid second = payAtChapa(shop, 4);
        assertThat(chapa.payment(second.attemptId()).platformKeepsMinor())
                .as("fees Br 11.50 and Br 17.70 towards the refund (20 % of Br 88.50)")
                .isEqualTo(1_150 + 1_770);
        assertThat(refundsOwed(shop)).isEqualTo(8_850 - 1_770);
        assertThat(recoveries.standing(org, "ETB").recoveredMinor()).isEqualTo(1_770);
        assertThat(system.fetchValue(
                        "select recovery_minor from payments.payment_attempts where id = ?::uuid", second.attemptId()))
                .isEqualTo(1_770L);
        assertThat(ledgerSum()).isZero();

        // A transfer that finance records pays back more, and what cannot be owed twice is refused.
        recoveries.configure(org, Recoveries.Mode.INVOICE, 2_000, null, staff, "Pays by invoice");
        Paid third = payAtChapa(shop, 5);
        assertThat(chapa.payment(third.attemptId()).platformKeepsMinor())
                .as("an invoiced seller's split carries only the fees")
                .isEqualTo(1_150);
        // What reached the business's bank, as the provider's splits sent it (calculated from the payments).
        var today = java.time.LocalDate.now(java.time.ZoneId.of("Africa/Addis_Ababa"));
        var report = finance.period(org, today.minusDays(1), today.plusDays(1));
        assertThat(report.collection()).isEqualTo("PROVIDER_SPLIT");
        assertThat(report.paidToYouCalculated()).isTrue();
        assertThat(report.takenOnlineMinor()).isEqualTo(30_000);
        assertThat(report.paidToYouMinor())
                .as("three deposits of Br 100, less the fees of Br 11.50 each and Br 17.70 carried once")
                .isEqualTo(3 * (10_000 - 1_150) - 1_770);
        assertThat(report.owedRefundsMinor()).isEqualTo(8_850 - 1_770);
        assertThat(report.paidBackMinor()).isEqualTo(1_770);
        long owes = refundsOwed(shop);
        assertThat(owes).isEqualTo(8_850 - 1_770);
        recoveries.record(org, "ETB", 5_000, "CBE-TRANSFER-1", staff, Instant.now());
        assertThat(refundsOwed(shop)).isEqualTo(owes - 5_000);
        recoveries.record(org, "ETB", 5_000, "CBE-TRANSFER-1", staff, Instant.now()); // the same transfer, again
        assertThat(refundsOwed(shop)).as("recorded once").isEqualTo(owes - 5_000);
        assertThatThrownBy(() -> recoveries.record(org, "ETB", 2_081, "CBE-TRANSFER-2", staff, Instant.now()))
                .as("more than is owed")
                .isInstanceOf(ApiException.class);
        recoveries.record(org, "ETB", owes - 5_000, "CBE-TRANSFER-3", staff, Instant.now());
        assertThat(refundsOwed(shop)).isZero();
        assertThatThrownBy(() -> recoveries.record(org, "ETB", 100, "CBE-TRANSFER-4", staff, Instant.now()))
                .as("nothing is owed")
                .isInstanceOf(ApiException.class);
        assertThat(recoveries.standing(org, "ETB").recoveredMinor()).isEqualTo(1_770 + owes);
        assertThat(ledgerSum()).isZero();
    }

    @Test
    void aSellerWhoOwesTooMuchIsNotLentMoreAndTheRefundFloatIsWatched() throws Exception {
        Shop shop = chapaShop();
        UUID org = shop.salon().id();
        UUID staff = reviewer();
        Paid paid = payAtChapa(shop, 3);

        // The limit is Br 50: refunding Br 88.50 of what the seller was paid would put them over it.
        recoveries.configure(org, Recoveries.Mode.SPLIT_TOP_UP, 2_000, 5_000L, staff, "A new business");
        Call refused = giveBack(shop, orderOf(paid), 10_000);
        assertThat(refused.status()).as(String.valueOf(refused.body())).isEqualTo(422);
        assertThat(refundsOwed(shop)).isZero();
        assertThat(chapa.refunds()).as("nothing was asked of Chapa").noneMatch(r -> r.txRef.equals(paid.attemptId()));
        assertThat(recoveries.standing(org, "ETB").exposureCapMinor()).isEqualTo(5_000);
        assertThat(recoveries.standing(org, "ETB").exposureCapSet()).isTrue();

        // Without the limit set for them, the platform's own applies.
        recoveries.configure(org, Recoveries.Mode.SPLIT_TOP_UP, 2_000, null, staff, "Trusted now");
        assertThat(recoveries.standing(org, "ETB").exposureCapSet()).isFalse();
        assertThat(giveBack(shop, orderOf(paid), 10_000).status()).isEqualTo(201);
        chapaPaysTheRefunds();
        assertThat(refundsOwed(shop)).isEqualTo(8_850);

        // The platform paid Br 100 to the customer out of what Chapa holds for it and took Br 11.50 in. Whatever else
        // is
        // in the float, take it to just below its minimum (as a Chapa fee would): the platform is told, once.
        var now = recoveries.refundFloat().getFirst();
        UUID clearing = now.providerAccountId();
        if (now.availableMinor() >= 0) {
            Postings.Planned fee = Postings.providerFee(Account.clearing(clearing), now.availableMinor() + 100);
            transactions.executeWithoutResult(status -> ledger.post(new Posting(
                    fee.kind(),
                    null,
                    "test-float-fee:" + UUID.randomUUID(),
                    "Chapa's charges",
                    Links.NONE,
                    "ETB",
                    fee.lines())));
        }
        var shortFloat = recoveries.refundFloat().getFirst();
        assertThat(shortFloat.low()).isTrue();
        assertThat(shortFloat.availableMinor()).isNegative();
        long alerts =
                (Long) system.fetchValue("select count(*) from platform.outbox where event_type = 'refund_float.low'");
        assertThat(recoveries.checkFloat(Instant.now())).as("told once").isEqualTo(1);
        assertThat(recoveries.checkFloat(Instant.now()))
                .as("not again while it stays low")
                .isZero();
        assertThat(system.fetchValue("select count(*) from platform.outbox where event_type = 'refund_float.low'"))
                .isEqualTo(alerts + 1);
        assertThat(recoveries.refundFloat().getFirst().lowSince()).isNotNull();

        // Money put into the Chapa balance comes with the statement as a receipt nothing of ours explains.
        Postings.Planned topUp = Postings.unexplainedReceipt(Account.clearing(clearing), 1_000_000);
        transactions.executeWithoutResult(status -> ledger.post(new Posting(
                topUp.kind(),
                null,
                "test-float-topup:" + UUID.randomUUID(),
                "Money put into the Chapa balance",
                Links.NONE,
                "ETB",
                topUp.lines())));
        assertThat(recoveries.refundFloat().getFirst().low()).isFalse();
        assertThat(recoveries.checkFloat(Instant.now())).isZero();
        assertThat(recoveries.refundFloat().getFirst().lowSince()).isNull();
        assertThat(ledgerSum()).isZero();
    }
}
