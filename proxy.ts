import { NextResponse, type NextRequest } from "next/server";

const isDev = process.env.NODE_ENV === "development";

/**
 * The app shares an origin with the marketing site (ADR-0002), so 'self' covers
 * that site too. Scripts therefore need this response's nonce, and are never
 * allowed just for coming from the same origin.
 *
 * PDF.js needs nothing extra. 'strict-dynamic' lets a trusted script start its
 * worker, and the worker's own response carries this policy too. WebAssembly
 * stays blocked, so PDF.js uses its slower JavaScript image decoders instead.
 */
function contentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    // React needs eval in development only.
    `script-src 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = contentSecurityPolicy(nonce);

  // Next.js reads the nonce from the request's policy and adds it to the
  // scripts and styles it renders.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

// Next.js holds up to 10 MB of a request's body in memory for each path matched
// here, so uploads are left out and limit themselves. A Resume's PDF is left out
// because it sets a stricter policy of its own.
export const config = {
  matcher: [
    "/",
    "/((?!_next/static/|health$|resume/upload$|resume/[^/]+/pdf$).*)",
  ],
};
