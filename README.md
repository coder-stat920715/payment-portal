# Payment Portal (Angular 21)

Zoneless, signal-based demo of HTTP timeout handling, safe retries, error differentiation
and duplicate-click prevention.

    npm install
    npm start      # http://localhost:4200
    npm test       # Vitest

Use the "Demo controls" panel to pick scenarios A-E. Enable fast-forward for a 3s timeout.
Remove `mockPaymentBackendInterceptor` from `src/app/app.config.ts` to use a real backend.
