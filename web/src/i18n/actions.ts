"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getAvailableLocales } from "./config";

// Stores the chosen language. Only locales that exist as files in web/languages/ are accepted.
export async function changeLocale(code: string): Promise<void> {
  if (!getAvailableLocales().includes(code)) return;
  (await cookies()).set("NEXT_LOCALE", code, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
  revalidatePath("/", "layout");
}
