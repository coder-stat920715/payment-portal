import { HttpErrorResponse, HttpEvent, HttpHeaders, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { Observable, finalize, mergeMap, of, throwError, timer } from 'rxjs';
import { DAILY_LIMIT, PAYMENT_ENDPOINT, PaymentReceipt, PaymentRequest, StatusCheckResult } from '../models/payment.model';
import { DemoControlService } from '../services/demo-control.service';

const SLOW_MS = 35_000; // longer than the 30s payment timeout

export const mockPaymentBackendInterceptor: HttpInterceptorFn = (req, next) => {
  const demo = inject(DemoControlService);
  if (!demo.mockEnabled() || !req.url.startsWith(PAYMENT_ENDPOINT)) {
    return next(req);
  }

  const scenario = demo.scenario();

  // GET /api/payments/status/:key  (the "verify before retrying" call)
  if (req.method === 'GET') {
    const status: StatusCheckResult =
      scenario === 'A'
        ? { status: 'COMPLETED', message: 'The payment completed. Do not send it again.' }
        : scenario === 'B'
          ? { status: 'PENDING', message: 'The bank is still processing this payment. Check again in a minute.' }
          : { status: 'NOT_PROCESSED', message: 'No debit was made for this reference. It is safe to try again.' };
    return reply(demo, 'status lookup', 600, () => of(new HttpResponse({ status: 200, body: status })));
  }

  if (req.method !== 'POST') {
    return next(req);
  }

  const key = req.headers.get('Idempotency-Key') ?? 'missing-key';
  const body = req.body as PaymentRequest;
  const attempt = demo.nextAttempt(key);
  const label = `attempt #${attempt}`;
  demo.networkEvents.next(`Mock server received ${label} · scenario ${scenario}`);

  const ok = () =>
    of(
      new HttpResponse<PaymentReceipt>({
        status: 200,
        body: {
          transactionId: 'TXN-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
          status: 'COMPLETED',
          amount: body.amount,
          currency: body.currency,
          toAccount: body.toAccount,
          processedAt: new Date().toISOString(),
          idempotencyKey: key,
        },
      }),
    );

  const fail = (status: number, statusText: string, message: string) => () =>
    throwError(
      () =>
        new HttpErrorResponse({
          status,
          statusText,
          url: req.url,
          error: { message },
          headers: new HttpHeaders({ 'X-Request-Id': key }),
        }),
    );

  switch (scenario) {
    case 'A':
      return body.amount > DAILY_LIMIT
        ? reply(demo, label, 600, fail(422, 'Unprocessable Entity', `Amount exceeds your daily transfer limit of ${DAILY_LIMIT.toLocaleString()}. Lower the amount and try again.`))
        : reply(demo, label, 1_200, ok);
    case 'B':
      return reply(demo, label, SLOW_MS, ok);
    case 'C':
      return attempt === 1 ? reply(demo, label, SLOW_MS, ok) : reply(demo, label, 600, ok);
    case 'D':
      return reply(demo, label, 800, fail(500, 'Internal Server Error', 'Unexpected error.'));
    case 'E':
      return reply(demo, label, 800, fail(504, 'Gateway Timeout', 'Upstream bank did not respond.'));
  }
};

/** Responds after `delayMs`; reports when the client aborts before that (timeout/unsubscribe). */
function reply(
  demo: DemoControlService,
  label: string,
  delayMs: number,
  build: () => Observable<HttpEvent<unknown>>,
): Observable<HttpEvent<unknown>> {
  let settled = false;
  return timer(delayMs).pipe(
    mergeMap(() => {
      settled = true;
      return build();
    }),
    finalize(() => {
      if (!settled) {
        demo.networkEvents.next(`${label} aborted before the server replied (AbortController signalled)`);
      }
    }),
  );
}
