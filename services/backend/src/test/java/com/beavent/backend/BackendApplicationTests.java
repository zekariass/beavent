package com.beavent.backend;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.flyway.autoconfigure.FlywayDataSource;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;

@IntegrationTest
@AutoConfigureMockMvc
class BackendApplicationTests {

    @Autowired
    @FlywayDataSource
    DataSource ownerDataSource;

    @Test
    void contextLoadsAndFlywayAppliesTheDatabaseBaseline() throws Exception {
        JdbcTemplate owner = new JdbcTemplate(ownerDataSource);

        // Every versioned migration file under db/migration has been applied, and none failed. The expected count
        // comes from the files themselves, so adding a migration never needs an edit here.
        Resource[] files = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/V*__*.sql");
        assertThat(files).as("the baseline migrations are on the classpath").isNotEmpty();
        Integer applied = owner.queryForObject(
                "select count(*) from flyway_schema_history where success and version is not null", Integer.class);
        assertThat(applied).as("applied versioned migrations").isEqualTo(files.length);
        assertThat(owner.queryForObject("select count(*) from flyway_schema_history where not success", Integer.class))
                .as("failed migrations")
                .isZero();

        // The baseline created every module's schema with tables in it. A floor, not an exact count: new tables must
        // not need an edit here, and the baseline never shrinks.
        List<String> schemas = List.of(
                "platform",
                "ref",
                "iam",
                "tenant",
                "team",
                "catalog",
                "crm",
                "events",
                "commerce",
                "scheduling",
                "retention",
                "stock",
                "payments",
                "ledger",
                "billing",
                "fiscal",
                "marketing",
                "comms",
                "discovery",
                "trust");
        Map<String, Integer> tablesPerSchema = new HashMap<>();
        owner.query("""
                select n.nspname, count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where c.relkind in ('r','p') group by n.nspname
                """, rs -> {
            tablesPerSchema.put(rs.getString(1), rs.getInt(2));
        });
        assertThat(schemas)
                .allSatisfy(schema ->
                        assertThat(tablesPerSchema).as("tables in " + schema).containsKey(schema));
        int tables = schemas.stream().mapToInt(tablesPerSchema::get).sum();
        assertThat(tables).as("tables in the module schemas").isGreaterThanOrEqualTo(270);

        String postgis =
                owner.queryForObject("select extversion from pg_extension where extname = 'postgis'", String.class);
        assertThat(postgis).startsWith("3.");
    }
}
