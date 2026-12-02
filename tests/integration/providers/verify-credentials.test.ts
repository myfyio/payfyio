import { describe, it, expect } from 'vitest';
import { AxiosError } from 'axios';
import { Stripe } from '../../../src/providers/stripe';
import { PayPal } from '../../../src/providers/paypal';

/**
 * Wire format of `verifyCredentials()`. The provider's real axios client runs
 * (interceptors, default headers, URL building); only its adapter is replaced,
 * so we see the request exactly as it would leave the process. No network.
 */
function captureAdapter(provider: any, response: { status: number; data: unknown }) {
  const seen: Array<{ method?: string; url: string; headers: Record<string, string>; data: unknown }> = [];
  provider.client.defaults.adapter = async (config: any) => {
    seen.push({
      method: config.method,
      url: `${config.baseURL}${config.url}`,
      headers: config.headers.toJSON ? config.headers.toJSON() : config.headers,
      data: config.data,
    });
    const res = { status: response.status, statusText: '', headers: {}, config, data: response.data };
    // Custom adapters must settle themselves (axios' built-in ones apply validateStatus).
    if (config.validateStatus && !config.validateStatus(res.status)) {
      throw new AxiosError(`Request failed with status code ${res.status}`, AxiosError.ERR_BAD_REQUEST, config, null, res as any);
    }
    return res;
  };
  return seen;
}

describe('verifyCredentials — wire format', () => {
  it('stripe: GET /v1/balance with the Bearer secret key, no body', async () => {
    const stripe = new Stripe({ apiKey: 'pk', secretKey: 'sk_test_abc', baseUrl: 'https://api.stripe.com' } as any);
    const seen = captureAdapter(stripe, { status: 200, data: { object: 'balance' } });

    expect(await stripe.verifyCredentials()).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe('get');
    expect(seen[0].url).toBe('https://api.stripe.com/v1/balance');
    expect(seen[0].headers.Authorization).toBe('Bearer sk_test_abc');
    expect(seen[0].headers['Stripe-Version']).toBeTruthy();
    expect(seen[0].data).toBeUndefined();
  });

  it('paypal: POST /v1/oauth2/token with Basic auth and client_credentials grant', async () => {
    const paypal = new PayPal({ apiKey: 'cid', secretKey: 'sec', baseUrl: 'https://api-m.sandbox.paypal.com' } as any);
    const seen = captureAdapter(paypal, { status: 200, data: { access_token: 'A', expires_in: 3600 } });

    expect(await paypal.verifyCredentials()).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe('post');
    expect(seen[0].url).toBe('https://api-m.sandbox.paypal.com/v1/oauth2/token');
    expect(seen[0].headers.Authorization).toBe(`Basic ${Buffer.from('cid:sec').toString('base64')}`);
    expect(seen[0].headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(seen[0].data).toBe('grant_type=client_credentials');
  });

  it('paypal: a real 401 from the adapter becomes AUTH_REJECTED and is not retried', async () => {
    const paypal = new PayPal({
      apiKey: 'cid',
      secretKey: 'bad',
      baseUrl: 'https://api-m.sandbox.paypal.com',
      retry: { attempts: 3, delay: 0, statusCodes: [401, 500] },
    } as any);
    const seen = captureAdapter(paypal, { status: 401, data: { error: 'invalid_client' } });

    expect(await paypal.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
    expect(seen).toHaveLength(1);
  });
});
