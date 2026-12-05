# Enterprise Institutional Payment Portal — Resilient Fullstack Architecture

[![Angular](https://img.shields.io/badge/Angular-21_Zoneless-DD0031?logo=angular)](https://angular.dev)
[![Java](https://img.shields.io/badge/Java-21_LTS-ED8B00?logo=openjdk)](https://openjdk.org)
[![Spring Boot](https://img.shields.io/badge/Spring_Boot-3.4+-6DB33F?logo=springboot)](https://spring.io/projects/spring-boot)
[![Apache Kafka](https://img.shields.io/badge/Apache_Kafka-Event_Driven-231F20?logo=apachekafka)](https://kafka.apache.org)
[![Redis](https://img.shields.io/badge/Redis-Idempotency_Store-DC382D?logo=redis)](https://redis.io)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-ACID_Ledger-4169E1?logo=postgresql)](https://www.postgresql.org)

> **Repository:** [coder-stat920715/payment-portal](https://github.com/coder-stat920715/payment-portal)  
> **Domain:** Institutional Financial Services / Wire & High-Value Payment Processing  
> **Architectural Focus:** End-to-End Timeout Budgeting, Double-Debit Prevention, Idempotent Retries, Reactive Cancellation (`AbortController`), and Sync-to-Async Settlement Resilience.

---

## Table of Contents
1. [Executive Overview & Problem Statement](#1-executive-overview--problem-statement)
2. [Architecture Blueprint: The Four C's (C4 Model)](#2-architecture-blueprint-the-four-cs-c4-model)
   - [Level 1: System Context (C1)](#level-1-system-context-c1)
   - [Level 2: Container Architecture (C2)](#level-2-container-architecture-c2)
   - [Level 3: Component Architecture (C3)](#level-3-component-architecture-c3)
   - [Level 4: Code & Execution Flows (C4)](#level-4-code--execution-flows-c4)
3. [Component & Microservice Specifications (6-Parameter Matrix)](#3-component--microservice-specifications-6-parameter-matrix)
   - [3.1 Angular 21 Zoneless Payment Portal SPA](#31-angular-21-zoneless-payment-portal-spa)
   - [3.2 API Gateway & Edge Security Layer](#32-api-gateway--edge-security-layer)
   - [3.3 Payment Orchestration Microservice](#33-payment-orchestration-microservice)
   - [3.4 Distributed Idempotency & State Cache (Redis)](#34-distributed-idempotency--state-cache-redis)
   - [3.5 Transactional Payment Ledger & Outbox (PostgreSQL)](#35-transactional-payment-ledger--outbox-postgresql)
   - [3.6 Payment Clearing & Settlement Worker (Kafka Consumer)](#36-payment-clearing--settlement-worker-kafka-consumer)
4. [Interactive Demo Scenarios & Running Locally](#4-interactive-demo-scenarios--running-locally)

---

## 1. Executive Overview & Problem Statement

In institutional banking and custody operations, third-party payment rails (SWIFT, Fedwire, CHIPS, ACH) occasionally experience latency spikes exceeding **30 seconds**. Without coordinated frontend-to-backend resilience, slow responses trigger three catastrophic failure modes:
1. **Perceived UI Freeze:** Users assume the application has hung and repeatedly click **Submit**, generating duplicate wire transfers.
2. **Blind Client Retries:** Naive retry logic re-sends `POST /payments` payloads after a client timeout even when the upstream rail has already committed the debit.
3. **Orphaned Backend Threads (Zombie Transactions):** The browser aborts the connection at 30s while backend threads remain blocked for 60s+, causing ledger state divergence.

This solution implements a **deterministic, zero-double-debit fullstack architecture** spanning **Angular 21 (Zoneless + Signals + RxJS)** and a **Java 21 / Spring Boot 3.x event-driven backend**.

---

## 2. Architecture Blueprint: The Four C's (C4 Model)

### Level 1: System Context (C1)
Illustrates how institutional operations users interact with the Payment Portal and how the platform integrates with external identity providers, core banking ledgers, and clearing networks.

```mermaid
C4Context
    title System Context Diagram (C1) - Institutional Payment Portal

    Person(treasuryUser, "Treasury / Operations Analyst", "Initiates and monitors high-value institutional wire transfers.")

    System(paymentSystem, "Institutional Payment Portal", "Resilient fullstack payment platform enforcing idempotency, strict timeout budgets, and real-time status tracking.")

    System_Ext(idp, "Enterprise IdP (OAuth2 / OIDC)", "Authenticates users, issues short-lived JWTs, and enforces RBAC entitlements.")
    System_Ext(paymentRail, "Third-Party Payment Rail", "External clearing network (SWIFT / Fedwire / ACH) with variable 1s-45s latency.")
    System_Ext(coreLedger, "Core Banking General Ledger", "System of record for institutional Nostro/Vostro account balances.")

    Rel(treasuryUser, paymentSystem, "Submits wire transfers & inspects audit trails", "HTTPS / TLS 1.3")
    Rel(paymentSystem, idp, "Validates tokens & MFA claims", "OIDC / JWKS")
    Rel(paymentSystem, paymentRail, "Dispatches idempotent payment instructions", "mTLS / ISO 20022")
    Rel(paymentSystem, coreLedger, "Posts double-entry debit/credit settlements", "Async Kafka / gRPC")
```

---

### Level 2: Container Architecture (C2)
Decomposes the system into runtime deployable containers across the presentation, edge, orchestration, state, and asynchronous clearing tiers.

```mermaid
C4Container
    title Container Diagram (C2) - Fullstack Runtime Architecture

    Person(user, "Operations Analyst", "Browser Client")

    Container_Boundary(frontendBoundary, "Presentation Tier") {
        Container(spa, "Angular 21 Zoneless SPA", "TypeScript 5.8, Angular 21, Signals, RxJS", "Enforces exhaustMap click suppression, 30s fetch timeout, safe retries, and audit UI.")
    }

    Container_Boundary(backendBoundary, "Cloud Native Microservices Tier (EKS / Kubernetes)") {
        Container(gateway, "API Gateway", "Spring Cloud Gateway", "TLS termination, JWT validation, rate limiting, correlation ID injection (28s timeout).")
        Container(orchestrator, "Payment Orchestration Service", "Java 21, Spring Boot 3.4, Resilience4j", "Validates idempotency, manages saga state, enforces 25s TimeLimiter, writes Outbox.")
        Container(worker, "Clearing & Settlement Worker", "Java 21, Spring Boot, Kafka Consumer", "Consumes payment events, invokes external rail with exponential backoff & DLQ.")
        ContainerDb(redis, "Idempotency & Lock Store", "Redis 7 Cluster", "Sub-millisecond atomic SETNX locks and cached response states (24h TTL).")
        ContainerDb(postgres, "Payment Ledger & Outbox DB", "PostgreSQL 16", "ACID source of truth for payment transactions, audit logs, and transactional outbox.")
        ContainerQueue(kafka, "Event Streaming Backbone", "Apache Kafka", "Partitioned topics (payments.initiated, payments.settled, payments.dlq).")
    }

    System_Ext(rail, "External Payment Rail", "Third-Party Payment API")

    Rel(user, spa, "Interacts with UI", "HTTPS")
    Rel(spa, gateway, "POST /api/v1/payments + Idempotency-Key", "HTTPS / Fetch API")
    Rel(gateway, orchestrator, "Routes authenticated request", "HTTP/2 + mTLS")
    Rel(orchestrator, redis, "Atomic lock & state lookup", "RESP / TLS")
    Rel(orchestrator, postgres, "Persists payment + outbox event in 1 ACID tx", "JDBC / HikariCP")
    Rel(postgres, kafka, "CDC / Outbox Relay publishes event", "Kafka Protocol")
    Rel(kafka, worker, "Consumes payment command", "Consumer Group")
    Rel(worker, rail, "Executes clearing request", "mTLS / HTTPS")
```

---

### Level 3: Component Architecture (C3)

#### 3A. Frontend Angular 21 SPA Internal Components
```mermaid
C4Component
    title Component Diagram (C3) - Angular 21 Zoneless Frontend

    Container_Boundary(ngApp, "Angular 21 Application") {
        Component(uiComp, "PaymentTransferComponent", "Standalone Component, OnPush, Signals", "Renders transfer form, disables submit button via Signal, displays amber timeout warnings vs red 500 errors, renders live Audit Log.")
        Component(streamMgr, "Submission Stream Pipeline", "RxJS Subject + exhaustMap", "Drops duplicate clicks while active payment + retries are in flight.")
        Component(paySvc, "PaymentService", "Injectable Service", "Attaches Idempotency-Key UUID, sets 30s HttpContextToken, executes filtered retry(2) with backoff.")
        Component(timeoutInt, "timeoutInterceptor", "HttpInterceptorFn", "Enforces global 10s default timeout or per-request HttpContextToken override via RxJS timeout().")
        Component(mockInt, "mockPaymentInterceptor", "HttpInterceptorFn", "Simulates Normal, >30s Slow Timeout, Transient Recovery, HTTP 500, and HTTP 504 scenarios.")
        Component(fetchBackend, "FetchHttpBackend", "withFetch() + AbortController", "Physically aborts underlying browser socket on RxJS unsubscription/timeout.")
    }

    Rel(uiComp, streamMgr, "Emits { payload, idempotencyKey }")
    Rel(streamMgr, paySvc, "Delegates via exhaustMap()")
    Rel(paySvc, timeoutInt, "Passes HttpRequest + HttpContext")
    Rel(timeoutInt, mockInt, "Applies timeout({ first: 30000 })")
    Rel(mockInt, fetchBackend, "Forwards to network or mock simulator")
```

#### 3B. Backend Payment Orchestration Service Internal Components
```mermaid
C4Component
    title Component Diagram (C3) - Spring Boot Payment Orchestration Service

    Container_Boundary(orchSvc, "Payment Orchestration Microservice (Java 21)") {
        Component(controller, "PaymentController", "Spring Web / Virtual Threads", "Exposes POST /v1/payments and GET /v1/payments/{id}/status; validates Bean Validation & headers.")
        Component(idempGuard, "IdempotencyInterceptor", "Spring HandlerInterceptor / AOP", "Checks Redis SETNX + DB unique key; returns cached 200/202 or 409 Conflict if IN_PROGRESS.")
        Component(domainSvc, "PaymentOrchestrationService", "@Transactional Domain Service", "Coordinates debit reservation, state transitions, and Transactional Outbox persistence.")
        Component(resilienceAdapter, "PaymentRailGatewayAdapter", "Resilience4j", "Wraps sync calls in TimeLimiter (25s), CircuitBreaker, and Bulkhead; falls back to 202 Async.")
        Component(outboxRelay, "OutboxEventPublisher", "Spring Scheduler / Debezium", "Reliably publishes uncommitted outbox rows to Kafka with at-least-once guarantees.")
    }

    Rel(controller, idempGuard, "Intercepts Idempotency-Key")
    Rel(idempGuard, domainSvc, "Proceeds if new key")
    Rel(domainSvc, resilienceAdapter, "Invokes rail or queues async")
    Rel(domainSvc, outboxRelay, "Writes Outbox record in same DB tx")
```

---

### Level 4: Code & Execution Flows (C4)

#### End-to-End Timeout, Safe Retry & Idempotency Sequence
```mermaid
sequenceDiagram
    autonumber
    actor Analyst as Operations Analyst
    participant UI as PaymentTransferComponent<br/>(Angular 21 Signals)
    participant Rx as exhaustMap + PaymentService<br/>(RxJS Pipeline)
    participant Int as timeoutInterceptor<br/>(30s HttpContextToken)
    participant GW as Spring Cloud Gateway<br/>(28s Timeout)
    participant Orch as Payment Orchestrator<br/>(25s TimeLimiter)
    participant Redis as Redis Idempotency Store
    participant DB as PostgreSQL Ledger

    Analyst->>UI: Clicks "Submit Wire Transfer" (x3 rapid clicks)
    UI->>UI: isProcessing.set(true) + generate UUID v4 key
    UI->>Rx: submitTrigger$.next({ payload, key })
    Note over Rx: Clicks #2 & #3 dropped immediately by exhaustMap()

    Rx->>Int: POST /v1/payments [Idempotency-Key: key-123]
    Int->>GW: Fetch request (30s timer starts)
    GW->>Orch: Forward request (28s timer starts)
    Orch->>Redis: SETNX idemp:key-123 "IN_PROGRESS" EX 86400
    Redis-->>Orch: OK (Acquired Lock)
    Orch->>DB: BEGIN TX -> Insert Payment (PENDING) + Outbox

    Note over Orch: Downstream Payment Rail stalls (>25s)
    Orch--xGW: Resilience4j TimeLimiter triggers at 25s -> HTTP 504 Gateway Timeout
    GW--xInt: Propagates HTTP 504 (or Angular aborts at 30s via AbortController)

    Note over Rx: retry({ count: 2, delay: 1000ms }) intercepts 504 / TimeoutError
    UI->>UI: retryAttempt.set(1) -> Shows "Retrying attempt 1/2..."
    Rx->>GW: Retry #1 POST /v1/payments [Same Idempotency-Key: key-123]
    GW->>Orch: Forward Retry #1
    Orch->>Redis: GET idemp:key-123
    Redis-->>Orch: Status = "IN_PROGRESS" (or "COMPLETED")
    Orch-->>GW: HTTP 202 Accepted { status: "PENDING_VERIFICATION", ref: "key-123" }
    GW-->>Int: HTTP 202 Accepted
    Int-->>Rx: Emits PaymentResponse
    Rx->>UI: finalize() -> isProcessing.set(false)
    UI->>Analyst: Displays Amber Verification Banner with Reference ID (No Double Debit)
```

#### Payment Transaction State Machine
```mermaid
stateDiagram-v2
    [*] --> INITIATED: Client generates Idempotency-Key
    INITIATED --> IN_PROGRESS: Redis SETNX acquired & DB row inserted
    IN_PROGRESS --> COMPLETED: Downstream rail confirms settlement (<25s)
    IN_PROGRESS --> PENDING_VERIFICATION: Timeout (>25s/30s) -> Routed to Kafka async worker
    IN_PROGRESS --> FAILED_RETRIABLE: Transient 502/503/504 -> Auto-retry with same key
    IN_PROGRESS --> FAILED_TERMINAL: HTTP 400/422/500 -> Zero retries, no debit
    PENDING_VERIFICATION --> COMPLETED: Kafka worker reconciles rail confirmation
    PENDING_VERIFICATION --> REVERSED: Rail confirms failure -> Compensating ledger credit
    FAILED_RETRIABLE --> IN_PROGRESS: Retry attempt (max 2)
    FAILED_RETRIABLE --> PENDING_VERIFICATION: Retries exhausted -> User warned to verify status
```

---

## 3. Component & Microservice Specifications (6-Parameter Matrix)

### 3.1 Angular 21 Zoneless Payment Portal SPA

| Parameter | Architectural Specification |
| :--- | :--- |
| **1. Primary Purpose & Key Responsibilities** | Provides the institutional user interface for initiating wire transfers, inspecting real-time request lifecycles, preventing duplicate form submissions, and differentiating transient latency warnings from hard server failures. Manages reactive UI state without `zone.js` overhead. |
| **2. Measuring Success (KPIs)** | • **Duplicate Submission Rate:** `0.00%` duplicate API calls per user click burst.<br>• **Interaction to Next Paint (INP):** `< 50 ms` via zoneless `OnPush` Signal updates.<br>• **Clean Socket Abort Rate:** `100%` of client timeouts trigger `AbortController.abort()`.<br>• **Unit Test Coverage:** `>= 90%` branch coverage across interceptors and RxJS error paths in Vitest. |
| **3. Data Flow, Response Times & Failure Impact** | • **Data Flow:** User click $\rightarrow$ `Subject` $\rightarrow$ `exhaustMap` $\rightarrow$ `PaymentService` (`Idempotency-Key` + `HttpContextToken(30_000)`) $\rightarrow$ `timeoutInterceptor` $\rightarrow$ `FetchHttpBackend` $\rightarrow$ Spring Cloud Gateway.<br>• **Response Times:** UI feedback `< 16 ms` (1 frame); normal API round-trip `< 1.5s`; client timeout ceiling `30,000 ms` + max `3,000 ms` backoff.<br>• **Failure Impact:** If client times out at 30s, UI renders an amber **Delayed Response Warning** with the `Idempotency-Key` reference ID, blocking accidental re-submission until status is verified. |
| **4. Technologies, Advantages & Limitations** | • **Technologies:** Angular 21 (Standalone, Zoneless), TypeScript 5.8, Angular Signals (`signal`, `computed`), RxJS 7.8 (`exhaustMap`, `timeout`, `retry`, `catchError`, `finalize`), `withFetch()`, Vitest.<br>• **Advantages:** Eliminates Zone.js monkey-patching overhead; native `AbortController` cancels in-flight network sockets; `HttpContextToken` avoids polluting HTTP headers with timeout metadata.<br>• **Limitations:** Browser tab close/refresh clears in-memory Signals (mitigated by persisting pending `Idempotency-Key` references in `sessionStorage` and querying `/status` on reload). |
| **5. Scalability & Performance Targets** | • **Bundle Size:** `< 180 KB` initial gzipped bundle via tree-shakable functional interceptors and standalone components.<br>• **Concurrency:** Handles arbitrary rapid click bursts (`100+ clicks/sec`) with zero memory leaks via `takeUntilDestroyed(DestroyRef)`.<br>• **CDN Delivery:** Static assets served via edge CDN with immutable cache headers (`max-age=31536000`). |
| **6. Security, Reliability & Compliance** | • **Security:** Strict Content Security Policy (CSP), zero sensitive PII/account numbers stored in `localStorage`, short-lived memory-held OAuth2 access tokens, CSRF protection.<br>• **Reliability:** Deterministic error classification (`TimeoutError` vs `504` vs `500` vs `4xx`) ensures operators never misinterpret a timeout as a failed debit.<br>• **Compliance:** Every submission generates a client-side `AuditEntry` timestamped in UTC with correlation/idempotency keys for operational auditability. |

---

### 3.2 API Gateway & Edge Security Layer

| Parameter | Architectural Specification |
| :--- | :--- |
| **1. Primary Purpose & Key Responsibilities** | Acts as the single ingress perimeter for all payment API traffic. Enforces TLS 1.3 termination, OAuth2/OIDC JWT signature verification, distributed rate limiting, header sanitization, correlation ID propagation (`X-Correlation-ID`), and outer edge timeout enforcement. |
| **2. Measuring Success (KPIs)** | • **Gateway Overhead Latency:** `p99 < 8 ms` added to upstream service calls.<br>• **Unauthorized Request Rejection:** `100%` of malformed/expired JWTs blocked at edge (`401/403`).<br>• **Availability:** `99.995%` uptime across multi-AZ deployments. |
| **3. Data Flow, Response Times & Failure Impact** | • **Data Flow:** Angular SPA (`HTTPS`) $\rightarrow$ WAF / Load Balancer $\rightarrow$ Spring Cloud Gateway filters (Auth $\rightarrow$ RateLimit $\rightarrow$ HeaderValidation) $\rightarrow$ Payment Orchestration Service (`mTLS`).<br>• **Response Times:** Edge timeout configured to **`28,000 ms`** (strictly lower than Angular's `30,000 ms` timeout so the gateway returns a structured `504 Gateway Timeout` JSON body before the browser severs the TCP socket).<br>• **Failure Impact:** Gateway outage halts external ingress (`503 Service Unavailable`); in-flight backend transactions continue safely via Kafka without data loss. |
| **4. Technologies, Advantages & Limitations** | • **Technologies:** Spring Cloud Gateway (Netty non-blocking event loop), Redis Token-Bucket Rate Limiter, OAuth2 Resource Server (JWKS).<br>• **Advantages:** Reactive non-blocking I/O handles tens of thousands of concurrent waiting connections during downstream rail slowdowns without thread exhaustion.<br>• **Limitations:** Cannot inspect deep business payload semantics without buffering request bodies (kept lightweight by delegating domain validation to the Orchestrator). |
| **5. Scalability & Performance Targets** | • **Throughput:** `15,000+ requests/sec` sustained.<br>• **Concurrent Connections:** `50,000+` concurrent open HTTP/2 streams during upstream latency spikes.<br>• **Auto-Scaling:** Kubernetes HPA scaling on CPU (`> 65%`) and active Netty connection count. |
| **6. Security, Reliability & Compliance** | • **Security:** Mutual TLS (`mTLS`) to internal microservices; enforces mandatory presence of `Idempotency-Key` UUID v4 header on all `POST /payments` routes; strips internal debug headers.<br>• **Reliability:** Circuit breaking on upstream service unhealthiness with standardized RFC 7807 `ProblemDetail` error responses.<br>• **Compliance:** PCI-DSS network segmentation perimeter; full access logging shipped to SIEM (Splunk/OpenTelemetry). |

---

### 3.3 Payment Orchestration Microservice

| Parameter | Architectural Specification |
| :--- | :--- |
| **1. Primary Purpose & Key Responsibilities** | Core domain microservice responsible for payment validation, idempotency enforcement, account limit checks, double-entry ledger reservation, Resilience4j timeout/circuit-breaker management, and atomic Transactional Outbox publishing. |
| **2. Measuring Success (KPIs)** | • **Double-Debit Incidents:** `0` across all retry and timeout scenarios.<br>• **Orchestration Latency (Sync Path):** `p50 < 120 ms`, `p95 < 450 ms` (excluding external rail latency).<br>• **TimeLimiter Enforcement Accuracy:** `100%` of upstream calls exceeding `25,000 ms` cleanly transition to `202 Accepted` async tracking. |
| **3. Data Flow, Response Times & Failure Impact** | • **Data Flow:** Gateway $\rightarrow$ `IdempotencyInterceptor` (Redis) $\rightarrow$ `PaymentOrchestrationService` (`@Transactional` PostgreSQL write + Outbox row) $\rightarrow$ `PaymentRailGatewayAdapter` (`Resilience4j TimeLimiter 25s`) $\rightarrow$ Response (`200 OK` or `202 Accepted`).<br>• **Response Times:** Internal TimeLimiter set to **`25,000 ms`** (ensuring `25s Orchestrator < 28s Gateway < 30s Angular`).<br>• **Failure Impact:** If downstream rail exceeds 25s, Orchestrator catches `TimeoutException`, marks payment `PENDING_VERIFICATION`, hands off to Kafka Clearing Worker, and returns `202 Accepted` so Angular stops retrying and displays a safe tracking state. |
| **4. Technologies, Advantages & Limitations** | • **Technologies:** Java 21 (Virtual Threads / Project Loom), Spring Boot 3.4, Spring Data JPA, Resilience4j (`TimeLimiter`, `CircuitBreaker`, `Bulkhead`), Micrometer / OpenTelemetry.<br>• **Advantages:** Java 21 Virtual Threads allow high-concurrency blocking I/O without reactive code complexity; Resilience4j prevents cascading thread pool exhaustion.<br>• **Limitations:** Sync-to-async fallback (`202 Accepted`) requires clients or workers to reconcile final settlement status asynchronously. |
| **5. Scalability & Performance Targets** | • **Throughput:** `3,000 TPS` per pod; horizontally scalable to `30,000+ TPS`.<br>• **JVM Warmup & GC:** ZGC / G1GC tuned for `< 10 ms` max pause times.<br>• **Connection Pooling:** HikariCP sized dynamically (`pool_size = 20` per pod) matched to PostgreSQL connection limits. |
| **6. Security, Reliability & Compliance** | • **Security:** Service-to-service SPIFFE/mTLS authentication; field-level encryption (AES-256-GCM) for sensitive beneficiary IBAN/account fields; RBAC method-level security (`@PreAuthorize`).<br>• **Reliability:** Dual-layer idempotency (Redis fast path + PostgreSQL `UNIQUE` constraint fallback if Redis fails).<br>• **Compliance:** Immutable audit trail (`WHO`, `WHAT`, `WHEN`, `Idempotency-Key`, `Correlation-ID`) compliant with SOX, ISO 20022, and FFIEC guidelines. |

---

### 3.4 Distributed Idempotency & State Cache (Redis)

| Parameter | Architectural Specification |
| :--- | :--- |
| **1. Primary Purpose & Key Responsibilities** | Provides sub-millisecond distributed locking and request deduplication using atomic `SET key value NX EX 86400` operations so concurrent retries carrying the same `Idempotency-Key` never execute duplicate business logic. |
| **2. Measuring Success (KPIs)** | • **Lookup / Lock Latency:** `p99 < 2 ms`.<br>• **Cache Hit Accuracy:** `100%` of duplicate retry requests within 24h served from idempotency cache.<br>• **Availability:** `99.999%` via multi-AZ Redis Cluster with automatic failover. |
| **3. Data Flow, Response Times & Failure Impact** | • **Data Flow:** Orchestrator receives `Idempotency-Key` $\rightarrow$ Executes atomic `SETNX` in Redis $\rightarrow$ Stores state (`IN_PROGRESS` $\rightarrow$ serialized JSON response `COMPLETED` / `PENDING_VERIFICATION`).<br>• **Response Times:** Socket timeout `150 ms`; command execution `< 1 ms`.<br>• **Failure Impact:** If Redis is unreachable, Orchestrator degrades gracefully to PostgreSQL's `UNIQUE(idempotency_key)` constraint (higher latency ~15ms, zero loss of idempotency safety). |
| **4. Technologies, Advantages & Limitations** | • **Technologies:** Redis 7.x Enterprise / AWS ElastiCache Cluster (6 nodes: 3 primaries + 3 replicas), Lettuce Java client.<br>• **Advantages:** Single-threaded atomic command execution eliminates race conditions between simultaneous clicks/retries.<br>• **Limitations:** In-memory storage requires bounded TTL (`24 hours`), after which long-term deduplication relies on the PostgreSQL ledger table. |
| **5. Scalability & Performance Targets** | • **Throughput:** `100,000+ ops/sec` across hash-slot partitioned shards.<br>• **Memory Footprint:** ~1 KB per idempotency record (`10M payments/day` $\approx$ `10 GB` RAM). |
| **6. Security, Reliability & Compliance** | • **Security:** TLS 1.3 in-transit encryption, Redis ACLs restricting commands per microservice, `AUTH` password rotation via Secrets Manager.<br>• **Reliability:** Append-Only File (`AOF everysec`) persistence + cross-AZ replica promotion in `< 3 seconds`.<br>• **Compliance:** Stores only non-PII transaction state hashes and response metadata (zero raw credentials or PII). |

---

### 3.5 Transactional Payment Ledger & Outbox (PostgreSQL)

| Parameter | Architectural Specification |
| :--- | :--- |
| **1. Primary Purpose & Key Responsibilities** | Serves as the ACID-compliant system of record for payment orders, double-entry ledger postings, permanent idempotency constraints, and the **Transactional Outbox** table guaranteeing atomic DB commit + Kafka event emission. |
| **2. Measuring Success (KPIs)** | • **Commit Latency:** `p95 < 15 ms`, `p99 < 35 ms`.<br>• **Data Durability:** `RPO = 0` (Zero committed transaction loss via synchronous multi-AZ replication).<br>• **Constraint Enforcement:** `0` duplicate `idempotency_key` rows permitted at storage engine level. |
| **3. Data Flow, Response Times & Failure Impact** | • **Data Flow:** Orchestrator executes single local ACID transaction: `INSERT INTO payments` + `INSERT INTO ledger_entries` + `INSERT INTO outbox_events` $\rightarrow$ `COMMIT`.<br>• **Response Times:** Query execution `< 10 ms`; statement timeout `3,000 ms`.<br>• **Failure Impact:** Primary node failure triggers automatic RDS/Patroni failover in `< 15 seconds`; Orchestrator returns `503` during failover so Angular safely retries with backoff. |
| **4. Technologies, Advantages & Limitations** | • **Technologies:** PostgreSQL 16, Declarative Range Partitioning (by `created_at` month), Debezium CDC / Outbox Relay.<br>• **Advantages:** Eliminates dual-write inconsistency between database and Kafka; strict relational invariants (`CHECK (amount > 0)`).<br>• **Limitations:** Vertical write ceiling on a single primary shard (mitigated via time-based partitioning and read replicas for status/audit queries). |
| **5. Scalability & Performance Targets** | • **Write Throughput:** `5,000+ ACID transactions/sec` on provisioned NVMe IOPS (`32,000 IOPS`).<br>• **Data Retention:** Hot partition (90 days) in NVMe; cold partitions archived to S3 Parquet for 7-year regulatory retention. |
| **6. Security, Reliability & Compliance** | • **Security:** Transparent Data Encryption (TDE) via KMS, TLS-only connections, Row-Level Security (RLS), and least-privilege DB roles (`DML`-only for app user, no `DROP/TRUNCATE`).<br>• **Reliability:** Point-in-Time Recovery (PITR) to any second within 35 days; automated daily snapshots.<br>• **Compliance:** Full SOX & banking audit compliance with append-only ledger tables (reversals performed via compensating entries, never `DELETE`/`UPDATE` on settled amounts). |

---

### 3.6 Payment Clearing & Settlement Worker (Kafka Consumer)

| Parameter | Architectural Specification |
| :--- | :--- |
| **1. Primary Purpose & Key Responsibilities** | Decouples slow third-party payment rails from user-facing HTTP threads. Consumes `payments.initiated` events from Kafka, executes downstream rail calls with durable exponential backoff, reconciles `PENDING_VERIFICATION` payments, and routes poison messages to a Dead-Letter Queue (DLQ). |
| **2. Measuring Success (KPIs)** | • **Consumer Lag:** `< 500 messages` (`< 2 seconds` end-to-end processing delay under normal rail conditions).<br>• **Settlement Reconciliation Accuracy:** `100%` of timed-out sync requests resolved to terminal `COMPLETED` or `REVERSED` state.<br>• **DLQ Resolution SLA:** `100%` of DLQ events alerted within `60 seconds`. |
| **3. Data Flow, Response Times & Failure Impact** | • **Data Flow:** Kafka (`payments.initiated`) $\rightarrow$ Clearing Worker $\rightarrow$ External Payment Rail (`mTLS`) $\rightarrow$ Updates PostgreSQL status $\rightarrow$ Publishes `payments.settled` event.<br>• **Response Times:** External rail socket timeout `45,000 ms`; retry schedule `5s -> 30s -> 2m -> 10m` via non-blocking Kafka retry topics.<br>• **Failure Impact:** If external rail is down for 15 minutes, messages safely buffer in Kafka without impacting Angular UI responsiveness or exhausting Orchestrator threads. |
| **4. Technologies, Advantages & Limitations** | • **Technologies:** Java 21, Spring Kafka, Spring Boot, Resilience4j CircuitBreaker, Apache Avro / JSON Schema Registry.<br>• **Advantages:** Absorbs downstream third-party latency spikes gracefully; non-blocking retry topics prevent head-of-line blocking.<br>• **Limitations:** Eventual consistency requires UI status polling or Server-Sent Events (SSE) for delayed settlements. |
| **5. Scalability & Performance Targets** | • **Throughput:** Horizontally scales up to Kafka topic partition count (`24 partitions` = `24 parallel worker instances`).<br>• **Recovery Rate:** Drains `100,000` backlogged messages in `< 3 minutes` once a degraded payment rail recovers. |
| **6. Security, Reliability & Compliance** | • **Security:** mTLS + Hardware Security Module (HSM) payload signing for ISO 20022 bank rail messages; Kafka SASL/SCRAM + TLS encryption.<br>• **Reliability:** Manual offset acknowledgment (`AckMode.MANUAL_IMMEDIATE`) only after PostgreSQL ledger state is durably updated.<br>• **Compliance:** Complete lineage from initial UI `Idempotency-Key` to external bank rail UETR (Unique End-to-End Transaction Reference). |

---

## 4. Interactive Demo Scenarios & Running Locally

### Prerequisites
- **Node.js:** `v22+` & **Angular CLI:** `v21+`
- **Java:** `JDK 21` & **Maven:** `3.9+` (for fullstack backend mode)

### Quick Start (Frontend + Built-In Scenario Simulator)
```bash
git clone https://github.com/coder-stat920715/payment-portal.git
cd payment-portal
npm install
ng serve
```
Navigate to `http://localhost:4200` and use the **Scenario Simulator Selector** (with optional **3s Fast-Forward Mode** for live demos):

| Scenario | Simulated Backend Behavior | Expected Angular 21 UI & RxJS Outcome |
| :--- | :--- | :--- |
| **A. Normal Success** | Returns `200 OK` in `1.2s` | `exhaustMap` blocks duplicate clicks; receipt rendered; button re-enabled via `finalize()`. |
| **B. Slow API (>30s Timeout)** | Delays `35s` on all attempts | RxJS `timeout({ first: 30_000 })` aborts fetch socket, triggers `retry(2)` with same `Idempotency-Key`, then renders **Amber Warning Banner** advising status check. |
| **C. Transient Timeout $\rightarrow$ Recovery** | Times out on Attempt 1; succeeds on Retry 1 | Displays *"Retrying attempt 1/2..."*, then settles cleanly with `200 OK` using the original `Idempotency-Key`. |
| **D. Internal Server Error (500)** | Returns `HTTP 500` in `800ms` | Retry predicate skips retries immediately; renders **Red Error Banner** confirming no debit occurred. |
| **E. Gateway Timeout (504)** | Returns `HTTP 504` | Differentiated from `500`; treated as upstream timeout warning with reference ID tracking. |

### Running Vitest Unit Tests
```bash
npx vitest run
```