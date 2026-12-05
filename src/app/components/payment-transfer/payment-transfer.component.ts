import { ChangeDetectionStrategy, Component, WritableSignal, computed, inject, signal } from '@angular/core';
import { MAX_RETRIES, PaymentRequest, SCENARIOS, ScenarioId } from '../../models/payment.model';
import { DemoControlService } from '../../services/demo-control.service';
import { PaymentService } from '../../services/payment.service';

@Component({
  selector: 'app-payment-transfer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="shell">
      <header class="masthead">
        <h1>Transfer funds</h1>
        <p>Northbridge Business Banking</p>
      </header>

      <div class="layout">
        <section class="panel" aria-labelledby="form-title">
          <h2 id="form-title">New payment</h2>

          <form (submit)="onSubmit($event)" novalidate>
            <label>
              <span>From account</span>
              <select [value]="fromAccount()" (change)="setText(fromAccount, $event)">
                @for (a of accounts; track a.id) {
                  <option [value]="a.id">{{ a.name }}</option>
                }
              </select>
            </label>

            <label>
              <span>Recipient account</span>
              <input type="text" [value]="toAccount()" (input)="setText(toAccount, $event)" autocomplete="off" />
            </label>

            <div class="row">
              <label>
                <span>Amount (USD)</span>
                <input type="number" min="0.01" step="0.01" [value]="amountText()" (input)="setText(amountText, $event)" />
              </label>
              <label>
                <span>Reference</span>
                <input type="text" maxlength="40" [value]="memo()" (input)="setText(memo, $event)" />
              </label>
            </div>

            @if (formError(); as err) {
              <p class="field-error" role="alert">{{ err }}</p>
            }

            <button type="submit" class="send" [disabled]="isProcessing()">
              @if (isProcessing()) {
                Processing payment…
              } @else {
                Send payment
              }
            </button>
          </form>

          @if (isProcessing()) {
            <div class="progress" role="status" aria-live="polite">
              <span class="spinner" aria-hidden="true"></span>
              <p>
                @if (retryAttempt() > 0) {
                  The bank didn’t respond. Retrying securely ({{ retryAttempt() }} of {{ maxRetries }}). Your transfer won’t be duplicated.
                } @else {
                  Sending payment to the bank…
                }
              </p>
              <span class="timer">{{ elapsedLabel() }}</span>
            </div>
          }

          @if (failure(); as f) {
            <div [class]="'banner banner--' + f.severity" [attr.role]="f.severity === 'error' ? 'alert' : 'status'">
              <h3>{{ f.title }}</h3>
              <p>{{ f.message }}</p>
              @if (f.referenceId; as ref) {
                <p class="ref">Reference <code>{{ ref }}</code></p>
                <button type="button" class="link" [disabled]="payments.checkingStatus()" (click)="payments.checkStatus(ref)">
                  {{ payments.checkingStatus() ? 'Checking…' : 'Check payment status' }}
                </button>
              }
              @if (payments.statusCheck(); as s) {
                <p class="status-result"><strong>{{ s.status }}</strong>: {{ s.message }}</p>
              }
              <button type="button" class="link" (click)="payments.dismissFailure()">Dismiss</button>
            </div>
          }

          @if (receipt(); as r) {
            <div class="receipt" role="status">
              <h3>Payment sent</h3>
              <dl>
                <dt>Amount</dt>
                <dd>{{ money(r.amount, r.currency) }}</dd>
                <dt>To</dt>
                <dd>{{ r.toAccount }}</dd>
                <dt>Transaction ID</dt>
                <dd>
                  <code>{{ r.transactionId }}</code>
                </dd>
                <dt>Idempotency-Key</dt>
                <dd>
                  <code>{{ r.idempotencyKey }}</code>
                </dd>
              </dl>
            </div>
          }
        </section>

        <aside class="side">
          <section class="panel demo" aria-labelledby="demo-title">
            <h2 id="demo-title">Demo controls</h2>
            <label>
              <span>Scenario</span>
              <select [value]="demo.scenario()" (change)="onScenario($event)">
                @for (s of scenarios; track s.id) {
                  <option [value]="s.id">{{ s.label }}</option>
                }
              </select>
            </label>
            <p class="hint">{{ scenarioHint() }}</p>
            <label class="check">
              <input type="checkbox" [checked]="demo.fastForward()" (change)="setChecked(demo.fastForward, $event)" />
              <span>Fast-forward demo mode (3s timeout instead of 30s)</span>
            </label>
            <label class="check">
              <input type="checkbox" [checked]="demo.mockEnabled()" (change)="setChecked(demo.mockEnabled, $event)" />
              <span>Use mock payment backend</span>
            </label>
          </section>

          <section class="log" aria-labelledby="log-title">
            <h2 id="log-title">Audit log</h2>
            <dl class="stats">
              <div class="wide">
                <dt>Idempotency-Key</dt>
                <dd>{{ payments.currentKey() ?? 'none yet' }}</dd>
              </div>
              <div>
                <dt>Attempts</dt>
                <dd>{{ payments.attemptCount() }}</dd>
              </div>
              <div>
                <dt>Retries</dt>
                <dd>{{ retryAttempt() }} / {{ maxRetries }}</dd>
              </div>
              <div>
                <dt>Elapsed</dt>
                <dd>{{ elapsedLabel() }}</dd>
              </div>
              <div>
                <dt>Clicks ignored</dt>
                <dd>{{ payments.suppressedClicks() }}</dd>
              </div>
            </dl>

            <ol class="entries" aria-live="off">
              @for (e of newestFirst(); track e.id) {
                <li [class]="'entry entry--' + e.level">
                  <time>+{{ seconds(e.elapsedMs) }}s</time>
                  <span>{{ e.message }}</span>
                </li>
              } @empty {
                <li class="entry entry--info"><span>Submit a payment to see request events here.</span></li>
              }
            </ol>
          </section>
        </aside>
      </div>
    </main>
  `,
  styles: `
    :host {
      --canvas: #e8ecf1;
      --surface: #ffffff;
      --ink: #14202e;
      --muted: #566377;
      --line: #c9d2de;
      --brand: #0a5c5c;
      --brand-ink: #ffffff;
      --amber-bg: #fff3d1;
      --amber-line: #d89a1d;
      --amber-ink: #5c3d00;
      --red-bg: #fdebe8;
      --red-line: #c7392b;
      --red-ink: #6b1810;
      --green: #19794a;
      --log-bg: #101a27;
      --log-ink: #d7e0ec;
      display: block;
      min-height: 100vh;
      background: var(--canvas);
      color: var(--ink);
      font: 15px/1.5 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif;
    }
    .shell { max-width: 1120px; margin: 0 auto; padding: 32px 20px 56px; }
    .masthead h1 { margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -0.01em; }
    .masthead p { margin: 2px 0 24px; color: var(--muted); }
    .layout { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 24px; align-items: start; }
    @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
    .panel { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 24px; }
    .panel h2, .log h2 { margin: 0 0 16px; font-size: 17px; font-weight: 600; }
    .side { display: grid; gap: 24px; }
    label { display: block; margin-bottom: 16px; }
    label > span { display: block; margin-bottom: 4px; font-weight: 500; font-size: 14px; }
    input[type='text'], input[type='number'], select {
      width: 100%; box-sizing: border-box; padding: 10px 12px; font: inherit; color: inherit;
      background: #fff; border: 1px solid #98a5b6; border-radius: 6px;
    }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    :focus-visible { outline: 3px solid #1b7de0; outline-offset: 2px; }
    .send {
      width: 100%; padding: 12px 16px; font: inherit; font-weight: 600; color: var(--brand-ink);
      background: var(--brand); border: 0; border-radius: 6px; cursor: pointer;
    }
    .send:disabled { background: #7d9a9a; cursor: not-allowed; }
    .field-error { margin: 0 0 12px; color: var(--red-ink); font-weight: 500; }
    .progress {
      display: flex; align-items: center; gap: 12px; margin-top: 16px; padding: 12px 14px;
      background: #eef5f5; border: 1px solid #b7d3d3; border-radius: 8px;
    }
    .progress p { flex: 1; margin: 0; }
    .timer { font-variant-numeric: tabular-nums; color: var(--muted); }
    .spinner {
      width: 18px; height: 18px; border: 3px solid #b7d3d3; border-top-color: var(--brand);
      border-radius: 50%; animation: spin 0.9s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 3s; } }
    .banner { margin-top: 16px; padding: 14px 16px; border-left: 5px solid; border-radius: 6px; }
    .banner h3 { margin: 0 0 4px; font-size: 16px; }
    .banner p { margin: 0 0 8px; }
    .banner--warning { background: var(--amber-bg); border-color: var(--amber-line); color: var(--amber-ink); }
    .banner--error { background: var(--red-bg); border-color: var(--red-line); color: var(--red-ink); }
    .ref code, .receipt code { word-break: break-all; }
    .link {
      margin-right: 16px; padding: 0; font: inherit; font-weight: 600; color: inherit;
      background: none; border: 0; text-decoration: underline; cursor: pointer;
    }
    .link:disabled { opacity: 0.6; cursor: wait; }
    .status-result { padding-top: 4px; }
    .receipt { margin-top: 16px; padding: 14px 16px; border-left: 5px solid var(--green); background: #e9f6ef; border-radius: 6px; }
    .receipt h3 { margin: 0 0 8px; font-size: 16px; color: #0f4d2e; }
    .receipt dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
    .receipt dt { color: var(--muted); }
    .receipt dd { margin: 0; }
    .hint { margin: -8px 0 16px; color: var(--muted); font-size: 13px; }
    .check { display: flex; gap: 8px; align-items: flex-start; margin-bottom: 8px; }
    .check > span { display: inline; margin: 0; font-weight: 400; }
    .check input { margin-top: 4px; }
    .log { background: var(--log-bg); color: var(--log-ink); border-radius: 10px; padding: 24px; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 0 0 16px; }
    .stats .wide { grid-column: 1 / -1; }
    .stats dt { font-size: 12px; color: #93a3b8; }
    .stats dd { margin: 0; font-family: 'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace; font-size: 13px; word-break: break-all; }
    .entries { list-style: none; margin: 0; padding: 0; max-height: 340px; overflow-y: auto; border-top: 1px solid #25344a; }
    .entry { display: grid; grid-template-columns: 64px 1fr; gap: 8px; padding: 6px 0; border-bottom: 1px solid #1c2a3d; font-family: 'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; }
    .entry time { color: #7f91a8; font-variant-numeric: tabular-nums; }
    .entry--warn span { color: #f2c063; }
    .entry--error span { color: #ff8f84; }
    .entry--success span { color: #6fd3a0; }
  `,
})
export class PaymentTransferComponent {
  protected readonly payments = inject(PaymentService);
  protected readonly demo = inject(DemoControlService);

  protected readonly scenarios = SCENARIOS;
  protected readonly maxRetries = MAX_RETRIES;
  protected readonly accounts = [
    { id: 'ops-4417', name: 'Operating ····4417 · $182,340.12' },
    { id: 'payroll-9082', name: 'Payroll ····9082 · $64,018.50' },
  ];

  protected readonly isProcessing = this.payments.isProcessing;
  protected readonly retryAttempt = this.payments.retryAttempt;
  protected readonly failure = this.payments.failure;
  protected readonly receipt = this.payments.receipt;

  protected readonly fromAccount = signal(this.accounts[0].id);
  protected readonly toAccount = signal('GB29 NWBK 6016 1331 9268 19');
  protected readonly amountText = signal('1250.00');
  protected readonly memo = signal('Invoice 2041');
  protected readonly formError = signal<string | null>(null);

  protected readonly elapsedLabel = computed(() => `${this.seconds(this.payments.elapsedMs())}s`);
  protected readonly newestFirst = computed(() => [...this.payments.audit()].reverse());
  protected readonly scenarioHint = computed(() => SCENARIOS.find((s) => s.id === this.demo.scenario())?.description ?? '');

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const amount = Number(this.amountText());
    const error =
      this.toAccount().trim().length < 8
        ? 'Enter the recipient’s full account number.'
        : !Number.isFinite(amount) || amount <= 0
          ? 'Enter an amount greater than zero.'
          : null;
    this.formError.set(error);
    if (error) return;

    const request: PaymentRequest = {
      fromAccount: this.fromAccount(),
      toAccount: this.toAccount().trim(),
      amount,
      currency: 'USD',
      memo: this.memo().trim(),
    };
    this.payments.submit(request);
  }

  protected onScenario(event: Event): void {
    this.demo.scenario.set((event.target as HTMLSelectElement).value as ScenarioId);
  }

  protected setText(target: WritableSignal<string>, event: Event): void {
    target.set((event.target as HTMLInputElement | HTMLSelectElement).value);
  }

  protected setChecked(target: WritableSignal<boolean>, event: Event): void {
    target.set((event.target as HTMLInputElement).checked);
  }

  protected seconds(ms: number): string {
    return (ms / 1000).toFixed(1);
  }

  protected money(amount: number, currency: string): string {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  }
}
