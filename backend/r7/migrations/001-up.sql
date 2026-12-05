-- Operator-only; never run automatically. Use a dedicated approved database/role.
-- Existing schema is deliberately an error: no overwrite/reset/implicit adoption.
SET client_min_messages=warning;
BEGIN;
SET LOCAL statement_timeout='10000ms';
SET LOCAL lock_timeout='3000ms';
SET LOCAL synchronous_commit=on;
DO $$ BEGIN PERFORM pg_advisory_xact_lock(18826083); END $$;
CREATE SCHEMA lightingai_r7_v1;
REVOKE ALL ON SCHEMA lightingai_r7_v1 FROM PUBLIC;
CREATE TABLE lightingai_r7_v1.schema_meta (
 schema_version integer PRIMARY KEY CHECK(schema_version=1)
);
CREATE TABLE lightingai_r7_v1.ledger (
 id smallint PRIMARY KEY CHECK(id=1),
 version bigint NOT NULL CHECK(version>=0 AND version<9007199254740992),
 payload text NOT NULL CHECK(octet_length(payload)<=32000000),
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$')
);
REVOKE ALL ON ALL TABLES IN SCHEMA lightingai_r7_v1 FROM PUBLIC;
INSERT INTO lightingai_r7_v1.schema_meta VALUES(1);
INSERT INTO lightingai_r7_v1.ledger VALUES(1,0,'null','74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b');
COMMIT;
SELECT json_build_object('ok',true,'migration',1);
