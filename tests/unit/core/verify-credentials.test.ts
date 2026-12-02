import { describe, it, expect, vi } from 'vitest';
import { Stripe } from '../../../src/providers/stripe';
import { PayPal } from '../../../src/providers/paypal';
import { Iyzico } from '../../../src/providers/iyzico';
import { Sipay, QnbPay } from '../../../src/providers/sipay';
import { PayTR } from '../../../src/providers/paytr';
import { Payfyio } from '../../../src/core/Payfyio';
import { ProviderType } from '../../../src/core/PayfyioConfig';

/** Axios-shaped failures. No raw text may leak into the result. */
const httpError = (status: number, data: unknown = { secret: 'raw provider text' }) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
const timeoutError = () =>
  Object.assign(new Error('timeout of 30000ms exceeded'), { isAxiosError: true, code: 'ECONNABORTED' });
const networkError = () => Object.assign(new Error('connect ECONNREFUSED'), { isAxiosError: true, code: 'ECONNREFUSED' });

const stripe = () => new Stripe({ apiKey: 'pk', secretKey: 'sk_test_x', baseUrl: 'https://api.stripe.com' } as any);
const paypal = () => new PayPal({ apiKey: 'cid', secretKey: 'sec', baseUrl: 'https://api-m.sandbox.paypal.com' } as any);
const iyzico = () => new Iyzico({ apiKey: 'k', secretKey: 's', baseUrl: 'https://sandbox-api.iyzipay.com' });
const sipayBase = { apiKey: '', secretKey: '', appId: 'a', appSecret: 's', merchantKey: 'm', baseUrl: 'https://x.test' };
const sipay = () => new Sipay(sipayBase as any);
const qnbpay = () => new QnbPay(sipayBase as any);

/** Mock the provider's axios method to resolve with `data` or reject with `err`. */
function mock(p: any, method: 'get' | 'post', outcome: { data?: unknown; status?: number; err?: unknown }) {
  return vi.spyOn(p.client, method).mockImplementation(async () => {
    if (outcome.err) throw outcome.err;
    return { status: outcome.status ?? 200, data: outcome.data };
  });
}

