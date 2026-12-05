import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ScenarioId } from '../models/payment.model';

/** Demo-only switches shared by the UI, the mock interceptor and PaymentService. */
@Injectable({ providedIn: 'root' })
export class DemoControlService {
  readonly mockEnabled = signal(true);
  readonly scenario = signal<ScenarioId>('A');
  /** Shrinks the payment timeout from 30s to 3s so demos don't take 90s. */
  readonly fastForward = signal(false);
  /** Server/network-side events surfaced in the audit log. */
  readonly networkEvents = new Subject<string>();

  private readonly attempts = new Map<string, number>();

  /** Counts how many times the mock server has seen a given Idempotency-Key. */
  nextAttempt(key: string): number {
    const n = (this.attempts.get(key) ?? 0) + 1;
    this.attempts.set(key, n);
    return n;
  }
}
