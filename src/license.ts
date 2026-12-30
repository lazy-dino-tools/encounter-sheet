/** The full version on Gumroad. If this is empty nothing about the full version is shown. */
export const PRODUCT_ID: string = 'eG6_j5jQO36IqVF_GoVfLg==';
export const BUY_URL: string = 'https://lazydino.gumroad.com/l/tmqlfa';

export type Check = 'ok' | 'invalid' | 'offline';
export type Post = (url: string, body: string) => Promise<{ status: number; json: unknown }>;

/** Asks Gumroad whether a license key is good. Only the product id and the key are sent, and nothing from the answer is kept. */
export async function checkLicense(key: string, productId: string, post: Post): Promise<Check> {
  const trimmed = key.trim();
  if (!trimmed || !productId) return 'invalid';
  let answer: { status: number; json: unknown };
  try {
    answer = await post('https://api.gumroad.com/v2/licenses/verify', new URLSearchParams({ product_id: productId, license_key: trimmed, increment_uses_count: 'false' }).toString());
  } catch { return 'offline'; }
  if (answer.status === 429 || answer.status >= 500) return 'offline';
  const r = answer.json as { success?: unknown; purchase?: { refunded?: unknown; chargebacked?: unknown } } | null;
  if (r?.success === false || r?.purchase?.refunded === true || r?.purchase?.chargebacked === true) return 'invalid';
  // Any other answer did not come from the license check itself, so it says nothing about the key.
  return r?.success === true ? 'ok' : 'offline';
}

const WEEK = 7 * 24 * 60 * 60 * 1000;
export const checkDue = (last: number, now: number) => now - last >= WEEK || last > now;
