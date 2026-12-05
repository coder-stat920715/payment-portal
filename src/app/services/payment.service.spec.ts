import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { timeoutInterceptor } from '../interceptors/timeout.interceptor';
import { PAYMENT_ENDPOINT, PaymentReceipt, PaymentRequest } from '../models/payment.model';
import { DemoControlService } from './demo-control.service';
import { PaymentService } from './payment.service';

const REQUEST: PaymentRequest = {
  fromAccount: 'ops-4417',
  toAccount: 'GB29 NWBK 6016 1331 9268 19',
  amount: 100,
  currency: 'USD',
  memo: 'test',
};

const RECEIPT: PaymentReceipt = {
  transactionId: 'TXN-TEST0001',
  status: 'COMPLETED',
  amount: 100,
  currency: 'USD',
  toAccount: REQUEST.toAccount,
  processedAt: '2026-01-01T00:00:00Z',
  idempotencyKey: 'k',
};

describe('PaymentService', () => {
  let service: PaymentService;
  let http: HttpTestingController;
  let demo: DemoControlService;

  /** Open, non-cancelled payment requests. NOTE: match() removes them from the controller. */
  const pending = (): TestRequest[] => http.match(PAYMENT_ENDPOINT).filter((r) => !r.cancelled);
  const keyOf = (r: TestRequest) => r.request.headers.get('Idempotency-Key');
  const fail = (r: TestRequest, status: number) => r.flush({ message: 'x' }, { status, statusText: 'Error' });

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([timeoutInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(PaymentService);
    http = TestBed.inject(HttpTestingController);
    demo = TestBed.inject(DemoControlService);
  });

  afterEach(() => vi.useRealTimers());

  describe('timeout cancellation', () => {
    it('aborts the request at 30s and schedules a retry', () => {
      service.submit(REQUEST);
      const [first] = pending();
      expect(keyOf(first)).toBeTruthy();

      vi.advanceTimersByTime(29_999);
      expect(first.cancelled).toBe(false);

      vi.advanceTimersByTime(1);
      expect(first.cancelled).toBe(true);
      expect(service.retryAttempt()).toBe(1);
    });

    it('uses the 3s timeout in fast-forward mode', () => {
      demo.fastForward.set(true);
      service.submit(REQUEST);
      const [first] = pending();

      vi.advanceTimersByTime(2_999);
      expect(first.cancelled).toBe(false);
      vi.advanceTimersByTime(1);
      expect(first.cancelled).toBe(true);
    });
  });

  describe('retry filtering', () => {
    it.each([400, 401, 422, 500])('does not retry HTTP %i', (status) => {
      service.submit(REQUEST);
      fail(pending()[0], status);

      vi.advanceTimersByTime(10_000);
      expect(pending()).toHaveLength(0);
      expect(service.attemptCount()).toBe(1);
      expect(service.retryAttempt()).toBe(0);
      expect(service.isProcessing()).toBe(false);
    });

    it.each([
      [502, 'gateway-unavailable'],
      [503, 'gateway-unavailable'],
      [504, 'gateway-timeout'],
    ])('retries HTTP %i twice with 1s then 2s backoff, then fails', (status, kind) => {
      service.submit(REQUEST);
      const [r1] = pending();
      fail(r1, status);

      vi.advanceTimersByTime(999);
      expect(pending()).toHaveLength(0);
      vi.advanceTimersByTime(1);
      const [r2] = pending();
      expect(keyOf(r2)).toBe(keyOf(r1));
      fail(r2, status);

      vi.advanceTimersByTime(1_999);
      expect(pending()).toHaveLength(0);
      vi.advanceTimersByTime(1);
      const [r3] = pending();
      expect(keyOf(r3)).toBe(keyOf(r1));
      fail(r3, status);

      expect(service.attemptCount()).toBe(3);
      expect(service.failure()?.kind).toBe(kind);
      expect(service.isProcessing()).toBe(false);
    });

    it('recovers when a retry succeeds', () => {
      service.submit(REQUEST);
      fail(pending()[0], 503);
      vi.advanceTimersByTime(1_000);
      pending()[0].flush(RECEIPT);

      expect(service.receipt()?.transactionId).toBe('TXN-TEST0001');
      expect(service.failure()).toBeNull();
      expect(service.attemptCount()).toBe(2);
    });
  });

  describe('error differentiation', () => {
    it('shows a red 500 error stating no debit was completed', () => {
      service.submit(REQUEST);
      fail(pending()[0], 500);

      const f = service.failure();
      expect(f?.kind).toBe('server-error');
      expect(f?.severity).toBe('error');
      expect(f?.message).toContain('No debit was completed');
      expect(f?.referenceId).toBeNull();
    });

    it('shows an amber timeout warning with the Idempotency-Key after retries are exhausted', () => {
      service.submit(REQUEST);
      const [first] = pending();
      const key = keyOf(first)!;

      for (const backoff of [1_000, 2_000]) {
        vi.advanceTimersByTime(30_000); // attempt times out
        vi.advanceTimersByTime(backoff); // backoff elapses
        const [next] = pending();
        expect(keyOf(next)).toBe(key);
      }
      vi.advanceTimersByTime(30_000); // third attempt times out

      const f = service.failure();
      expect(f?.kind).toBe('client-timeout');
      expect(f?.severity).toBe('warning');
      expect(f?.referenceId).toBe(key);
      expect(f?.message).toContain('Do not send it again');
      expect(service.attemptCount()).toBe(3);
    });

    it('maps 422 and offline (status 0) to actionable messages', () => {
      service.submit(REQUEST);
      pending()[0].flush({ message: 'Over limit' }, { status: 422, statusText: 'Unprocessable' });
      expect(service.failure()?.message).toBe('Over limit');

      service.submit(REQUEST);
      pending()[0].error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
      expect(service.failure()?.kind).toBe('offline');
    });
  });

  describe('exhaustMap click suppression', () => {
    it('ignores rapid repeat clicks while a request is in flight', () => {
      service.submit(REQUEST);
      service.submit(REQUEST);
      service.submit(REQUEST);

      const open = pending();
      expect(open).toHaveLength(1);
      expect(service.suppressedClicks()).toBe(2);
      expect(service.isProcessing()).toBe(true);
      open[0].flush(RECEIPT);
      expect(service.isProcessing()).toBe(false);
    });

    it('ignores clicks during retries and keeps the key; uses a new key after completion', () => {
      service.submit(REQUEST);
      const [r1] = pending();
      const key = keyOf(r1);
      fail(r1, 503);

      service.submit(REQUEST); // during backoff
      expect(pending()).toHaveLength(0);

      vi.advanceTimersByTime(1_000);
      const [r2] = pending();
      expect(keyOf(r2)).toBe(key);
      r2.flush(RECEIPT);

      service.submit(REQUEST); // fresh submission after completion
      const [r3] = pending();
      expect(keyOf(r3)).toBeTruthy();
      expect(keyOf(r3)).not.toBe(key);
      r3.flush(RECEIPT);
    });
  });
});
