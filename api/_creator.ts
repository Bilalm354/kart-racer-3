/** Shared by api/creator/*: the Neon tables and the env (see AGENTS.md, Race the creator). */
import { discordWebhook, handleCreator } from '../src/shared/creatorApi.js';
import { neonChallengeDb } from './_challengesDb.js';
import { neonCreatorDb } from './_creatorDb.js';

const url = process.env.DATABASE_URL;
const db = url ? neonCreatorDb(url) : null;
const challengeDb = url ? neonChallengeDb(url) : null;
const hook = process.env.DISCORD_WEBHOOK_URL;

export const handle = (req: Request) =>
  handleCreator(req, db, challengeDb, {
    key: process.env.CREATOR_KEY,
    name: process.env.CREATOR_NAME,
    pings: process.env.CREATOR_PINGS,
    notify: hook ? discordWebhook(hook) : null,
    salt: process.env.SCORES_IP_SALT ?? 'kart-racer-3',
  });
