/** Vercel function: POST /api/creator/test (x-creator-key): sends a test ping to the owner. */
import { handle } from '../_creator.js';

export const POST = handle;
