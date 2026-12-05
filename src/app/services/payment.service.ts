import { HttpClient, HttpContext, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, TimeoutError, catchError, defer, exhaustMap, finalize, retry, tap, throwError, timer } from 'rxjs';
import { REQUEST_TIMEOUT_MS } from '../interceptors/timeout.interceptor';
import {
  AuditEntry,
  FAST_FORWARD_TIMEOUT_MS,
  MAX_RETRIES,
  PAYMENT_ENDPOINT,
  PAYMENT_TIMEOUT_MS,
  PaymentFailure,
  PaymentReceipt,
  PaymentRequest,
  StatusCheckResult,
} from '../models/payment.model';
import { DemoControlService } from './demo-control.service';

/** Only timeouts and transient gateway errors are safe to retry (same Idempotency-Key). */
export function isRetryable(err: unknown): boolean {
  if (err instanceof TimeoutError) return true;
  return err instanceof HttpErrorResponse && [502, 503, 504].includes(err.status);
}

function describe(err: unknown): string {
  if (err instanceof TimeoutError) return 'client timeout, request aborted via AbortController';
  if (err instanceof HttpErrorResponse) return `HTTP ${err.status} ${err.statusText}`.trim();
  return 'unexpected error';
}

export function classifyPaymentError(err: unknown, key: string): PaymentFailure {
  if (err instanceof TimeoutError) {
    return {
      kind: 'client-timeout',
      severity: 'warning',
      title: 'Payment status unconfirmed',
      message:
        'The bank did not confirm in time, so this transfer may still complete. Do not send it again yet. ' +
        'Check its status with the reference below first to avoid a duplicate debit.',
      referenceId: key,
    };
  }

  if (err instanceof HttpErrorResponse) {
    const serverMessage = (err.error as { message?: string } | null)?.message;
    switch (err.status) {
      case 504:
      case 408:
        return {
          kind: 'gateway-timeout',
          severity: 'warning',
          title: 'Bank gateway timed out',
          message:
            'The bank gateway took too long to respond. The transfer may or may not have gone through. ' +
            'Wait, then check its status with the reference below before sending again.',
          referenceId: err.headers?.get('X-Request-Id') ?? key,
        };
      case 502:
      case 503:
        return {
          kind: 'gateway-unavailable',
          severity: 'warning',
          title: 'Bank gateway unavailable',
          message: 'The gateway stayed unavailable after two retries. Check the transfer status with the reference below before sending again.',
          referenceId: key,
        };
      case 500:
        return {
          kind: 'server-error',
          severity: 'error',
          title: 'Payment service error',
          message: 'The payment service hit an internal error. No debit was completed. You can safely try again.',
          referenceId: null,
        };
      case 400:
        return {
          kind: 'validation',
          severity: 'error',
          title: 'Check the payment details',
          message: serverMessage ?? 'One or more fields are invalid. Review the recipient and amount, then try again.',
          referenceId: null,
        };
      case 422:
        return {
          kind: 'validation',
          severity: 'error',
          title: 'Payment can’t be processed',
          message: serverMessage ?? 'The bank rejected this transfer. Review the details and try again.',
          referenceId: null,
        };
      case 401:
        return {
          kind: 'unauthorized',
          severity: 'error',
          title: 'Session expired',
          message: 'Sign in again to continue. Your transfer was not sent.',
          referenceId: null,
        };
      case 0:
        return {
          kind: 'offline',
          severity: 'error',
          title: 'No connection',
          message: 'We couldn’t reach the payment service. Check your internet connection and try again. No debit was made.',
          referenceId: null,
        };
    }
  }

  return {
    kind: 'unknown',
    severity: 'error',
    title: 'Something went wrong',
    message: 'The payment could not be completed. Check your account activity before trying again.',
    referenceId: key,
  };
}

@Injectable({ providedIn: 'root' })
export class PaymentService {
  private readonly http = inject(HttpClient);
  private readonly demo = inject(DemoControlService);

  /** Layer 2 of duplicate-click prevention: every click goes through this Subject + exhaustMap. */
  private readonly submit$ = new Subject<PaymentRequest>();
  private startedAt = performance.now();
  private auditSeq = 0;

  readonly isProcessing = signal(false);
  readonly retryAttempt = signal(0);
  readonly attemptCount = signal(0);
  readonly elapsedMs = signal(0);
  readonly currentKey = signal<string | null>(null);
  readonly suppressedClicks = signal(0);
  readonly receipt = signal<PaymentReceipt | null>(null);
  readonly failure = signal<PaymentFailure | null>(null);
  readonly audit = signal<AuditEntry[]>([]);
  readonly statusCheck = signal<StatusCheckResult | null>(null);
  readonly checkingStatus = signal(false);

