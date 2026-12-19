import { TABLE_ENV } from "./tables";

// Runs before every test file, ahead of its imports: api.ts and lib/* read some of this
// at import time (ALLOWED_ORIGINS, DEV_LOGIN_SECRET, the admin allowlist).
for (const [envVar, schema] of Object.entries(TABLE_ENV)) process.env[envVar] = schema.name;

Object.assign(process.env, {
  ADMIN_TELEGRAM_IDS: "999",
  ALLOWED_ORIGINS: "https://dnaclub.com.ua,http://localhost:5173",
  TELEGRAM_CLUB_CHAT_ID_PARAM: "/ttrpg_club/test/telegram_club_chat_id",
  MINI_APP_DEEP_LINK: "https://t.me/testbot/app",
  AVATAR_BUCKET: "test-avatars",
  AVATAR_CDN_BASE_URL: "https://cdn.test",
  // Presigning an S3 URL is pure computation, but the SDK still wants credentials to sign with.
  AWS_REGION: "eu-west-2",
  AWS_ACCESS_KEY_ID: "test",
  AWS_SECRET_ACCESS_KEY: "test",
});
delete process.env.DEV_LOGIN_SECRET;
delete process.env.TELEGRAM_CLUB_CHAT_THREAD_ID;
