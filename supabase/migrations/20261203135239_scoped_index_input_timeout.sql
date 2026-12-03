-- The service-only index input snapshot is ~3.5 MB. Supabase REST otherwise inherits
-- authenticator's 8-second statement timeout, which caused the real 13:40 job to fail.
-- Scope the allowance to this existing RPC only; roles, auth, RLS, quotas, values and histories stay unchanged.
-- https://supabase.com/docs/guides/database/postgres/timeouts#function-level
alter function public.alfa_index_inputs() set statement_timeout to '30s';
notify pgrst, 'reload schema';