describe('verifyCredentials', () => {
  describe('stripe (GET /v1/balance)', () => {
    it('ok on 200', async () => {
      const p = stripe();
      const get = mock(p, 'get', { data: { object: 'balance' } });
      expect(await p.verifyCredentials()).toEqual({ ok: true });
      expect(get).toHaveBeenCalledWith('/v1/balance');
    });
    it('401 → AUTH_REJECTED', async () => {
      const p = stripe();
      mock(p, 'get', { err: httpError(401) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
    });
    it('403 (restricted key without balance scope) is not a rejection', async () => {
      const p = stripe();
      mock(p, 'get', { err: httpError(403) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
    });
    it('5xx → UNKNOWN, timeout → TIMEOUT, no response → NETWORK', async () => {
      const p = stripe();
      mock(p, 'get', { err: httpError(503) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
      mock(p, 'get', { err: timeoutError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'TIMEOUT' });
      mock(p, 'get', { err: networkError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'NETWORK' });
    });
  });

  describe('paypal (OAuth token)', () => {
    it('ok when a token is issued, and never uses the cached one', async () => {
      const p = paypal();
      const post = mock(p, 'post', { data: { access_token: 'A', expires_in: 3600 } });
      expect(await p.verifyCredentials()).toEqual({ ok: true });
      expect(await p.verifyCredentials()).toEqual({ ok: true });
      expect(post).toHaveBeenCalledTimes(2);
      expect(post.mock.calls[0][0]).toBe('/v1/oauth2/token');
    });
    it('401 or invalid_client → AUTH_REJECTED', async () => {
      const p = paypal();
      mock(p, 'post', { err: httpError(401, { error: 'invalid_client' }) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
      mock(p, 'post', { err: httpError(400, { error: 'invalid_client' }) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
    });
    it('200 without a token, 5xx → UNKNOWN; timeout → TIMEOUT; no response → NETWORK', async () => {
      const p = paypal();
      mock(p, 'post', { data: '<html>' });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
      mock(p, 'post', { err: httpError(500, { error: 'invalid_client' }) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
      mock(p, 'post', { err: timeoutError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'TIMEOUT' });
      mock(p, 'post', { err: networkError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'NETWORK' });
    });
  });

  describe('iyzico (/payment/bin/check)', () => {
    it('ok on status success, with a signed BIN lookup', async () => {
      const p = iyzico();
      const post = mock(p, 'post', { data: { status: 'success', binNumber: '554960' } });
      expect(await p.verifyCredentials()).toEqual({ ok: true });
      const [url, body] = post.mock.calls[0] as [string, string];
      expect(url).toBe('/payment/bin/check');
      expect(JSON.parse(body).binNumber).toBe('554960');
    });
    it('HTTP 401/403 → AUTH_REJECTED', async () => {
      const p = iyzico();
      mock(p, 'post', { err: httpError(401) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
      mock(p, 'post', { err: httpError(403) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
    });
    it('200 + status failure (undocumented code) → UNKNOWN, never raw text', async () => {
      const p = iyzico();
      mock(p, 'post', { data: { status: 'failure', errorCode: '1001', errorMessage: 'raw provider text' } });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
    });
    it('5xx → UNKNOWN, timeout → TIMEOUT, no response → NETWORK', async () => {
      const p = iyzico();
      mock(p, 'post', { err: httpError(502) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
      mock(p, 'post', { err: timeoutError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'TIMEOUT' });
      mock(p, 'post', { err: networkError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'NETWORK' });
    });
  });

  describe.each([
    ['sipay', sipay],
    ['qnbpay', qnbpay],
  ])('%s (token request)', (_name, make) => {
    it('ok when a token is issued, one POST, cache bypassed', async () => {
      const p = make();
      const post = mock(p, 'post', { data: { status_code: 100, data: { token: 't' } } });
      expect(await p.verifyCredentials()).toEqual({ ok: true });
      expect(await p.verifyCredentials()).toEqual({ ok: true });
      expect(post).toHaveBeenCalledTimes(2);
      expect(post.mock.calls[0][0]).toBe('/ccpayment/api/token');
    });
    it('HTTP 401/403 (returned under validateStatus < 500) → AUTH_REJECTED', async () => {
      const p = make();
      mock(p, 'post', { status: 401, data: { status_description: 'raw provider text' } });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
      mock(p, 'post', { status: 403, data: {} });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'AUTH_REJECTED' });
    });
    it('200 without a token, 5xx → UNKNOWN; timeout → TIMEOUT; no response → NETWORK', async () => {
      const p = make();
      mock(p, 'post', { data: { status_code: 30, status_description: 'raw provider text' } });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
      mock(p, 'post', { err: httpError(500) });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'UNKNOWN' });
      mock(p, 'post', { err: timeoutError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'TIMEOUT' });
      mock(p, 'post', { err: networkError() });
      expect(await p.verifyCredentials()).toEqual({ ok: false, reason: 'NETWORK' });
    });
  });

  it('unsupported provider throws', async () => {
    const p = new PayTR({ apiKey: 'k', secretKey: 's', merchantId: '1', merchantSalt: 'x', baseUrl: 'https://www.paytr.com' } as any);
    await expect(p.verifyCredentials()).rejects.toThrow('verifyCredentials is not supported by this provider');
  });

  it('Payfyio facade delegates to the default provider', async () => {
    const payment = new Payfyio({
      providers: { [ProviderType.STRIPE]: { enabled: true, config: { apiKey: 'pk', secretKey: 'sk_test_x' } } },
      defaultProvider: ProviderType.STRIPE,
    } as any);
    mock(payment.stripe as any, 'get', { data: {} });
    expect(await payment.verifyCredentials()).toEqual({ ok: true });
  });
});
