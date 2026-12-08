# ops/: dashboards, alerts and routing as code

Plan step 9.3. What to do when an alert fires is in [`docs/ops/`](../docs/ops/README.md). Nothing here depends on a hosting vendor (D5/D6): Prometheus rules, Grafana dashboard JSON and an Alertmanager config are open formats that any stack can load.

```
ops/
  docker-compose.yml          Prometheus + Grafana (+ Alertmanager) for local development; its own compose project
  prometheus/
    prometheus.yml            scrape job for the API, rule files, Alertmanager address
    rules/*.yml               the alert rules: payments, money, platform, messaging, door
    tests/*.test.yml          promtool unit tests for the rules that matter most
    local-metrics-token       the local development scrape token (same value as application-local.properties)
  backup/                     Backup and restore drill as scripts (plan 9.4): backup.sh, restore.sh, verify.sh, drill.sh; runbook docs/ops/runbooks/backup-restore.md
  alertmanager/alertmanager.yml   routing by severity; receivers are placeholder webhooks
  grafana/
    provisioning/             data source and dashboard provider
    dashboards/*.json         Overview, Payments, Notifications (webhooks), Money, Jobs, Messages, The door
```

Each alert has a `severity` (`sev1`, `sev2`, `sev3`), an `area`, a `summary`, a `description`, a `runbook` (a file under `docs/ops/runbooks/`, with an anchor where useful) and a `dashboard` (the dashboard's uid). Severities and who is paged: [on-call.md](../docs/ops/on-call.md).

## Run it locally

1. Start the backend with the local profile on port 8080 (`./gradlew bootRun` in `services/backend`, with the root `docker compose up -d` services). The local profile sets the scrape token `local-dev-metrics-token`.
2. `docker compose -f ops/docker-compose.yml up -d`
   - Prometheus: http://localhost:19090 (Status, Targets; Alerts)
   - Grafana: http://localhost:13300, user `admin`, password `beavent` (local only). The dashboards are in the folder "Beavent".
   - `--profile alerting` adds Alertmanager on http://localhost:19093.
3. `docker compose -f ops/docker-compose.yml down` (add `-v` to drop the stored data).

Ports are ones the root stack does not use. Change them with `OPS_PROMETHEUS_PORT`, `OPS_GRAFANA_PORT` and `OPS_ALERTMANAGER_PORT`. The compose file does not touch the root `docker-compose.yml`. The backend must be reachable from the containers as `host.docker.internal:8080`.

Without traffic the payment, refund and door panels are mostly zero. To see them move, book and pay with the local provider stubs (`tools/arifpay-stub`, `tools/chapa-stub`) or run the e2e tests.

## Check the files (no containers need to keep running)

```sh
# Syntax of the rules and the alert unit tests
docker run --rm -v "$PWD/ops/prometheus:/p:ro" --entrypoint promtool prom/prometheus:v3.5.0 check rules /p/rules/*.yml
for t in payments money platform; do
  docker run --rm -v "$PWD/ops/prometheus:/p:ro" --entrypoint promtool prom/prometheus:v3.5.0 test rules /p/tests/$t.test.yml
done
# Alertmanager routing
docker run --rm -v "$PWD/ops/alertmanager:/a:ro" --entrypoint amtool prom/alertmanager:v0.28.1 check-config /a/alertmanager.yml
# Dashboards are JSON
for f in ops/grafana/dashboards/*.json; do python3 -m json.tool "$f" > /dev/null || echo "bad: $f"; done
```

The backend test `OperationalMetricsTests` checks, against the real application, that every `beavent_*` metric a rule or dashboard names exists, that every alert names a runbook that exists, and that no label could name a person or a business.

## Taking it to an environment

- **Scrape:** Prometheus (or any scraper that sends a bearer token) scrapes `/actuator/prometheus` of every API instance on the private network. Set `METRICS_TOKEN` on the API and put the same value where the scraper reads its credentials (a mounted secret, not this repository). Label the job `beavent-api`: `ApiDown` and the others rely on it. Do not route `/actuator/*` to the internet.
- **Rules and dashboards:** load `prometheus/rules/*.yml`; import or provision `grafana/dashboards/*.json` (they use a `datasource` variable, so any Prometheus-compatible data source works).
- **Routing:** replace the placeholder webhook URLs in `alertmanager.yml` with the paging, chat and ticket tools' webhooks. Hosted Prometheus services take the same rule files and routing.
- **Not Prometheus?** The API can also push its metrics over OTLP (`OTLP_METRICS_ENABLED=true` and the standard `management.otlp.metrics.export.*` settings) to any OpenTelemetry-compatible backend; the metric names are the ones in the README of `docs/ops` with dots instead of underscores. The rules and dashboards then have to be translated to that backend.
- **Multiple API instances:** the numbers read from the database are the same on each instance and are read with `max()`; counters are summed. Nothing else to configure.

## Changing a metric

1. Change the code and the rule or dashboard together. The backend test fails if a rule or dashboard names a metric the code no longer declares.
2. Dashboards were produced as JSON; edit them in Grafana's JSON model or by hand, keep `"editable": false` and the `datasource` variable.
3. If you change a threshold, change the promtool test next to it.
