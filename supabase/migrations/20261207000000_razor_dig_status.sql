-- Razor clam digs can be tentative (on WDFW's season schedule, waiting on
-- toxin tests) or approved. Only approved digs open razor clams in the app.
-- `cancelled` stays for older app builds, which read only that column; the
-- sync job keeps it equal to (status = 'cancelled').
alter table razor_digs
  add column if not exists status text not null default 'approved'
    check (status in ('approved', 'tentative', 'cancelled'));

update razor_digs set status = 'cancelled' where cancelled and status <> 'cancelled';
