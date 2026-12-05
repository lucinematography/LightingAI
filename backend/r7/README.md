# R8.2 local backend — not deployed

Local implementation; Android/UI and active Render service are unchanged. Requires the existing tested Node 22.23.2 runtime with experimental built-in node:sqlite. No dependency installation.

`service.cjs` exposes the R7-compatible Service implemented in `ledger.cjs`. Existing JWT issuer/audience/HS256 verification remains in unchanged `auth.cjs`. Trusted server configuration must supply identity settings, scene ownership authorization and budgets before deployment. No client mode, price, balance, paid gate or settlement override is accepted by HTTP.

MOCK is the default; TEST is a separate ledger namespace/currency. Both reject a live provider and use only synthetic PNGs labeled as simulator output. PAID uses USD and requires independently open global and service gates, request authorization, verified current price upper bound and independently verified remote durable CAS storage. No real storage evidence or paid activation is configured here. Local SQLite can never satisfy PAID durability.

Reservations and idempotency records are atomically persisted before dispatch. Owner/content and owner/idempotency deduplication prevents repeat dispatch across concurrent submissions. UNKNOWN outcomes keep their reservation. Recovery never automatically retries the provider. Operator settlement requires an injected trusted verifier and attributable billing evidence; there is no public settlement route. A successful paid response is not proof of actual cost: its hold remains until verified settlement.

`provider.cjs` supports the JSON Images Edits contract for gpt-image-2.6-sunburst, with default timeout 45000 ms and maxRetries 0. It makes at most one fetch per dispatch. Model entitlement, current prices and live response compatibility remain unverified. No real calls were made. No provider key is read on startup or included in evidence.

`storage.cjs` provides SQLite CAS with digest and semantic validation, FULL/WAL persistence and fail-closed corruption handling. This is development persistence, not durable Render Free storage. `remote-storage.cjs` implements an HTTPS authenticated atomic-CAS gateway client. The gateway contract is implemented and tested against a local simulator; no actual external gateway has been provisioned, connected or verified. A trusted operator durability attestation is required and must expire. No disk fallback is permitted after remote failure. Hash validation detects corruption, not a malicious trusted storage administrator.

`host.cjs` creates an HTTP server, caps in-flight requests and exposes a provider-free health endpoint and existing /api/r7 routes. CLI starts on loopback only and requires an explicit --database path. No paid or secret environment auto-activation. Example from project root (creates only a local MOCK database):

    node backend/r7/host.cjs --database outputs/local-mock.sqlite

The legacy deployed /api/visual-preview endpoint is not added to this isolated host. Active Render remains unchanged. Existing Android transport and receipt/PDF behavior have not been activated against this backend.

R8.2 evidence and tests: outputs/LIGHTINGAI_R8_2_BACKEND_IMPLEMENTATION. Run existing Python run-final.py there from the project root for the full local suite, including loopback HTTP, actual process restart and network denial. Provider and external-storage scenarios use local simulators. Never describe their passing results as production or device compatibility.

Production prerequisites: verified long-lived external transactional storage, trusted identity and project ACL wiring, verified model/account/price bound, operator settlement policy, secrets provisioning, retention and backup policy, staging deployment and a separately approved bounded live test. No deployment, live test or purchases are authorized by this implementation.

## R8.3 PostgreSQL transport (local implementation; activation blocked)

`PostgresStorage` in `postgres-storage.cjs` implements the existing ledger CAS interface against PostgreSQL. `PsqlExecutor` executes SQL through an explicitly configured existing psql binary, with stdin SQL, no shell, no ambient credentials/service files, bounded output/time and no retries. No npm driver was installed. Native psql and its runtime libraries must already exist in a future deployment; their presence on the current Render runtime is UNVERIFIED. The CLI design launches one connection/process per operation, so production throughput requires measurement; it is not a pooled implementation.

Use server-only configuration and constructors:

    const {PsqlExecutor}=require('./psql-executor.cjs');
    const {PostgresStorage}=require('./postgres-storage.cjs');
    const {createHost}=require('./host.cjs');
    const executor=new PsqlExecutor(approvedServerConfig);
    const storage=new PostgresStorage({executor,evidence:verifiedOperatorEvidence});
    await storage.assertAvailable();
    const host=createHost({storage,mode:'MOCK',auth:approvedAuthConfig});

This wiring does not start a listener or run migrations automatically. The existing CLI remains local SQLite MOCK. `config/postgres.example.json` contains placeholders, no credentials and no deployment activation. Remote access requires explicit `allowRemote:true` and TLS `verify-full` (including same-region private hosts for this transport). No connection URL/password is accepted; an explicitly approved libpq passfile may be referenced without being copied or logged.

Run `postgres-admin.cjs` migrate/rollback functions only from an approved operator workflow with `{approved:true}` and a dedicated database/role. They load `migrations/001-up.sql` and `001-down.sql`. Startup and HTTP never call them. Up refuses any existing schema; it does not adopt/reset data or migrate old SQLite data. Down refuses a nonempty/versioned ledger and uses no CASCADE; after financial use retain schema/data and roll application code back separately. Owner migration role and runtime role with SELECT/UPDATE only must be provisioned in a separately approved activation step. Scripts are not permissions to execute against the active Render database.

One singleton row atomically stores budgets, request IDs, idempotency keys, holds, results and events together. Conditional UPDATE on version runs in a transaction with synchronous_commit=on; missing schema/row, bad SHA or unsafe durability settings fail closed. A lost COMMIT acknowledgement is UNKNOWN, never an automatic provider retry. UTF-8 JSON text preserves digest serialization order. PAID additionally probes database availability after reservation and before dispatch; global and service gates, price policy and permit remain mandatory. PostgreSQL proof is accepted only with trusted expiring evidence; local executors cannot self-qualify as independently durable remote storage. No real proof is configured here.

R8.3 verification: output folder LIGHTINGAI_R8_3_BACKEND_COMPLETION. Installed psql 18.7 can execute, but installed PostgreSQL server bootstrap lacks share/postgres.bki and initdb reports a restricted-token error. Real PostgreSQL transaction/restart/migration tests therefore remain explicitly SKIPPED, not passing. Tests using a transport double prove adapter/ledger boundary behavior only; real database SQL/locking/WAL/rollback remain UNVERIFIED. No active Render DB SQL or migrations were executed.
