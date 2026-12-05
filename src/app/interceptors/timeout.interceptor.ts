import { HttpContextToken, HttpEventType, HttpInterceptorFn } from '@angular/common/http';
import { filter, timeout } from 'rxjs';

/** Global default for every request. */
export const DEFAULT_TIMEOUT_MS = 10_000;

/** Per-request override: `new HttpContext().set(REQUEST_TIMEOUT_MS, 30_000)`. */
export const REQUEST_TIMEOUT_MS = new HttpContextToken<number>(() => DEFAULT_TIMEOUT_MS);

export const timeoutInterceptor: HttpInterceptorFn = (req, next) => {
  const timeoutMs = req.context.get(REQUEST_TIMEOUT_MS);

  return next(req).pipe(
    // HttpClient emits a synthetic `Sent` event immediately after dispatch. Without this
    // filter it would count as the "first" emission and the timer would never fire.
    filter((event) => event.type !== HttpEventType.Sent),
    // Errors with rxjs TimeoutError and unsubscribes upstream, which aborts the fetch.
    timeout({ first: timeoutMs }),
  );
};
