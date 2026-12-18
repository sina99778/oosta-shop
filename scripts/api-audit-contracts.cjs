/* eslint-disable @typescript-eslint/no-require-imports */
// Regressions for the 2026-12-07 audit fixes that need no database.
const assert = require("node:assert/strict");
require("tsx/cjs");

const { createGuestCaptcha } = require("../apps/api/src/modules/tickets/guest-captcha.ts");

async function main() {
  // One address cannot hold more than five live challenges, so a few hundred addresses
  // cannot fill the shared 5,000-challenge store and lock out every guest.
  const captcha = createGuestCaptcha(() => "123456");
  const issued = [];
  for (let i = 0; i < 7; i++) issued.push((await captcha.issue("198.51.100.7")).id);
  for (const id of issued.slice(0, 2))
    assert.throws(() => captcha.consume(id, "123456", "198.51.100.7"), {
      code: "CAPTCHA_INVALID",
    });
  for (const id of issued.slice(2)) captcha.consume(id, "123456", "198.51.100.7");
  const other = await captcha.issue("198.51.100.8");
  captcha.consume(other.id, "123456", "198.51.100.8");
  console.log("PASS: guest CAPTCHA keeps at most five live challenges per address");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
