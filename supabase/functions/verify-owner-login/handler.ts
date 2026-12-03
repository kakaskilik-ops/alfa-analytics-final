import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { serverClient } from "../_shared/jobs.ts";
import { handler as login } from "../owner-key-login/handler.ts";
/** Privileged smoke test: no credential, identity or protected rows leave the function. */
export async function handler(req: Request): Promise<Response> {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL"),
    service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !service || !anon) return reply({ error: "not_configured" }, 503);
  const db = serverClient(url, service);
  const permission = await db.rpc("verify_collector_token", {
    p_token: req.headers.get("x-collector-token") ?? "",
  });
  if (permission.error || permission.data !== true)
    return reply({ error: "unauthorized" }, 401);
  let testAi = false;
  let testEngine = false;
  let testDataCenter = false;
  let testIndex = false;
  let testIndex4 = false;
  let testIndexValidation = false;
  let world = false;
  try {
    const body = await req.json();
    testAi = body.testAi === true;
    testEngine = body.testEngine === true;
    testDataCenter = body.testDataCenter === true;
    testIndex = body.testIndex === true;
    testIndex4 = body.testIndex4 === true;
    testIndexValidation = body.testIndexValidation === true;
    world = body.world === true;
  } catch {
    /* Default: no model request. */
  }
  let access: string | null = null,
    passed = false,
    revoked = false;
  let referenceRows = 0;
  let wrongKeyRejected = false;
  let ownerOperations = false;
  let engineRlsAccess = false;
  let engineMetals = 0;
  let dataCenterRlsAccess = false;
  let dataCenterSources = 0;
  let dataCenterObservations = 0;
  let indexRlsAccess = false;
  let indexMaterials = 0;
  let index4RlsAccess = false;
  let index4Materials = 0;
  let index4HistoryRows = 0;
  let indexValidationAccessible = false;
  let aiVerified = false,
    aiFacts = 0,
    aiPricePoints = 0,
    aiError: string | null = null;
  try {
    const key = Deno.env.get("OWNER_ACCESS_KEY");
    if (!key) throw Error("not_configured");
    const invalid = await login(
      new Request(url + "/functions/v1/owner-key-login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://alfammetal.ru",
        },
        body: JSON.stringify({
          key: (key[0] === "A" ? "B" : "A") + key.slice(1),
        }),
      }),
    );
    wrongKeyRejected = invalid.status === 401;
    const response = await login(
      new Request(url + "/functions/v1/owner-key-login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://alfammetal.ru",
        },
        body: JSON.stringify({ key }),
      }),
    );
    if (response.status !== 200) throw Error("login_failed");
    const data = await response.json();
    access = data.session?.access_token ?? null;
    if (!access || !data.session?.refresh_token) throw Error("session_missing");
    const client = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(15000) }),
      },
    });
    const saved = await client.auth.setSession(data.session);
    if (saved.error) throw Error("session_invalid");
    const [user, owner, allowed, rows, references] = await Promise.all([
      client.auth.getUser(),
      db.rpc("site_owner_id"),
      client.rpc("has_smm_owner_access"),
      client.from("private_smm_observations").select("id").limit(1),
      client
        .from("private_market_references")
        .select(
          "metal_id,assessment_kind,original_currency,original_unit,private_reference_tax_views(assessed_on,tax_status)",
        )
        .limit(500),
    ]);
    passed =
      !user.error &&
      !owner.error &&
      typeof owner.data === "string" &&
      user.data.user?.id === owner.data &&
      !allowed.error &&
      allowed.data === true &&
      !rows.error &&
      !references.error;
    referenceRows = references.data?.length ?? 0;
    const role = await client.rpc("site_access_role");
    const operations = await client.functions.invoke("owner-operations", {
      body: { action: "status" },
    });
    ownerOperations =
      !role.error &&
      role.data === "owner" &&
      !operations.error &&
      Array.isArray(operations.data?.jobs);
    if (testEngine && passed && ownerOperations) {
      const engine = await client
        .from("market_engine_reports")
        .select("report,calculated_metals")
        .order("generated_at", { ascending: false })
        .limit(1);
      const report = engine.data?.[0]?.report;
      engineRlsAccess =
        !engine.error &&
        report?.method === "ALFA-MA-2" &&
        report.budgetUsd === 0 &&
        report.metals?.length === 13;
      engineMetals = engineRlsAccess ? engine.data![0].calculated_metals : 0;
    }
    if (testDataCenter && passed && ownerOperations) {
      const [registry, coverage, observations] = await Promise.all([
        client.from("data_center_source_status").select("id"),
        client
          .from("data_center_coverage")
          .select("metal_id,price_publication_enabled"),
        client
          .from("data_center_latest")
          .select("id", { count: "exact", head: true }),
      ]);
      dataCenterSources = registry.data?.length ?? 0;
      dataCenterObservations = observations.count ?? 0;
      dataCenterRlsAccess =
        !registry.error &&
        !coverage.error &&
        !observations.error &&
        dataCenterSources >= 100 &&
        coverage.data?.length === 13 &&
        coverage.data.every((r) => r.price_publication_enabled === false) &&
        dataCenterObservations > 0;
    }
    if (testIndex && passed && ownerOperations) {
      const response = await client
        .from("market3_reports")
        .select("report")
        .order("generated_at", { ascending: false })
        .limit(1);
      const report = response.data?.[0]?.report;
      indexMaterials = report?.metals?.length ?? 0;
      indexRlsAccess =
        !response.error &&
        report?.method === "ALFA-ME-3.0" &&
        report.scope === "owner_experimental" &&
        report.publicPriceWrites === false &&
        indexMaterials === 13;
    }
    if (testIndex4 && passed && ownerOperations) {
      const [r, h] = await Promise.all([
        client
          .from("alfa_index_reports")
          .select("report")
          .order("generated_at", { ascending: false })
          .limit(1),
        client.from("alfa_index_history").select("metal_id"),
      ]);
      const report = r.data?.[0]?.report;
      index4Materials = report?.metals?.length ?? 0;
      index4HistoryRows = h.data?.length ?? 0;
      index4RlsAccess =
        !r.error &&
        !h.error &&
        report?.method === "ALFA-ME-4.0" &&
        report.scope === "owner_experimental" &&
        report.publicPriceWrites === false &&
        report.validatedMetals === 0 &&
        index4Materials === 13 &&
        index4HistoryRows >= 13;
    }
    if (testIndexValidation && passed && ownerOperations) {
      const [validation, rows] = await Promise.all([
        client.functions.invoke("owner-operations", {
          body: { action: "indexValidation" },
        }),
        client.from("alfa_index_benchmarks").select("id").limit(1),
      ]);
      indexValidationAccessible =
        !validation.error &&
        !rows.error &&
        validation.data?.pricingInputsChanged === false &&
        Array.isArray(validation.data?.windows) &&
        validation.data.windows
          .map((w: { days: number }) => w.days)
          .join(",") === "30,60,90" &&
        Array.isArray(validation.data?.pairs);
    }
    if (testAi && passed && ownerOperations) {
      // Real owner session through the public chat handler and its usual quotas; never the service key.
      const ai = await client.functions.invoke("ai-analyze", {
        body: {
          question: world
            ? "Подготовь проверяемое заключение по всему доступному рынку металлов, отделив факты, риски, сценарии и недостающие сведения."
            : "Проведи подробный анализ мирового рынка меди за последние 12 месяцев с расчётами, тенденциями, торговой статистикой и источниками",
          metalIds: world ? [] : ["copper"],
          period: world ? "3M" : "1Y",
        },
      });
      aiVerified =
        !ai.error &&
        ai.data?.report?.provider === "groq" &&
        ai.data.report.model === "openai/gpt-oss-120b";
      aiFacts = ai.data?.report?.facts?.length ?? 0;
      aiPricePoints = ai.data?.report?.diagnostics?.modelPricePoints ?? 0;
      if (ai.error) {
        aiError = "ai_request_failed";
        try {
          const body = await ai.error.context.json();
          if (/^[a-z_]{1,60}$/.test(body.code)) aiError = body.code;
        } catch {
          /* No upstream error text leaves this function. */
        }
      }
    }
  } catch {
    passed = false;
  } finally {
    if (access) {
      try {
        const r = await db.auth.admin.signOut(access, "local");
        revoked = !r.error;
      } catch {
        revoked = false;
      }
    }
  }
  return reply(
    {
      correctKeyLogin: passed,
      realAuthSession: passed,
      ownerRlsAccess: passed,
      testSessionRevoked: revoked,
      privateReferenceRows: referenceRows,
      wrongKeyRejected,
      ownerOperations,
      testedAi: testAi,
      ...(testIndexValidation
        ? { testedIndexValidation: true, indexValidationAccessible }
        : {}),
      ...(testEngine
        ? { testedEngine: true, engineRlsAccess, engineMetals }
        : {}),
      ...(testAi ? { aiVerified, aiFacts, aiPricePoints, aiError } : {}),
      ...(testIndex
        ? { testedIndex: true, indexRlsAccess, indexMaterials }
        : {}),
      ...(testIndex4
        ? {
            testedIndex4: true,
            index4RlsAccess,
            index4Materials,
            index4HistoryRows,
          }
        : {}),
      ...(testDataCenter
        ? {
            testedDataCenter: true,
            dataCenterRlsAccess,
            dataCenterSources,
            dataCenterObservations,
          }
        : {}),
    },
    passed &&
      revoked &&
      wrongKeyRejected &&
      ownerOperations &&
      (!testEngine || engineRlsAccess) &&
      (!testDataCenter || dataCenterRlsAccess) &&
      (!testIndex || indexRlsAccess) &&
      (!testIndex4 || index4RlsAccess) &&
      (!testIndexValidation || indexValidationAccessible) &&
      (!testAi || aiVerified)
      ? 200
      : 503,
  );
}
