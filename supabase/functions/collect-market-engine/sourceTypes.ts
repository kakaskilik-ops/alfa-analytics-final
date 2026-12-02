import { JobError } from "../_shared/jobs.ts";
export interface Signal {
  id: string;
  source_id: string;
  metal_id: string;
  kind: string;
  value: number;
  unit: string;
  observed_at: string | null;
  source_updated_at: string | null;
  received_at: string;
  source_url: string;
  details: Record<string, unknown>;
}
export interface Packet {
  url: string;
  raw: string;
  rows: Signal[];
}
export class SourceError extends JobError {
  constructor(
    code: string,
    readonly retrySeconds = 0,
  ) {
    super(code);
  }
}
export function retryDelay(value: string | null, now = Date.now()) {
  if (!value) return 0;
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) ? Math.min(604800, Math.max(0, seconds)) : 0;
}
