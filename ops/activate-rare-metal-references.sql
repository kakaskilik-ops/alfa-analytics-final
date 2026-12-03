-- Only after the checked producer worker and index revision are deployed to this exact ALFA project.
-- Uses the existing hourly worker and daily source lease; does not reset any quota or change other sources.
do $$begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'ALFA target mismatch';end if;
 if not exists(select 1 from public.data_center_sources where id='specmetal-references' and rights_status='approved_private_facts' and min_interval_seconds=86400 and allowed_hosts=array['specmetal.ru'] and metadata->'legalReview'->>'scope'='limited_attributed_private_numerical_research_no_feed_licence') then raise exception 'ALFA rare-reference preflight failed';end if;
 if not exists(select 1 from analytics_internal.automation_state where job='collect-producer-prices' and enabled and min_interval_seconds>=3500) or not exists(select 1 from cron.job where jobname='alfa-producer-prices-hourly') then raise exception 'ALFA existing producer schedule missing';end if;
 update public.data_center_sources set can_collect=true,metadata=jsonb_set(metadata,'{adapterEnabled}','true') where id='specmetal-references';
 update public.data_center_health set mode='remote',adapter_enabled=true where source_id='specmetal-references';
end $$;
-- Roll back only this adapter: set can_collect=false and adapter_enabled=false for specmetal-references.
-- alfa_index_inputs excludes disabled-source records; preserve observations/history and existing producer cron.
