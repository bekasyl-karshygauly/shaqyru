-- Orders deleted by the clients themselves. The organizer sees a short record in the
-- cabinet until it is dismissed or 30 days old. Phone and e-mail are left out on purpose:
-- the client has deleted them together with the invitation, as /privacy promises.
create table public.shq_deleted_orders (
  id text primary key,
  names text not null,
  client text not null,
  status text not null,
  archived boolean not null default false,
  price integer,
  submitted_at timestamptz,
  deleted_at timestamptz not null
);
create index shq_deleted_orders_deleted_at on public.shq_deleted_orders(deleted_at);
alter table public.shq_deleted_orders enable row level security;
revoke all on public.shq_deleted_orders from public, anon, authenticated;
grant select, insert, delete on public.shq_deleted_orders to service_role;
