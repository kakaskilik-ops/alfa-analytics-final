import { scheduledJob } from "../_shared/jobs.ts";
import { buildMarketEvidence } from "../_shared/marketEvidence.ts";
import {
  analyseVerifiedFacts,
  modelConfigurations,
  ModelError,
} from "../_shared/marketAnalyst.ts";
import { parseAiInput } from "../_shared/analysis.ts";
export async function handler(req: Request) {
  let cadence: "daily" | "weekly" = "daily";
  try {
    const body = await req.clone().json();
    if (body.cadence === "weekly") cadence = "weekly";
  } catch {
    /* existing scheduled callers send an empty object */
  }
  return scheduledJob(req, "generate-market-report-" + cadence, async (db) => {
    if (!modelConfigurations().length)
      return { rows: 0, status: "partial", code: "ai_not_configured" };
    const input = parseAiInput({
      question:
        "Подготовь проверяемое заключение по всему доступному рынку металлов, отделив факты, риски, сценарии и недостающие сведения.",
      // Monthly publishers can lag a month: use a useful observation window, never invent a daily price.
      period: "3M",
      kind: cadence,
    });
    const evidence = await buildMarketEvidence(db, input);
    try {
      const result = await analyseVerifiedFacts(db, {
        facts: evidence.facts,
        analytics: evidence.analytics,
        question: input.question,
        scope: {
          cadence,
          period: input.period,
          start: evidence.start.slice(0, 10),
          end: evidence.end.slice(0, 10),
        },
        automatic: true,
      });
      return {
        rows: result.cached ? 0 : 1,
        details: { cached: result.cached, model: result.report.model },
      };
    } catch (e) {
      if (e instanceof ModelError)
        return { rows: 0, status: "partial", code: e.code };
      throw e;
    }
  });
}
