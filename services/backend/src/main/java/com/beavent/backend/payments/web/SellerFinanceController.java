package com.beavent.backend.payments.web;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.payments.SellerFinance;
import com.beavent.backend.tenancy.OrgAccess;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The business's finance report for a period and its export (plan 5.5): what it took, what went back, what Beavent
 * charged and gave back, what reached its bank and what it owes Beavent. Needs {@code payouts.view}.
 */
@RestController
class SellerFinanceController {

    /** The days a report counts in; the same as payout days (Ethiopia first). */
    private static final ZoneId ZONE = ZoneId.of("Africa/Addis_Ababa");

    private final SellerFinance finance;

    SellerFinanceController(SellerFinance finance) {
        this.finance = finance;
    }

    @GetMapping("/v1/orgs/{orgId}/finance")
    SellerFinance.Period period(
            @PathVariable UUID orgId,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to) {
        UUID org = OrgAccess.current().require("payouts.view").orgId();
        LocalDate today = LocalDate.now(ZONE);
        return finance.period(org, from == null ? today.withDayOfMonth(1) : from, to == null ? today : to);
    }

    @GetMapping("/v1/orgs/{orgId}/finance/export")
    ResponseEntity<String> export(@PathVariable UUID orgId, @RequestParam LocalDate from, @RequestParam LocalDate to) {
        UUID org = OrgAccess.current().require("payouts.view").orgId();
        // An export of the business's whole money trail (docs/03 §2.6, docs/07 9.2): a fresh code first, like the
        // attendee list.
        Assurance.requireStepUp();
        StringBuilder csv = new StringBuilder("date,time,type,sale,method,amount,note\r\n");
        for (SellerFinance.Line line : finance.lines(org, from, to)) {
            var local = line.at().atZone(ZONE);
            csv.append(local.toLocalDate())
                    .append(',')
                    .append(local.toLocalTime().withNano(0))
                    .append(',')
                    .append(line.type())
                    .append(',')
                    .append(cell(line.reference()))
                    .append(',')
                    .append(cell(line.method()))
                    .append(',')
                    .append(BigDecimal.valueOf(line.amountMinor())
                            .movePointLeft(2)
                            .toPlainString())
                    .append(',')
                    .append(cell(line.note()))
                    .append("\r\n");
        }
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header("Content-Disposition", "attachment; filename=\"beavent-" + from + "-" + to + ".csv\"")
                .body(csv.toString());
    }

    /** A cell that cannot be read as a formula by a spreadsheet, quoted when it needs to be. */
    private static String cell(String value) {
        if (value == null || value.isEmpty()) return "";
        String safe = "=+-@\t\r".indexOf(value.charAt(0)) >= 0 ? "'" + value : value;
        return safe.contains(",") || safe.contains("\"") || safe.contains("\n")
                ? "\"" + safe.replace("\"", "\"\"") + "\""
                : safe;
    }
}
