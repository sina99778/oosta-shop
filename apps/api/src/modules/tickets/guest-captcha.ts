import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { AppError } from "../../utils/httpError";

const digits = [
  "M10 2 C0 2 0 30 10 30 S20 2 10 2Z",
  "M4 9 L11 2 V30 M5 30 H17",
  "M2 8 C3 0 17 0 18 8 Q20 14 9 21 L2 30 H18",
  "M2 5 Q17 -3 18 7 Q19 14 9 15 Q20 15 18 24 Q16 34 2 27",
  "M14 30 V2 L2 21 H20",
  "M17 2 H4 L2 15 Q18 10 18 22 Q17 34 2 27",
  "M17 3 Q3 -1 2 17 Q0 31 10 30 Q19 30 18 21 Q17 12 4 16",
  "M2 2 H18 L7 30",
  "M10 15 C-4 11 2 0 10 2 C19 0 24 12 10 15 C-4 20 1 32 10 30 C20 32 25 19 10 15Z",
  "M3 28 Q17 34 18 15 Q20 1 10 2 Q1 2 2 11 Q3 20 16 16",
];

async function captchaImage(answer: string) {
  const paths = Array.from(
    answer,
    (digit, index) =>
      `<path transform="translate(${11 + index * 30} ${randomInt(12, 22)}) rotate(${randomInt(-16, 17)} 10 16)" d="${digits[Number(digit)]}"/>`,
  );
  const noise = Array.from(
    { length: 85 },
    () => `<circle cx="${randomInt(196)}" cy="${randomInt(62)}" r="${randomInt(1, 3)}"/>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="62">
    <rect width="196" height="62" fill="#e0f4eb"/>
    <g fill="#70a8a2" opacity=".48">${noise.join("")}</g>
    <g fill="none" stroke="#132c3b" stroke-width="3.3" stroke-linejoin="round" stroke-linecap="round">${paths.join("")}</g>
    <path fill="none" stroke="#375e64" stroke-width="1.4" d="M0 ${randomInt(16, 38)} Q70 ${randomInt(4, 57)} 196 ${randomInt(21, 47)}"/>
  </svg>`;
  return (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
}

const PER_IP_LIMIT = 5;

export function createGuestCaptcha(makeAnswer = () => String(randomInt(100000, 1000000))) {
  const challenges = new Map<string, { expires: number; ip: string; answer: string }>();
  return {
    async issue(ip: string) {
      const now = Date.now();
      for (const [id, challenge] of challenges) {
        if (challenge.expires > now) break;
        challenges.delete(id);
      }
      // Each address keeps at most five live challenges (its oldest is replaced), so a
      // handful of addresses cannot fill the shared store and lock out every guest.
      const own = [...challenges].filter(([, challenge]) => challenge.ip === ip);
      for (const [id] of own.slice(0, Math.max(0, own.length - (PER_IP_LIMIT - 1))))
        challenges.delete(id);
      if (challenges.size >= 5000)
        throw new AppError(503, "CAPTCHA_UNAVAILABLE", "Try again later");
      const id = randomBytes(18).toString("base64url");
      const answer = makeAnswer();
      challenges.set(id, { answer, ip, expires: now + 5 * 60_000 });
      try {
        return { id, image: await captchaImage(answer) };
      } catch (error) {
        challenges.delete(id);
        throw error;
      }
    },
    consume(id: string, answer: string, ip: string) {
      const challenge = challenges.get(id);
      if (!challenge || challenge.ip !== ip)
        throw new AppError(400, "CAPTCHA_INVALID", "Request a fresh verification image");
      challenges.delete(id);
      if (
        challenge.expires <= Date.now() ||
        !timingSafeEqual(Buffer.from(challenge.answer), Buffer.from(answer))
      )
        throw new AppError(400, "CAPTCHA_INVALID", "Request a fresh verification image");
    },
  };
}
