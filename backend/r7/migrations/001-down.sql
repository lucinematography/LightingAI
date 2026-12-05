-- Refuse rollback once any ledger update occurred. No CASCADE/data destruction.
SET client_min_messages=warning;
BEGIN;
SET LOCAL statement_timeout='10000ms';
SET LOCAL lock_timeout='3000ms';
SET LOCAL synchronous_commit=on;
DO $$ BEGIN PERFORM pg_advisory_xact_lock(18826083); END $$;
LOCK TABLE lightingai_r7_v1.ledger IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF (SELECT count(*) FROM lightingai_r7_v1.schema_meta)!=1
 OR NOT EXISTS (SELECT 1 FROM lightingai_r7_v1.schema_meta WHERE schema_version=1)
 OR (SELECT count(*) FROM lightingai_r7_v1.ledger)!=1
 OR NOT EXISTS (SELECT 1 FROM lightingai_r7_v1.ledger WHERE id=1 AND version=0 AND payload='null'
 AND digest='74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b')
 THEN RAISE EXCEPTION 'nonempty or incompatible ledger: retain data'; END IF;
END $$;
DROP TABLE lightingai_r7_v1.ledger;
DROP TABLE lightingai_r7_v1.schema_meta;
DROP SCHEMA lightingai_r7_v1 RESTRICT;
COMMIT;
SELECT json_build_object('ok',true,'rolledBack',1);
