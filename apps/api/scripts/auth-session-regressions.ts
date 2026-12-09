// Login-session hardening: httpOnly cookie sessions, CSRF origin checks for cookie
// auth, password change, and server-side revocation of every older token.
// Runs only through `npm run test:isolated` (disposable database, synthetic users).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { createApiKey } from "../src/modules/admin/admin.service";
import { prisma } from "../src/lib/prisma";

const ORIGIN = env.corsOrigins[0];
let ipCounter = 1;
// Each step gets its own synthetic client address so the auth limiter never masks a result.
const nextIp = () => `198.18.0.${ipCounter++}`;

function sessionCookie(setCookie: string | string[] | undefined): string {
  const values = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const cookie = values.find((value) => value.startsWith("oosta_session="));
  assert(cookie, "Expected an oosta_session cookie");
  return cookie;
}
const cookiePair = (cookie: string) => cookie.split(";")[0];

function checkCanonicalEmailMigration() {
  const database = new URL(process.env.DATABASE_URL!);
  database.searchParams.delete("schema");
  const migration = readFileSync(
    new URL(
      "../prisma/migrations/20261120000200_canonical_user_email/migration.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const fixture = `
    SET search_path TO pg_temp;
    CREATE TEMP TABLE "users" (id text PRIMARY KEY, email text UNIQUE);
    INSERT INTO "users" VALUES ('upper', '  Legacy@EXAMPLE.INVALID '), ('phone', NULL);
  `;
  const migrate = (additional: string) =>
    spawnSync("psql", ["-X", "-At", "-q", "--dbname", database.href], {
      input: `${fixture}\n${additional}\n${migration}\nSELECT email FROM "users" WHERE id = 'upper';`,
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    });

  const normalized = migrate("");
  assert.equal(normalized.status, 0, normalized.error?.message);
  assert.equal(normalized.stderr, "");
  assert.equal(normalized.stdout.trim(), "legacy@example.invalid");

  const collision = migrate("INSERT INTO \"users\" VALUES ('lower', 'legacy@example.invalid');");
  assert.equal(collision.status, 0, collision.error?.message);
  assert.match(collision.stderr, /Canonical email migration blocked by legacy account collisions/);
  assert.equal(collision.stdout.trimEnd(), "  Legacy@EXAMPLE.INVALID");
}

async function main() {
  assert.equal(process.env.ISOLATED_REGRESSION_DB, "1", "Use the isolated test runner");
  checkCanonicalEmailMigration();
  const app = createApp();
  const email = "session-regression@example.invalid";
  const password = "Original-Pass-1";
  const json = { "content-type": "application/json" };

  // Signup issues an httpOnly, SameSite cookie scoped to the whole site.
  const signup = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    remoteAddress: nextIp(),
    headers: { ...json, origin: ORIGIN },
    payload: JSON.stringify({
      name: "Session user",
      email: `  ${email.toUpperCase()}  `,
      password,
    }),
  });
  assert.equal(signup.statusCode, 201, signup.body);
  assert.equal(signup.json().user.email, email);
  const caseDuplicate = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    remoteAddress: nextIp(),
    headers: { ...json, origin: ORIGIN },
    payload: { name: "Duplicate", email: email.toUpperCase(), password },
  });
  assert.equal(caseDuplicate.statusCode, 409, caseDuplicate.body);
  assert.equal(caseDuplicate.headers["set-cookie"], undefined);
  assert.equal(await prisma.welcomeGift.count({ where: { user: { email } } }), 1);

  const namelessEmail = "optional-name@example.invalid";
  const namelessSignup = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    remoteAddress: nextIp(),
    headers: { ...json, origin: ORIGIN },
    payload: JSON.stringify({ name: "   ", email: namelessEmail, password }),
  });
  assert.equal(namelessSignup.statusCode, 201, namelessSignup.body);
  assert.equal(namelessSignup.json().user.name, "optional-name");
  await prisma.welcomeGift.deleteMany({ where: { user: { email: namelessEmail } } });
  await prisma.user.delete({ where: { email: namelessEmail } });
  const signupCookie = sessionCookie(signup.headers["set-cookie"]);
  assert.match(signupCookie, /;\s*HttpOnly/i);
  assert.match(signupCookie, /;\s*SameSite=Lax/i);
  assert.match(signupCookie, /;\s*Path=\//i);
  assert.match(signupCookie, /;\s*Max-Age=\d+/i);
  assert.doesNotMatch(signupCookie, /;\s*Secure/i, "Development cookies work over plain HTTP");
  assert.equal(signup.headers["cache-control"], "private, no-store");
  for (const origin of ["https://foreign.example.invalid", "null"]) {
    for (const route of ["/auth/login", "/auth/signup", "/auth/logout"]) {
      const attack = await inject(app, {
        method: "POST",
        url: route,
        remoteAddress: nextIp(),
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin,
          cookie: cookiePair(signupCookie),
        },
        payload: new URLSearchParams({
          identifier: email,
          email: "foreign-signup@example.invalid",
          name: "Synthetic foreign",
          password,
        }).toString(),
      });
      assert.equal(
        attack.statusCode,
        403,
        "Foreign forms must not replace or clear browser sessions",
      );
      assert.equal(attack.headers["set-cookie"], undefined);
    }
  }
  const foreignReferer = await inject(app, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: nextIp(),
    headers: { ...json, referer: "https://foreign.example.invalid/login" },
    payload: JSON.stringify({ identifier: email, password }),
  });
  assert.equal(foreignReferer.statusCode, 403);

  // Production cookies are Secure.
  const priorProduction = env.isProduction;
  env.isProduction = true;
  try {
    const prodLogin = await inject(app, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: nextIp(),
      headers: { ...json, origin: ORIGIN },
      payload: JSON.stringify({ identifier: `  ${email.toUpperCase()}  `, password }),
    });
    assert.equal(prodLogin.statusCode, 200, prodLogin.body);
    assert.match(sessionCookie(prodLogin.headers["set-cookie"]), /;\s*Secure/i);
  } finally {
    env.isProduction = priorProduction;
  }

  const login = await inject(app, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: nextIp(),
    headers: { ...json, origin: ORIGIN },
    payload: JSON.stringify({ identifier: email, password }),
  });
  assert.equal(login.statusCode, 200, login.body);
  const oldCookie = cookiePair(sessionCookie(login.headers["set-cookie"]));
  const oldToken = (JSON.parse(login.body) as { token: string }).token;

  // The cookie alone authenticates reads.
  const me = await inject(app, { method: "GET", url: "/auth/me", headers: { cookie: oldCookie } });
  assert.equal(me.statusCode, 200, me.body);
  assert.equal((JSON.parse(me.body) as { user: { email: string } }).user.email, email);
  assert.doesNotMatch(me.body, /passwordHash|sessionVersion/);
  const guestSession = await inject(app, { method: "GET", url: "/auth/session" });
  assert.equal(guestSession.statusCode, 200);
  assert.equal(guestSession.headers["cache-control"], "private, no-store");
  assert.deepEqual(guestSession.json(), { user: null });
  const authSession = await inject(app, {
    method: "GET",
    url: "/auth/session",
    headers: { cookie: oldCookie },
  });
  assert.equal(authSession.statusCode, 200);
  assert.equal((authSession.json() as { user: { email: string } }).user.email, email);
  const forgedSession = await inject(app, {
    method: "GET",
    url: "/auth/session",
    headers: { cookie: "oosta_session=not-a-jwt" },
  });
  assert.equal(forgedSession.statusCode, 200);
  assert.deepEqual(forgedSession.json(), { user: null });
  console.log("PASS: signup/login set an httpOnly SameSite session cookie (Secure in production)");

  // A malformed or forged cookie is rejected, not treated as a session.
  const forged = await inject(app, {
    method: "GET",
    url: "/auth/me",
    headers: { cookie: "oosta_session=not-a-jwt" },
  });
  assert.equal(forged.statusCode, 401);
  const noAuth = await inject(app, { method: "GET", url: "/auth/me" });
  assert.equal(noAuth.statusCode, 401);

  // Cookie-authenticated writes must come from the storefront origin (CSRF guard).
  const changeBody = JSON.stringify({ currentPassword: password, newPassword: "Rotated-Pass-2" });
  const crossSite = await inject(app, {
    method: "POST",
    url: "/auth/change-password",
    remoteAddress: nextIp(),
    headers: { ...json, cookie: oldCookie, origin: "https://evil.example.invalid" },
    payload: changeBody,
  });
  assert.equal(crossSite.statusCode, 403, crossSite.body);
  assert.equal(
    (JSON.parse(crossSite.body) as { error: { code: string } }).error.code,
    "CSRF_REJECTED",
  );
  const noOrigin = await inject(app, {
    method: "POST",
    url: "/auth/change-password",
    remoteAddress: nextIp(),
    headers: { ...json, cookie: oldCookie },
    payload: changeBody,
  });
  assert.equal(noOrigin.statusCode, 403, noOrigin.body);
  const badReferer = await inject(app, {
    method: "POST",
    url: "/auth/change-password",
    remoteAddress: nextIp(),
    headers: { ...json, cookie: oldCookie, referer: "https://evil.example.invalid/x" },
    payload: changeBody,
  });
  assert.equal(badReferer.statusCode, 403, badReferer.body);
  const crossSiteOrder = await inject(app, {
    method: "POST",
    url: "/orders",
    remoteAddress: nextIp(),
    headers: { ...json, cookie: oldCookie, origin: "https://evil.example.invalid" },
    payload: "{}",
  });
  assert.equal(crossSiteOrder.statusCode, 403, "Every cookie-authenticated write is guarded");
  assert.equal(
    (await prisma.user.findUniqueOrThrow({ where: { email } })).passwordHash !== "",
    true,
  );
  const stillOld = await inject(app, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: nextIp(),
    headers: { ...json, origin: ORIGIN },
    payload: JSON.stringify({ identifier: email, password }),
  });
  assert.equal(stillOld.statusCode, 200, "Rejected CSRF attempts change nothing");
  console.log("PASS: cookie-authenticated writes from foreign or missing origins are rejected");

  // Wrong current password fails and keeps every session.
  const wrongCurrent = await inject(app, {
    method: "POST",
    url: "/auth/change-password",
    remoteAddress: nextIp(),
    headers: { ...json, cookie: oldCookie, origin: ORIGIN },
    payload: JSON.stringify({ currentPassword: "Not-The-Pass-9", newPassword: "Rotated-Pass-2" }),
  });
  assert.equal(wrongCurrent.statusCode, 400, "A valid session is not dropped by a typo");
  assert.equal(
    (JSON.parse(wrongCurrent.body) as { error: { code: string } }).error.code,
    "INVALID_CURRENT_PASSWORD",
  );
  const weakNew = await inject(app, {
    method: "POST",
    url: "/auth/change-password",
    remoteAddress: nextIp(),
    headers: { ...json, cookie: oldCookie, origin: ORIGIN },
    payload: JSON.stringify({ currentPassword: password, newPassword: "short" }),
  });
  assert.equal(weakNew.statusCode, 400, weakNew.body);
  const unauthenticated = await inject(app, {
    method: "POST",
    url: "/auth/change-password",
    remoteAddress: nextIp(),
    headers: { ...json, origin: ORIGIN },
    payload: changeBody,
  });
  assert.equal(unauthenticated.statusCode, 401);
  const stillValid = await inject(app, {
    method: "GET",
    url: "/auth/me",
    headers: { authorization: `Bearer ${oldToken}` },
  });
  assert.equal(stillValid.statusCode, 200, "Failed attempts revoke nothing");

  // API keys are for automation; they cannot change the owner's password or sessions.
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const apiKey = await createApiKey(user.id, "session-regression");
  for (const url of ["/auth/change-password", "/auth/logout-all"]) {
    const viaKey = await inject(app, {
      method: "POST",
      url,
      remoteAddress: nextIp(),
      headers: { ...json, "x-api-key": apiKey.key },
      payload: changeBody,
    });
    assert.equal(viaKey.statusCode, 403, `${url} via API key: ${viaKey.body}`);
  }

  // Successful change: new cookie issued, every earlier token and cookie revoked.
  const changed = await inject(app, {
    method: "POST",
    url: "/auth/change-password",
    remoteAddress: nextIp(),
    headers: { ...json, cookie: oldCookie, origin: ORIGIN },
    payload: changeBody,
  });
  assert.equal(changed.statusCode, 200, changed.body);
  let newCookie = cookiePair(sessionCookie(changed.headers["set-cookie"]));
  assert.notEqual(newCookie, oldCookie);
  assert.doesNotMatch(changed.body, /passwordHash|sessionVersion/);
  for (const headers of [{ cookie: oldCookie }, { authorization: `Bearer ${oldToken}` }]) {
    const revoked = await inject(app, { method: "GET", url: "/auth/me", headers });
    assert.equal(revoked.statusCode, 401, "Tokens issued before the change are revoked");
  }
  const fresh = await inject(app, {
    method: "GET",
    url: "/auth/me",
    headers: { cookie: newCookie },
  });
  assert.equal(fresh.statusCode, 200);
  const oldPasswordLogin = await inject(app, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: nextIp(),
    headers: { ...json, origin: ORIGIN },
    payload: JSON.stringify({ identifier: email, password }),
  });
  assert.equal(oldPasswordLogin.statusCode, 401);
  console.log("PASS: password change requires the current password and revokes older sessions");

  // Bearer clients (scripts, API automation) keep working without an Origin header.
  const bearerLogin = await inject(app, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: nextIp(),
    headers: json,
    payload: JSON.stringify({ identifier: email, password: "Rotated-Pass-2" }),
  });
  assert.equal(bearerLogin.statusCode, 200, bearerLogin.body);
  let bearer = (JSON.parse(bearerLogin.body) as { token: string }).token;
  const bearerWrite = await inject(app, {
    method: "POST",
    url: "/orders",
    remoteAddress: nextIp(),
    headers: { ...json, authorization: `Bearer ${bearer}` },
    payload: "{}",
  });
  assert.equal(bearerWrite.statusCode, 400, "Bearer writes reach validation without an Origin");
  const candidates = ["Concurrent-Pass-A-3", "Concurrent-Pass-B-3"];
  const concurrent = await Promise.all(
    candidates.map((newPassword) =>
      inject(app, {
        method: "POST",
        url: "/auth/change-password",
        remoteAddress: nextIp(),
        headers: { ...json, cookie: newCookie, origin: ORIGIN },
        payload: JSON.stringify({ currentPassword: "Rotated-Pass-2", newPassword }),
      }),
    ),
  );
  assert.equal(
    concurrent.filter((result) => result.statusCode === 200).length,
    1,
    "One old-password verification must permit only one concurrent change",
  );
  assert(concurrent.every((result) => [200, 400, 401, 409].includes(result.statusCode)));
  const winner = concurrent.findIndex((result) => result.statusCode === 200);
  newCookie = cookiePair(sessionCookie(concurrent[winner].headers["set-cookie"]));
  for (const [index, candidate] of candidates.entries()) {
    const check = await inject(app, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: nextIp(),
      headers: json,
      payload: JSON.stringify({ identifier: email, password: candidate }),
    });
    assert.equal(check.statusCode, index === winner ? 200 : 401);
    if (index === winner) bearer = (JSON.parse(check.body) as { token: string }).token;
  }
  console.log(
    "PASS: concurrent password changes preserve the winning credential and reject the stale writer",
  );

  // Logout clears this browser's cookie; logout-all revokes every device.
  const logout = await inject(app, {
    method: "POST",
    url: "/auth/logout",
    headers: { cookie: newCookie, origin: ORIGIN },
  });
  assert.equal(logout.statusCode, 204);
  const cleared = sessionCookie(logout.headers["set-cookie"]);
  assert.match(cleared, /^oosta_session=;/);
  assert.match(cleared, /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
  // Logout also ends this device's server session, so a copied cookie stops working.
  const afterLogout = await inject(app, {
    method: "GET",
    url: "/auth/me",
    headers: { cookie: newCookie },
  });
  assert.equal(afterLogout.statusCode, 401, "logout revokes this device's session");
  const bearerMe = await inject(app, {
    method: "GET",
    url: "/auth/me",
    headers: { authorization: `Bearer ${bearer}` },
  });
  assert.equal(bearerMe.statusCode, 200, "logout leaves other devices signed in");
  const logoutAll = await inject(app, {
    method: "POST",
    url: "/auth/logout-all",
    remoteAddress: nextIp(),
    headers: { authorization: `Bearer ${bearer}` },
  });
  assert.equal(logoutAll.statusCode, 204, logoutAll.body);
  for (const headers of [{ cookie: newCookie }, { authorization: `Bearer ${bearer}` }]) {
    const revoked = await inject(app, { method: "GET", url: "/auth/me", headers });
    assert.equal(revoked.statusCode, 401, "logout-all revokes every existing session");
  }
  console.log(
    "PASS: logout clears the cookie and ends its session; logout-all revokes every device",
  );

  await prisma.apiKey.deleteMany({ where: { userId: user.id } });
  await prisma.user.delete({ where: { id: user.id } });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
