-- Adds the two cheque checks from the Jotform sheet. Run once in the Supabase SQL editor.
begin;

alter table private.col_payments
  add column if not exists chk_words_figures_ok boolean not null default false,
  add column if not exists chk_no_overwriting_ok boolean not null default false;

do $mig$
declare
  src text := pg_get_functiondef((select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                  where n.nspname = 'private' and p.proname = 'col_add_visit_core'));
  cols constant text := 'chk_company_ok, large_amount_confirmed,';
  vals constant text := 'coalesce((p_payment->>''chk_company_ok'')::boolean, false),';
begin
  if position('chk_words_figures_ok' in src) > 0 then return; end if;
  if position(cols in src) = 0 or position(vals in src) = 0 then
    raise exception 'col_add_visit_core has changed, nothing was applied';
  end if;
  src := replace(src, cols, 'chk_company_ok, chk_words_figures_ok, chk_no_overwriting_ok, large_amount_confirmed,');
  src := replace(src, vals, vals
    || ' coalesce((p_payment->>''chk_words_figures_ok'')::boolean, false),'
    || ' coalesce((p_payment->>''chk_no_overwriting_ok'')::boolean, false),');
  execute src;
end
$mig$;

commit;
