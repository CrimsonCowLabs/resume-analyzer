export const dynamic = "force-dynamic";

/** Public, so it must never say anything beyond whether the app is up. */
export function GET() {
  return new Response("ok", { headers: { "Cache-Control": "no-store" } });
}
