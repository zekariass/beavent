package com.beavent.backend.platform.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.platform.GaugeSource;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * The scrape endpoint, and the promise behind {@code ops/}: every {@code beavent_*} metric a dashboard or an alert rule
 * names is one the application really exposes, so renaming a metric in code cannot silently blind an alert.
 */
class OperationalMetricsTests extends ApiTestSupport {

    private static final String TOKEN = "local-dev-metrics-token";
    private static final Pattern NAME = Pattern.compile("beavent_[a-z0-9_]+");
    private static final Pattern SUFFIX = Pattern.compile("_(bucket|count|sum|max|total)$");
    /** Label names that would identify a person or a tenant. */
    private static final Set<String> FORBIDDEN_LABELS =
            Set.of("user", "user_id", "phone", "email", "token", "org", "org_id", "organization", "id", "ip");

    @Autowired
    List<GaugeSource> sources;

    private String scrape() throws Exception {
        sources.forEach(GaugeSource::refresh);
        return mvc.perform(get("/actuator/prometheus").header("Authorization", "Bearer " + TOKEN))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
    }

    @Test
    void theScrapeEndpointAnswersOnlyToTheScrapersToken() throws Exception {
        mvc.perform(get("/actuator/prometheus")).andExpect(status().isUnauthorized());
        mvc.perform(get("/actuator/prometheus").header("Authorization", "Bearer not-the-token"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/actuator/prometheus").header("Authorization", TOKEN)).andExpect(status().isUnauthorized());
    }

    @Test
    void everyMetricSourceHasAReadingAndNoLabelNamesAPersonOrATenant() throws Exception {
        String body = scrape();
        Files.writeString(
                Path.of(
                        "/private/tmp/claude-501/-Users-zekarias-Desktop-beavent/9d8078b4-44db-4f03-9d25-0ddbee1ecc73/scratchpad/scrape.txt"),
                body); // TEMP

        for (GaugeSource source : sources) {
            assertThat(body)
                    .as("refresh age of " + source.name())
                    .contains("beavent_metrics_refresh_age_seconds{")
                    .contains("source=\"" + source.name() + "\"");
        }
        assertThat(body).contains("beavent_outbox_backlog", "beavent_payment_poll_due", "beavent_expiry_overdue");
        for (String line : body.lines().filter(l -> l.startsWith("beavent_")).toList()) {
            Matcher labels = Pattern.compile("([a-z_]+)=\"")
                    .matcher(line.contains("{") ? line.substring(line.indexOf('{')) : "");
            while (labels.find()) {
                assertThat(FORBIDDEN_LABELS).as(line).doesNotContain(labels.group(1));
            }
        }
    }

    /**
     * A gauge that has no tag values yet (no refund float in ArifPay mode, no receivables in a new market) has no
     * series, so the names declared in the code count as existing too: a metric is renamed in code, or it is not.
     */
    private static Set<String> declaredInCode() throws IOException {
        Set<String> declared = new HashSet<>();
        Pattern declaration = Pattern.compile("\"(beavent(?:\\.[a-z]+)+)\"");
        try (Stream<Path> files = Files.walk(Path.of("src/main/java"))) {
            for (Path file : files.filter(f -> f.toString().endsWith(".java")).toList()) {
                for (Matcher m = declaration.matcher(read(file)); m.find(); ) {
                    declared.add(SUFFIX.matcher(unit(m.group(1))).replaceAll(""));
                }
            }
        }
        return declared;
    }

    /** {@code beavent.x.age} is exposed as {@code beavent_x_age_seconds}: names are compared without units. */
    private static String unit(String dotted) {
        return dotted.replace('.', '_');
    }

    private static String bare(String name) {
        return SUFFIX.matcher(name.replaceAll("_seconds(?=_|$)", ""))
                .replaceAll("")
                .replaceAll("_seconds$", "");
    }

    @Test
    void everyMetricNamedInOpsExistsInTheScrapeOrIsDeclaredInTheCode() throws Exception {
        Set<String> exposed = new HashSet<>();
        for (Matcher m = NAME.matcher(scrape()); m.find(); ) {
            exposed.add(bare(m.group()));
        }
        declaredInCode().forEach(name -> exposed.add(bare(name)));

        Path ops = Path.of("../../ops");
        assertThat(ops).isDirectory();
        Set<String> named = new HashSet<>();
        try (Stream<Path> files = Files.walk(ops)) {
            for (Path file : files.filter(Files::isRegularFile)
                    .filter(f -> f.toString().endsWith(".yml")
                            || f.toString().endsWith(".yaml")
                            || f.toString().endsWith(".json"))
                    .toList()) {
                for (Matcher m = NAME.matcher(read(file)); m.find(); ) {
                    named.add(bare(m.group()));
                }
            }
        }

        assertThat(named).as("metrics named in ops/").isNotEmpty();
        assertThat(named)
                .as("metrics named in ops/ that the application does not expose")
                .isSubsetOf(exposed);
    }

    @Test
    void everyAlertNamesARunbookAndADashboardThatExist() throws IOException {
        Path ops = Path.of("../../ops");
        Set<String> dashboards = new HashSet<>();
        try (Stream<Path> files = Files.list(ops.resolve("grafana/dashboards"))) {
            files.forEach(f -> dashboards.add(f.getFileName().toString().replace(".json", "")));
        }
        Pattern annotation = Pattern.compile("^\\s+(runbook|dashboard): (\\S+)\\s*$", Pattern.MULTILINE);
        int alerts = 0;
        try (Stream<Path> rules = Files.list(ops.resolve("prometheus/rules"))) {
            for (Path file : rules.filter(f -> f.toString().endsWith(".yml")).toList()) {
                String text = read(file);
                alerts += (int) Pattern.compile("^\\s+- alert: ", Pattern.MULTILINE)
                        .matcher(text)
                        .results()
                        .count();
                for (Matcher m = annotation.matcher(text); m.find(); ) {
                    if (m.group(1).equals("runbook")) {
                        Path runbook = Path.of("../..").resolve(m.group(2).replaceAll("#.*$", ""));
                        assertThat(runbook)
                                .as(file.getFileName() + ": " + m.group(2))
                                .isRegularFile();
                        if (m.group(2).contains("#")) {
                            String anchor = m.group(2).substring(m.group(2).indexOf('#') + 1);
                            assertThat(anchors(runbook))
                                    .as(file.getFileName() + ": anchor of " + m.group(2))
                                    .contains(anchor);
                        }
                    } else {
                        assertThat(dashboards)
                                .as(file.getFileName() + ": dashboard " + m.group(2))
                                .contains(m.group(2));
                    }
                }
                long withRunbook = annotation
                        .matcher(text)
                        .results()
                        .filter(r -> r.group(1).equals("runbook"))
                        .count();
                assertThat(withRunbook)
                        .as(file.getFileName() + ": every alert has a runbook")
                        .isEqualTo(Pattern.compile("^\\s+- alert: ", Pattern.MULTILINE)
                                .matcher(text)
                                .results()
                                .count());
            }
        }
        assertThat(alerts).isPositive();
    }

    /** The anchors GitHub gives the headings of a Markdown file: lower case, spaces to hyphens, punctuation dropped. */
    private static Set<String> anchors(Path markdown) throws IOException {
        Set<String> out = new HashSet<>();
        for (String line : Files.readAllLines(markdown)) {
            if (line.startsWith("#")) {
                out.add(line.replaceFirst("^#+\\s*", "")
                        .toLowerCase()
                        .replaceAll("[^a-z0-9 -]", "")
                        .replace(' ', '-'));
            }
        }
        return out;
    }

    private static String read(Path file) throws IOException {
        return Files.readString(file);
    }
}
