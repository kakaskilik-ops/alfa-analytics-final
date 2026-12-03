import { guard, json } from "../_shared/http.ts";
import { serverClient } from "../_shared/jobs.ts";
import { limitedText } from "../_shared/network.ts";
import { parseBenchmarkImport } from "../../../shared/benchmarkImport.ts";
import { compareImportedBenchmarks } from "../../../shared/benchmarks.ts";
import {
  parseIndexBenchmarks,
  validateIndexHistory,
} from "../../../shared/indexValidation.ts";
export async function handler(req: Request) {
  const denied = guard(req, 65536);
  if (denied) return denied;
  const url = Deno.env.get("SUPABASE_URL"),
    service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) {
    return json(req, { error: "Сервис управления не настроен." }, 503);
  }
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json(req, { error: "Войдите как владелец." }, 401);
  const db = serverClient(url, service);
  const [user, owner] = await Promise.all([
    db.auth.getUser(token),
    db.rpc("site_owner_id"),
  ]);
  if (
    user.error ||
    owner.error ||
    !user.data.user ||
    user.data.user.id !== owner.data
  ) {
    return json(req, { error: "Операция доступна только владельцу." }, 403);
  }
  try {
    const body = JSON.parse(await limitedText(new Response(req.body), 65536));
    const asOf = new Date().toLocaleDateString("en-CA", {
      timeZone: "Europe/Moscow",
    });
    if (body.action === "indexValidation") {
      const r = await db.rpc("alfa_index_validation_inputs");
      if (
        r.error ||
        !r.data ||
        !Array.isArray(r.data.benchmarks) ||
        !Array.isArray(r.data.reports)
      )
        throw Error("index_validation_unavailable");
      return json(
        req,
        validateIndexHistory(r.data.benchmarks, r.data.reports, asOf),
      );
    }
    if (body.action === "importIndexBenchmarks") {
      let rows;
      try {
        rows = parseIndexBenchmarks(
          body.records,
          body.rightsAttested === true,
          asOf,
        );
      } catch {
        return json(
          req,
          {
            error:
              "Проверьте даты, диапазоны, единицы, спецификации, права и исторический курс. За один импорт — до 25 строк.",
          },
          400,
        );
      }
      const r = await db.rpc("import_alfa_index_benchmarks", { p_rows: rows });
      if (r.error) throw Error("index_benchmark_import_failed");
      return json(req, {
        imported: r.data,
        message:
          "Эталоны сохранены приватно. Расчётные цены и параметры моделей не изменены.",
      });
    }
    if (body.action === "indexStatus") {
      const r = await db.rpc("alfa_index_automation_status");
      if (r.error) throw Error("index_status_unavailable");
      return json(req, r.data);
    }
    if (body.action === "status") {
      const r = await db.rpc("source_control_snapshot");
      const benchmarks = await db.rpc("benchmark_comparison_inputs");
      if (r.error || benchmarks.error) throw Error("status_unavailable");
      return json(req, {
        ...r.data,
        benchmarkComparisons: compareImportedBenchmarks(benchmarks.data ?? []),
      });
    }
    if (body.action === "sync") {
      const allowed = [
        "collect-fx",
        "collect-quotes",
        "collect-reference-prices",
        "collect-news",
        "collect-trade",
        "collect-market-monitor",
        "generate-market-report-daily",
        "generate-market-report-weekly",
      ];
      if (!allowed.includes(body.job)) {
        return json(req, { error: "Неизвестный сборщик." }, 400);
      }
      const r = await db.rpc("request_source_sync", { p_job: body.job });
      if (r.error) throw Error("dispatch_failed");
      return json(
        req,
        {
          queued: Boolean(r.data),
          message: r.data
            ? "Запуск поставлен в очередь. Серверные интервалы и квоты сохраняются."
            : "Повторный запуск доступен не чаще раза в минуту.",
        },
        r.data ? 202 : 429,
      );
    }
    if (body.action === "importBenchmarks") {
      let rows;
      try {
        rows = parseBenchmarkImport(body.records);
      } catch {
        return json(
          req,
          {
            error:
              "Проверьте формат эталонов, дату, условия поставки и подтверждение прав.",
          },
          400,
        );
      }
      const saved = await db.rpc("import_reference_benchmarks", {
        p_rows: rows,
      });
      if (saved.error) throw Error("benchmark_import_failed");
      return json(req, {
        imported: saved.data,
        message:
          "Эталоны сохранены приватно. Без сопоставимой даты и спецификации погрешность не вычисляется.",
      });
    }
    return json(req, { error: "Неизвестная операция." }, 400);
  } catch {
    return json(
      req,
      { error: "Операция не выполнена. Проверьте данные и повторите позже." },
      503,
    );
  }
}
