import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { timeoutInterceptor } from './interceptors/timeout.interceptor';
import { mockPaymentBackendInterceptor } from './interceptors/mock-payment.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Zoneless: no zone.js in angular.json "polyfills". Signals drive all UI updates.
    provideZonelessChangeDetection(),
    provideHttpClient(
      // withFetch() => requests are cancelled with a real AbortController when unsubscribed.
      withFetch(),
      withInterceptors([
        // Order matters: the first interceptor is the outermost. The timeout wraps the
        // mock "server", so unsubscribing on timeout aborts the in-flight (mock) request.
        timeoutInterceptor,
        mockPaymentBackendInterceptor, // demo only: remove in production
      ]),
    ),
  ],
};
