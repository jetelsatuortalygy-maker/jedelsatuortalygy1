-- Checks after a restore (docs/ops/backup-restore.md, AT26). Every line must say ok.
\pset footer off
\pset tuples_only on
SELECT 'recovery finished          ' || CASE WHEN NOT pg_is_in_recovery() THEN 'ok' ELSE 'FAIL' END;
SELECT 'ledger balanced            ' || CASE WHEN coalesce(sum(amount_tiyn), 0) = 0 THEN 'ok' ELSE 'FAIL sum=' || sum(amount_tiyn) END FROM postings;
SELECT 'entries balanced           ' || CASE WHEN count(*) = 0 THEN 'ok' ELSE 'FAIL ' || count(*) || ' entries' END
  FROM (SELECT entry_id FROM postings GROUP BY entry_id HAVING sum(amount_tiyn) <> 0) x;
SELECT 'one winner per auction     ' || CASE WHEN count(*) = 0 THEN 'ok' ELSE 'FAIL ' || count(*) END
  FROM (SELECT auction_id FROM deals WHERE status NOT IN ('COMPLETED','SELLER_REFUSED','SELLER_BANNED_SILENCE','BUYER_DEFAULTED') GROUP BY auction_id HAVING count(*) > 1) x;
SELECT 'personal data readable     ' || CASE WHEN count(*) = count(iin_enc) OR count(*) = 0 THEN 'ok' ELSE 'check' END FROM person_profiles WHERE iin_hash IS NOT NULL;
\echo
\echo 'Data in the restored copy:'
SELECT format('  %-22s %s', t, n) FROM (
  SELECT 'users' t, count(*) n FROM users UNION ALL
  SELECT 'lots', count(*) FROM lots UNION ALL
  SELECT 'auctions', count(*) FROM auctions UNION ALL
  SELECT 'bids', count(*) FROM bids UNION ALL
  SELECT 'deals', count(*) FROM deals UNION ALL
  SELECT 'journal entries', count(*) FROM journal_entries UNION ALL
  SELECT 'files', count(*) FROM files UNION ALL
  SELECT 'audit events', count(*) FROM audit_events) c;
SELECT '  last audit event         ' || coalesce(to_char(max(at) AT TIME ZONE 'Asia/Almaty', 'YYYY-MM-DD HH24:MI:SS') || ' (Almaty)', 'none') FROM audit_events;
SELECT '  last accepted bid        ' || coalesce(to_char(max(accepted_at) AT TIME ZONE 'Asia/Almaty', 'YYYY-MM-DD HH24:MI:SS') || ' (Almaty)', 'none') FROM bids;
