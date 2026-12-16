import { validOrThrow } from '../service.js';
import type { SupabaseService } from '../supabase.js';
import { checkPushCommand, type NoticeLang } from './request.js';

/**
 * The client side of the `push` edge function (docs/MATCHES.md § 6): keeps this browser's
 * subscription on the server, drops it, or asks for a test notice. Each request is checked as the
 * server checks it, so a refusal is explained without a round trip.
 */
export class PushClient {
  constructor(private online: Pick<SupabaseService, 'request'>) {}

  private send<T>(body: Record<string, unknown>): Promise<T> {
    validOrThrow(checkPushCommand(body));
    return this.online.request<T>('POST', '/functions/v1/push', body);
  }

  /** `subscription`: `PushSubscription.toJSON()` of this browser. */
  async subscribe(subscription: unknown, lang: NoticeLang): Promise<void> {
    await this.send({ op: 'subscribe', subscription, lang });
  }

  async unsubscribe(endpoint: string): Promise<void> {
    await this.send({ op: 'unsubscribe', endpoint });
  }

  /** A "notifications work" notice to this browser only (its endpoint, among the player's own subscriptions); true once its push service took it. */
  async test(endpoint: string, lang: NoticeLang): Promise<boolean> {
    const answer = await this.send<{ delivered?: unknown } | null>({ op: 'test', endpoint, lang });
    return answer?.delivered === true;
  }
}
