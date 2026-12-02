import { JobError } from "../_shared/jobs.ts";
export class CenterSourceError extends JobError {
  constructor(
    code: string,
    readonly retrySeconds = 0,
  ) {
    super(code);
  }
}
