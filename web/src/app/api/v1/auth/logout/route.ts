import { cookies } from "next/headers";
import { buildSessionCookie, revokeUserSession, SESSION_COOKIE_NAME } from "@/lib/control-plane/auth";
import { jsonResponse } from "@/lib/control-plane/http";

// Logs out the current browser session by revoking its token and clearing the cookie.
export async function POST() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  await revokeUserSession(token);
  const response = jsonResponse({ ok: true });
  response.headers.append("Set-Cookie", buildSessionCookie("", 0));
  return response;
}
