import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const read = (rel) => readFileSync(resolve(process.cwd(), rel), "utf8");

function walkSourceFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === "node_modules" || ent.name === ".next" || ent.name === "__tests__") continue;
      walkSourceFiles(p, out);
    } else if (/\.(js|jsx|mjs|ts|tsx|html)$/.test(ent.name)) {
      out.push(p);
    }
  }
  return out;
}

describe("A-056: CSP hardening & recovery route security headers", () => {
  it("enforces script-src-attr 'none' and base-uri 'none' on both apps without breaking map/auth origins", () => {
    const publicConfig = read("next.config.mjs");
    expect(publicConfig).toContain("script-src-attr 'none';");
    expect(publicConfig).toContain("base-uri 'none';");
    expect(publicConfig).toContain("worker-src 'self' blob:;");
    expect(publicConfig).toContain("https://accounts.google.com");
    expect(publicConfig).toContain("https://challenges.cloudflare.com");

    const mcConfig = read("mission-control/next.config.mjs");
    expect(mcConfig).toContain("script-src-attr 'none'");
    expect(mcConfig).toContain("base-uri 'none'");
    expect(mcConfig).toContain("https://challenges.cloudflare.com");
  });

  it("configures /reset-password, /claim/:path*, and /api/cron/:path* with private, no-store and privacy headers", () => {
    const publicConfig = read("next.config.mjs");
    expect(publicConfig).toMatch(
      /source:\s*'\/reset-password'[\s\S]*?key:\s*'Cache-Control',\s*value:\s*'private, no-store'[\s\S]*?key:\s*'Referrer-Policy',\s*value:\s*'no-referrer'/
    );
    expect(publicConfig).toMatch(
      /source:\s*'\/claim\/:path\*'[\s\S]*?key:\s*'Cache-Control',\s*value:\s*'private, no-store'[\s\S]*?key:\s*'Referrer-Policy',\s*value:\s*'no-referrer'/
    );
    expect(publicConfig).toContain("'/api/cron/:path*'");
  });

  it("contains zero inline HTML event handler attributes across src/ and mission-control/src/", () => {
    const inlineAttrRe = /\bon(?:click|error|load|mouseover|focus|submit|change)\s*=\s*["']/i;
    const offending = [];
    for (const root of ["src", "mission-control/src"]) {
      for (const file of walkSourceFiles(resolve(process.cwd(), root))) {
        const text = readFileSync(file, "utf8");
        if (inlineAttrRe.test(text)) {
          offending.push(file);
        }
      }
    }
    expect(offending).toEqual([]);
  });
});