  constructor() {
    const destroyRef = inject(DestroyRef);

    this.submit$
      .pipe(
        // Clicks arriving while an inner request (including its retries) is active are dropped.
        exhaustMap((request) => this.execute(request)),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe();

    this.demo.networkEvents.pipe(takeUntilDestroyed(destroyRef)).subscribe((m) => this.log('info', `[network] ${m}`));
  }

  submit(request: PaymentRequest): void {
    if (this.isProcessing()) {
      this.suppressedClicks.update((n) => n + 1);
      this.log('warn', 'Click ignored: a payment is already in flight');
    }
    this.submit$.next(request);
  }

  checkStatus(key: string): void {
    if (this.checkingStatus()) return;
    this.checkingStatus.set(true);
    this.log('info', `Checking status for ${key}`);
    // No context override: uses the global 10s default timeout.
    this.http
      .get<StatusCheckResult>(`${PAYMENT_ENDPOINT}/status/${key}`)
      .pipe(finalize(() => this.checkingStatus.set(false)))
      .subscribe({
        next: (result) => {
          this.statusCheck.set(result);
          this.log('info', `Status: ${result.status}`);
        },
        error: (err: unknown) => {
          this.statusCheck.set({ status: 'PENDING', message: 'Status check failed. Try again shortly or contact support with your reference.' });
          this.log('error', `Status check failed: ${describe(err)}`);
        },
      });
  }

  dismissFailure(): void {
    this.failure.set(null);
    this.statusCheck.set(null);
  }

  private execute(request: PaymentRequest): Observable<PaymentReceipt> {
    return defer(() => {
      // One key per click; every automatic retry below reuses it.
      const key = crypto.randomUUID();
      this.begin(key);
      const ticker = setInterval(() => this.elapsedMs.set(Math.round(performance.now() - this.startedAt)), 100);

      return this.postPayment(request, key).pipe(
        retry({ count: MAX_RETRIES, delay: (err, retryCount) => this.backoff(err, retryCount) }),
        tap((receipt) => {
          this.receipt.set(receipt);
          this.log('success', `Completed: ${receipt.transactionId}`);
        }),
        catchError((err: unknown) => {
          const failure = classifyPaymentError(err, key);
          this.failure.set(failure);
          this.log(failure.severity === 'warning' ? 'warn' : 'error', `${failure.title} (${failure.kind})`);
          return EMPTY;
        }),
        // Layer 1: the button's [disabled]="isProcessing()" is released here.
        finalize(() => {
          clearInterval(ticker);
          this.elapsedMs.set(Math.round(performance.now() - this.startedAt));
          this.retryAttempt.set(0);
          this.isProcessing.set(false);
          this.log('info', 'Submit re-enabled');
        }),
      );
    });
  }

  private postPayment(request: PaymentRequest, key: string): Observable<PaymentReceipt> {
    // defer => each retry re-subscribes and builds a fresh request with the SAME key.
    return defer(() => {
      const attempt = this.attemptCount() + 1;
      this.attemptCount.set(attempt);
      const timeoutMs = this.demo.fastForward() ? FAST_FORWARD_TIMEOUT_MS : PAYMENT_TIMEOUT_MS;
      this.log('info', `Attempt ${attempt}: POST ${PAYMENT_ENDPOINT} (timeout ${timeoutMs / 1000}s)`);

      return this.http
        .post<PaymentReceipt>(PAYMENT_ENDPOINT, request, {
          headers: new HttpHeaders({ 'Idempotency-Key': key }),
          context: new HttpContext().set(REQUEST_TIMEOUT_MS, timeoutMs),
        })
        .pipe(tap({ error: (err: unknown) => this.log('error', `Attempt ${attempt} failed: ${describe(err)}`) }));
    });
  }

  private backoff(err: unknown, retryCount: number): Observable<number> {
    if (!isRetryable(err)) {
      this.log('error', `Not retrying: ${describe(err)}`);
      return throwError(() => err);
    }
    this.retryAttempt.set(retryCount);
    this.log('warn', `Retry ${retryCount} of ${MAX_RETRIES} in ${retryCount}s, same Idempotency-Key`);
    return timer(retryCount * 1000);
  }

  private begin(key: string): void {
    this.startedAt = performance.now();
    this.isProcessing.set(true);
    this.currentKey.set(key);
    this.attemptCount.set(0);
    this.retryAttempt.set(0);
    this.elapsedMs.set(0);
    this.suppressedClicks.set(0);
    this.receipt.set(null);
    this.failure.set(null);
    this.statusCheck.set(null);
    this.audit.set([]);
    this.log('info', `Idempotency-Key generated: ${key}`);
  }

  private log(level: AuditEntry['level'], message: string): void {
    const entry: AuditEntry = { id: ++this.auditSeq, elapsedMs: Math.round(performance.now() - this.startedAt), level, message };
    this.audit.update((list) => [...list, entry].slice(-200));
  }
}
