export const PAYMENT_ENDPOINT = '/api/payments';
export const PAYMENT_TIMEOUT_MS = 30_000;
export const FAST_FORWARD_TIMEOUT_MS = 3_000;
export const MAX_RETRIES = 2;
/** Mock backend rejects larger amounts with a 422 so the validation UI can be demoed. */
export const DAILY_LIMIT = 25_000;

export interface PaymentRequest {
  fromAccount: string;
  toAccount: string;
  amount: number;
  currency: string;
  memo: string;
}

export interface PaymentReceipt {
  transactionId: string;
  status: 'COMPLETED';
  amount: number;
  currency: string;
  toAccount: string;
  processedAt: string;
  idempotencyKey: string;
}

export interface StatusCheckResult {
  status: 'COMPLETED' | 'PENDING' | 'NOT_PROCESSED';
  message: string;
}

export type FailureKind =
  | 'client-timeout'
  | 'gateway-timeout'
  | 'gateway-unavailable'
  | 'server-error'
  | 'validation'
  | 'unauthorized'
  | 'offline'
  | 'unknown';

export interface PaymentFailure {
  kind: FailureKind;
  severity: 'warning' | 'error';
  title: string;
  message: string;
  /** Idempotency-Key to quote when verifying status. Null when no debit can have happened. */
  referenceId: string | null;
}

export interface AuditEntry {
  id: number;
  /** Milliseconds since the submission started. */
  elapsedMs: number;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
}

export type ScenarioId = 'A' | 'B' | 'C' | 'D' | 'E';

export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
}

export const SCENARIOS: readonly Scenario[] = [
  { id: 'A', label: 'A · Normal success', description: '200 OK after 1.2s. Amounts over 25,000 return a 422.' },
  { id: 'B', label: 'B · Slow API (> 30s)', description: 'Every attempt hangs 35s: timeout, 2 retries, then the amber warning.' },
  { id: 'C', label: 'C · Timeout, then recovery', description: 'Attempt 1 times out; the retry succeeds with the same key.' },
  { id: 'D', label: 'D · Server error (500)', description: '500 after 0.8s. No retries; red error banner.' },
  { id: 'E', label: 'E · Gateway timeout (504)', description: '504 on every attempt: retried twice, then the gateway warning.' },
];
