/**
 * The results screen's "Tell me if someone beats this" after a post on
 * today's daily (docs/daily-main-plan.md, ticket 5). Asks for notification
 * permission only from that tap; once allowed, later daily posts refresh
 * the subscription silently. On an iPhone outside the Home Screen app it
 * says how to get them instead.
 */
import { pushAvailable, pushSupport, subscribeDaily, type DailyPost } from '../services/push';
import { $ } from './ui';

export class DailyPush {
  private post: DailyPost | null = null;

  constructor() {
    $('#results-push').addEventListener('click', () => void this.ask());
  }

  hide() {
    this.post = null;
    $('#results-push').classList.add('hidden');
    $('#push-note').classList.add('hidden');
  }

  private note(text: string) {
    const el = $('#push-note');
    el.textContent = text;
    el.classList.remove('hidden');
  }

  /** A post on today's daily went up. */
  async offer(post: DailyPost) {
    this.hide();
    this.post = post;
    const support = pushSupport();
    if (support === 'install') {
      this.note('Add the game to your Home Screen to get a ping when someone beats you.');
      return;
    }
    if (support === 'no' || !(await pushAvailable()) || this.post !== post) return;
    if (support === 'granted') {
      if ((await subscribeDaily(post, false)) && this.post === post) this.note("We'll ping you if someone beats it.");
      return;
    }
    $('#results-push').classList.remove('hidden');
  }

  private async ask() {
    const post = this.post;
    if (!post) return;
    $('#results-push').classList.add('hidden');
    const ok = await subscribeDaily(post, true);
    if (this.post !== post) return;
    this.note(ok ? "We'll ping you if someone beats it." : pushSupport() === 'no' ? 'Notifications are off for this site.' : "Couldn't turn on pings. Try again later.");
    if (!ok && pushSupport() === 'ok') $('#results-push').classList.remove('hidden');
  }
}
