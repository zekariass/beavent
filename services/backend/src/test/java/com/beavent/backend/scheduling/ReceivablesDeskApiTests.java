package com.beavent.backend.scheduling;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ledger.Ledger.Account;
import com.beavent.backend.ledger.Ledger.Code;
import com.beavent.backend.ledger.Ledger.Line;
import com.beavent.backend.ledger.Ledger.Links;
import com.beavent.backend.ledger.Ledger.Posting;
import com.beavent.backend.ledger.Postings;
import com.beavent.backend.platform.SystemDb;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * Plan 5.3, the finance desk: who owes the platform what, changing how a business pays back and the limit on what is
 * funded for it, and recording a transfer. Seeing needs a payments view, changing needs a fresh code, and both are audited.
 */
class ReceivablesDeskApiTests extends PayoutTestSupport {

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    private void owes(UUID org, long refunds, long feeBase) {
        transactions.executeWithoutResult(status -> {
            ledger.post(new Posting(
                    "REFUND_FUNDED_BY_PLATFORM",
                    org,
                    "test-debt:" + UUID.randomUUID(),
                    "A refund the platform paid",
                    Links.NONE,
                    "ETB",
                    List.of(
                            new Line(Account.seller(Code.SELLER_RECEIVABLE, org), refunds),
                            new Line(Account.platform(Code.REFUNDS_PAYABLE), -refunds))));
            Postings.Planned fees = Postings.venueFees(org, feeBase, feeBase * 15 / 100);
            ledger.post(new Posting(
                    fees.kind(),
                    org,
                    "test-fees:" + UUID.randomUUID(),
                    "Fees at the venue",
                    Links.NONE,
                    "ETB",
                    fees.lines()));
        });
    }

    private JsonNode row(Person who, UUID org) throws Exception {
        for (JsonNode r :
                call(get("/v1/admin/receivables"), null, who.token()).body().get("items")) {
            if (r.get("orgId").asString().equals(org.toString())) return r;
        }
        return null;
    }

    @Test
    void financeSeesWhoOwesChangesTermsAndRecordsATransferAndOnlyFinanceDoes() throws Exception {
        Shop shop = shop(false);
        UUID org = shop.salon().id();
        owes(org, 20_000, 2_000); // fees of 2,000 and 300 VAT
        Person finance = financeStaff();

        JsonNode mine = row(finance, org);
        assertThat(mine).isNotNull();
        assertThat(mine.get("refundsOwedMinor").asLong()).isEqualTo(20_000);
        assertThat(mine.get("feesOwedMinor").asLong()).isEqualTo(2_300);
        assertThat(mine.get("mode").asString()).isEqualTo("SPLIT_TOP_UP");
        assertThat(mine.get("capBps").asInt()).isEqualTo(2_000);
        assertThat(mine.get("exposureCapSet").asBoolean()).isFalse();
        assertThat(callInvalid(
                                get("/v1/admin/receivables"),
                                null,
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get("/v1/admin/refund-float"), null, finance.token())
                        .body()
                        .get("items")
                        .size())
                .as("refunds are not paid from the platform's balance with ArifPay")
                .isZero();

        // Changing terms needs a fresh code, a reason, and a sensible share.
        Map<String, Object> terms = Map.of(
                "mode", "INVOICE", "capBps", 1_000, "exposureCapMinor", 100_000, "reason", "Pays by bank transfer");
        String path = "/v1/admin/orgs/" + org + "/recovery-terms";
        assertThat(callInvalid(put(path), terms, finance.token()).status()).isEqualTo(403);
        String step = step(finance);
        assertThat(callInvalid(put(path), Map.of("mode", "INVOICE", "capBps", 1_000, "reason", "x"), step)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(put(path), Map.of("mode", "NEVER", "capBps", 1_000, "reason", "Wrong word"), step)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(put(path), Map.of("mode", "INVOICE", "capBps", 20_000, "reason", "Too much"), step)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(put("/v1/admin/orgs/" + UUID.randomUUID() + "/recovery-terms"), terms, step)
                        .status())
                .isEqualTo(404);
        JsonNode changed = call(put(path), terms, step).body();
        assertThat(changed.get("mode").asString()).isEqualTo("INVOICE");
        assertThat(changed.get("capBps").asInt()).isEqualTo(1_000);
        assertThat(changed.get("exposureCapMinor").asLong()).isEqualTo(100_000);
        assertThat(changed.get("exposureCapSet").asBoolean()).isTrue();

        // A transfer pays back refunds first, then fees; more than is owed, or twice, changes nothing.
        String transfer = "/v1/admin/orgs/" + org + "/recoveries";
        Map<String, Object> body = Map.of("currency", "ETB", "amountMinor", 21_000, "reference", "CBE-77");
        assertThat(callInvalid(post(transfer), body, finance.token()).status()).isEqualTo(403);
        assertThat(callInvalid(
                                post(transfer),
                                Map.of("currency", "ETB", "amountMinor", 30_000, "reference", "CBE-78"),
                                step)
                        .status())
                .isEqualTo(409);
        JsonNode paid = call(post(transfer), body, step).body();
        assertThat(paid.get("refundsOwedMinor").asLong()).isZero();
        assertThat(paid.get("feesOwedMinor").asLong()).isEqualTo(1_300);
        assertThat(paid.get("recoveredMinor").asLong()).isEqualTo(21_000);
        JsonNode again = call(post(transfer), body, step).body();
        assertThat(again.get("feesOwedMinor").asLong())
                .as("the same transfer is not counted twice")
                .isEqualTo(1_300);

        assertThat(system.fetchCount(
                        com.beavent.db.platform.Tables.AUDIT_LOG,
                        com.beavent.db.platform.Tables.AUDIT_LOG
                                .ORG_ID
                                .eq(org)
                                .and(com.beavent.db.platform.Tables.AUDIT_LOG.ACTION.in(
                                        "recovery.configured", "recovery.recorded"))))
                .isGreaterThanOrEqualTo(2);
        assertThat(ledgerSum()).isZero();
    }
}
