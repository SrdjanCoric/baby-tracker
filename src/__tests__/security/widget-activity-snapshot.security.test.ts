import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../../supabase/migrations/061_get_baby_activity_snapshot.sql", import.meta.url),
  "utf8"
);

describe("widget activity snapshot RPC security", () => {
  it("uses caller RLS identity without accepting a caller-supplied account id", () => {
    expect(migration).toMatch(/SECURITY\s+INVOKER/i);
    expect(migration).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(migration).toMatch(/SET\s+search_path\s*=\s*''/i);
    expect(migration).toContain("auth.uid()");

    const signature = migration.slice(
      migration.indexOf("CREATE OR REPLACE FUNCTION"),
      migration.indexOf("RETURNS jsonb")
    );
    expect(signature).toContain("p_baby_id uuid");
    expect(signature).toContain("p_timezone text");
    expect(signature).not.toMatch(/user|account|household/i);
  });

  it("exposes execution only to authenticated clients", () => {
    expect(migration).toMatch(
      /REVOKE ALL ON FUNCTION public\.get_baby_activity_snapshot\(uuid, text\)\s+FROM PUBLIC, anon, authenticated;/i
    );
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.get_baby_activity_snapshot\(uuid, text\)\s+TO authenticated;/i
    );
    expect(migration).not.toMatch(/GRANT EXECUTE[\s\S]*TO (?:PUBLIC|anon|service_role)/i);
  });

  it("keeps the deterministic test clock session-scoped without another RPC", () => {
    expect(migration).toContain("pg_catalog.current_setting('widget.snapshot_now', true)");
    expect(migration).not.toContain("widget_snapshot_statement_timestamp");
  });

  it("grants only the summary columns required by invoker execution", () => {
    expect(migration).toContain("GRANT SELECT (id, household_id, display_name)");
    expect(migration).toContain("ON TABLE public.users TO authenticated;");
    expect(migration).toContain("ON TABLE public.diapers TO authenticated;");
    expect(migration).not.toMatch(/GRANT SELECT ON TABLE public\.(?:users|babies|feedings|sleep_sessions|diapers)/i);
    expect(migration).not.toMatch(/GRANT SELECT \([^)]*\bnotes\b[^)]*\)/i);
  });

  it("qualifies every application relation used by the empty-search-path function", () => {
    const applicationRelations = [
      "babies",
      "users",
      "wake_window_preferences",
      "activity_goals",
      "active_timers",
      "feedings",
      "sleep_sessions",
      "diapers",
      "pumping_sessions",
      "growth_measurements",
      "tummy_time_sessions",
    ];

    for (const relation of applicationRelations) {
      expect(migration).not.toMatch(new RegExp(`\\b(?:FROM|JOIN)\\s+${relation}\\b`, "i"));
      expect(migration).toMatch(new RegExp(`\\b(?:FROM|JOIN)\\s+public\\.${relation}\\b`, "i"));
    }
  });
});

describe("widget activity snapshot resumed-pause replacement", () => {
  const replacement = readFileSync(
    new URL("../../../supabase/migrations/077_snapshot_resumed_pause_total.sql", import.meta.url),
    "utf8"
  );

  it("keeps the caller's RLS identity, signature and grants", () => {
    expect(replacement).toMatch(/SECURITY\s+INVOKER/i);
    expect(replacement).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(replacement).toMatch(/SET\s+search_path\s*=\s*''/i);
    expect(replacement).toMatch(
      /CREATE OR REPLACE FUNCTION public\.get_baby_activity_snapshot\(\s*p_baby_id uuid,\s*p_timezone text\s*\)\s*RETURNS jsonb/
    );
    expect(replacement).not.toMatch(/\b(?:GRANT|REVOKE|ALTER|DROP)\b/i);
  });
});

describe("widget activity snapshot time zone lookup replacement", () => {
  const lookup = readFileSync(
    new URL("../../../supabase/migrations/079_snapshot_timezone_lookup.sql", import.meta.url),
    "utf8"
  );
  const statements = lookup.replace(/^--.*$/gm, "");

  it("keeps the caller's RLS identity, empty search path and signature", () => {
    expect(statements).toMatch(/SECURITY\s+INVOKER/i);
    expect(statements).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(statements).toMatch(/SET\s+search_path\s*=\s*''/i);
    expect(statements).toMatch(
      /CREATE OR REPLACE FUNCTION public\.get_baby_activity_snapshot\(\s*p_baby_id uuid,\s*p_timezone text\s*\)\s*RETURNS jsonb/
    );
    expect(statements.match(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/gi)).toHaveLength(1);
  });

  it("grants nothing on the function", () => {
    expect(statements).not.toMatch(/\b(?:GRANT|REVOKE)\b[^;]*\bFUNCTION\b/i);
    expect(statements).not.toMatch(/\b(?:ALTER|DROP)\s+FUNCTION\b/i);
  });

  it("lets signed-in users only read the lookup table and gives anonymous callers nothing", () => {
    expect(statements.match(/\bGRANT\b[^;]*;/gi)).toEqual([
      "GRANT SELECT ON TABLE public.snapshot_timezone_names TO authenticated;",
    ]);
    expect(statements).toContain(
      "REVOKE ALL ON TABLE public.snapshot_timezone_names FROM PUBLIC, anon, authenticated;"
    );
    expect(statements).toContain(
      "ALTER TABLE public.snapshot_timezone_names ENABLE ROW LEVEL SECURITY;"
    );
    const policies = statements.match(/\bCREATE\s+POLICY\b[^;]*;/gi) ?? [];
    expect(policies).toHaveLength(1);
    expect(policies[0]).toMatch(
      /\s+ON public\.snapshot_timezone_names\s+FOR SELECT TO authenticated\s+USING \(true\);$/
    );
    expect(statements).not.toMatch(/\b(?:PUBLICATION|service_role|SECURITY\s+DEFINER)\b/i);
  });

  it("fills the lookup table from the database, never from typed time zone names", () => {
    expect(statements).not.toMatch(/\bVALUES\b/i);
    expect(statements).not.toMatch(/'[A-Za-z_]+\/[A-Za-z0-9_+/-]+'/);
    expect(statements).toMatch(
      /INSERT INTO public\.snapshot_timezone_names \(name\)\s+SELECT listed\.name\s+FROM pg_catalog\.pg_timezone_names/
    );
  });
});
