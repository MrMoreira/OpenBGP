import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl({
  // Self-hosted (Docker / Coolify): BUILD_STANDALONE=true produces a small,
  // self-contained server (.next/standalone). Vercel and Cloudflare don't need it.
  output: process.env.BUILD_STANDALONE === "true" ? "standalone" : undefined,
});
