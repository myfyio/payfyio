import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Iyzico } from '../../../src/providers/iyzico';
import { Stripe } from '../../../src/providers/stripe';

/**
 * Integration tests for the marketplace / escrow surface (capture, void,
 * payout, submerchant, split). Unlike the unit tests (which mock `sendRequest`
 * / a fresh client per case), these spy on the provider's REAL axios client and
 * assert the on-the-wire request format — endpoint, body, and (for iyzico) that
 * the request went through the real IYZWSv2 signing path.
 *
 * Transport is mocked; this does NOT hit live sandboxes. Endpoint paths and
 * field names still require a real-credential E2E pass before production.
 */

function captureClient(provider: any) {
  const requests: Array<{ url: string; data: any; headers: any }> = [];
  vi.spyOn(provider.client, 'post').mockImplementation(async (...args: unknown[]) => {
    const [url, data, config] = args as [string, any, any];
    requests.push({
      url,
      data: typeof data === 'string' && data.startsWith('{') ? JSON.parse(data) : data,
      headers: config?.headers ?? {},
    });
    return { data: { status: 'success', id: 'x', object: 'payment_intent', amount: 10000, currency: 'try' }, status: 200 };
  });
  return requests;
}

describe('Marketplace integration — iyzico', () => {
  let iyzico: Iyzico;
  beforeEach(() => {
    iyzico = new Iyzico({
      apiKey: 'test-api-key',
      secretKey: 'test-secret-key',
      baseUrl: 'https://sandbox-api.iyzipay.com',
      locale: 'tr',
    });
  });

  it('capturePayment posts to /payment/postauth with a signed IYZWSv2 header', async () => {
    const reqs = captureClient(iyzico as any);
    await iyzico.capturePayment({ paymentId: 'p_1', amountMinor: 4000, currency: 'TRY' });
    expect(reqs[0].url).toBe('/payment/postauth');
    expect(reqs[0].data.paymentId).toBe('p_1');
    expect(reqs[0].data.paidPrice).toBe('40.00');
    expect(String(reqs[0].headers.Authorization || '')).toMatch(/^IYZWSv2 /);
  });

  it('voidAuthorization posts to /payment/cancel', async () => {
    const reqs = captureClient(iyzico as any);
    await iyzico.voidAuthorization({ paymentId: 'p_2', ip: '1.2.3.4' });
    expect(reqs[0].url).toBe('/payment/cancel');
    expect(reqs[0].data.paymentId).toBe('p_2');
  });

  it('createSubmerchant posts to /onboarding/submerchant with mapped fields', async () => {
    const reqs = captureClient(iyzico as any);
    await iyzico.createSubmerchant({
      type: 'PRIVATE_COMPANY',
      name: 'Carrier Ltd',
      email: 'c@x.com',
      externalId: 'carrier-1',
      iban: 'TR000000000000000000000000',
    });
    expect(reqs[0].url).toBe('/onboarding/submerchant');
    expect(reqs[0].data.subMerchantExternalId).toBe('carrier-1');
    expect(reqs[0].data.subMerchantType).toBe('PRIVATE_COMPANY');
    expect(reqs[0].data.iban).toBe('TR000000000000000000000000');
  });

  it('split is carried per basket item as subMerchantKey/subMerchantPrice', async () => {
    const reqs = captureClient(iyzico as any);
    await iyzico.createPayment({
      price: '100.00', paidPrice: '100.00', currency: 'TRY', basketId: 'B1',
      paymentCard: { cardHolderName: 'X', cardNumber: '5528790000000008', expireMonth: '12', expireYear: '2030', cvc: '123' },
      buyer: { id: 'B', name: 'J', surname: 'D', gsmNumber: '+90', email: 'j@x.com', identityNumber: '1', registrationAddress: 'a', ip: '1.2.3.4', city: 'Ist', country: 'TR' },
      shippingAddress: { contactName: 'J', city: 'Ist', country: 'TR', address: 'a' },
      billingAddress: { contactName: 'J', city: 'Ist', country: 'TR', address: 'a' },
      basketItems: [{ id: 'I1', name: 'i', category1: 'c', itemType: 'PHYSICAL', price: '100.00' }],
      split: [{ submerchantId: 'smk_1', amountMinor: 9000 }],
    } as any);
    expect(reqs[0].url).toBe('/payment/auth');
    expect(reqs[0].data.basketItems[0].subMerchantKey).toBe('smk_1');
    expect(reqs[0].data.basketItems[0].subMerchantPrice).toBe('90.00');
  });
});

describe('Marketplace integration — Stripe', () => {
  let stripe: Stripe;
  beforeEach(() => {
    stripe = new Stripe({ apiKey: 'pk', secretKey: 'sk_test', baseUrl: 'https://api.stripe.com' } as any);
  });

  it('payout posts a form-encoded transfer to /v1/transfers', async () => {
    const reqs: Array<{ url: string; data: any }> = [];
    vi.spyOn((stripe as any).client, 'post').mockImplementation(async (...args: unknown[]) => {
      const [url, data] = args as [string, string];
      reqs.push({ url, data });
      return { data: { id: 'tr_1', object: 'transfer', amount: 5000, currency: 'try', destination: 'acct_1' }, status: 200 };
    });
    await stripe.payout({ to: { accountId: 'acct_1' }, amountMinor: 5000, currency: 'TRY', reference: 'R1' });
    expect(reqs[0].url).toBe('/v1/transfers');
    expect(reqs[0].data).toContain('amount=5000');
    expect(reqs[0].data).toContain('destination=acct_1');
  });

  it('split adds transfer_data + application_fee_amount to the intent', async () => {
    const reqs: Array<{ url: string; data: any }> = [];
    vi.spyOn((stripe as any).client, 'post').mockImplementation(async (...args: unknown[]) => {
      const [url, data] = args as [string, string];
      reqs.push({ url, data });
      return { data: { id: 'pi_1', object: 'payment_intent', status: 'succeeded', amount: 10000, currency: 'try' }, status: 200 };
    });
    await stripe.createPayment({
      price: '100.00', currency: 'TRY', basketId: 'B1',
      paymentCard: { cardNumber: '4242424242424242', expireMonth: '12', expireYear: '2030', cvc: '123', cardHolderName: 'X' },
      buyer: { email: 'x@y.com' },
      split: [{ submerchantId: 'acct_dest', amountMinor: 9000 }],
      platformCommissionMinor: 1000,
    } as any);
    expect(reqs[0].url).toBe('/v1/payment_intents');
    expect(reqs[0].data).toContain('transfer_data%5Bdestination%5D=acct_dest');
    expect(reqs[0].data).toContain('application_fee_amount=1000');
  });
});

// ── Split validation & amount mapping (0.14.1) ─────────────────────────────

const card = { cardHolderName: 'X', cardNumber: '5528790000000008', expireMonth: '12', expireYear: '2030', cvc: '123' };
const buyer = { id: 'B', name: 'J', surname: 'D', gsmNumber: '+90', email: 'j@x.com', identityNumber: '1', registrationAddress: 'a', ip: '1.2.3.4', city: 'Ist', country: 'TR' };
const addr = { contactName: 'J', city: 'Ist', country: 'TR', address: 'a' };
const item = (id: string, price: string) => ({ id, name: 'i', category1: 'c', itemType: 'PHYSICAL', price });

describe('Split amounts — iyzico (0.14.1)', () => {
  let iyzico: Iyzico;
  beforeEach(() => {
    iyzico = new Iyzico({ apiKey: 'k', secretKey: 's', baseUrl: 'https://sandbox-api.iyzipay.com' });
  });
  const pay = (extra: Record<string, unknown>) =>
    iyzico.createPayment({
      price: '150.00', paidPrice: '150.00', currency: 'TRY', basketId: 'B1',
      paymentCard: card, buyer, shippingAddress: addr, billingAddress: addr,
      basketItems: [item('I1', '100.00'), item('I2', '50.00')],
      ...extra,
    } as any);

  it('accepts a matching platformCommissionMinor and sends subMerchantPrice as a decimal string', async () => {
    const reqs = captureClient(iyzico as any);
    // I1: 90.00 to the seller, 10.00 to the platform; I2 has no split, so 50.00 stays with the platform.
    await pay({ split: [{ submerchantId: 'smk_1', amountMinor: 9000 }], platformCommissionMinor: 6000 });
    expect(reqs).toHaveLength(1);
    expect(reqs[0].data.basketItems[0]).toMatchObject({ subMerchantKey: 'smk_1', subMerchantPrice: '90.00', price: '100.00' });
    expect(reqs[0].data.basketItems[1].subMerchantKey).toBeUndefined();
  });

  it('rejects a platformCommissionMinor that does not add up, without calling iyzico', async () => {
    const reqs = captureClient(iyzico as any);
    const res = await pay({ split: [{ submerchantId: 'smk_1', amountMinor: 9000 }], platformCommissionMinor: 1000 });
    expect(res.status).toBe('failure');
    expect(res.errorMessage).toContain('platformCommissionMinor (1000) must equal');
    expect(res.errorMessage).toContain('= 6000');
    expect(reqs).toHaveLength(0);
  });

  it('rejects a split amount above its basket item price', async () => {
    const reqs = captureClient(iyzico as any);
    const res = await pay({ split: [{ submerchantId: 'a', amountMinor: 9000 }, { submerchantId: 'b', amountMinor: 5001 }] });
    expect(res.status).toBe('failure');
    expect(res.errorMessage).toContain('split[1].amountMinor (5001) exceeds basketItems[1].price (5000)');
    expect(reqs).toHaveLength(0);
  });

  it('rejects more split entries than basket items', async () => {
    const reqs = captureClient(iyzico as any);
    const res = await pay({
      split: [{ submerchantId: 'a', amountMinor: 1 }, { submerchantId: 'b', amountMinor: 1 }, { submerchantId: 'c', amountMinor: 1 }],
    });
    expect(res.status).toBe('failure');
    expect(res.errorMessage).toContain('split has 3 entries but basketItems has 2');
    expect(reqs).toHaveLength(0);
  });

  it('rejects a non-integer or non-positive amountMinor', async () => {
    const reqs = captureClient(iyzico as any);
    const res = await pay({ split: [{ submerchantId: 'a', amountMinor: 90.5 }] });
    expect(res.status).toBe('failure');
    expect(res.errorMessage).toContain('split[0].amountMinor must be a positive integer');
    const res2 = await pay({ split: [{ submerchantId: 'a', amountMinor: 0 }] });
    expect(res2.status).toBe('failure');
    expect(reqs).toHaveLength(0);
  });

  it('validates the 3DS init path too', async () => {
    const reqs = captureClient(iyzico as any);
    const res = await iyzico.initThreeDSPayment({
      price: '100.00', paidPrice: '100.00', currency: 'TRY', basketId: 'B1', callbackUrl: 'https://x/cb',
      paymentCard: card, buyer, shippingAddress: addr, billingAddress: addr,
      basketItems: [item('I1', '100.00')],
      split: [{ submerchantId: 'smk_1', amountMinor: 12000 }],
    } as any);
    expect(res.status).toBe('failure');
    expect(reqs).toHaveLength(0);
  });
});

describe('Split amounts — Stripe (0.14.1)', () => {
  let stripe: Stripe;
  let reqs: Array<{ url: string; data: string }>;
  beforeEach(() => {
    stripe = new Stripe({ secretKey: 'sk_test', baseUrl: 'https://api.stripe.com' });
    reqs = [];
    vi.spyOn((stripe as any).client, 'post').mockImplementation(async (...args: unknown[]) => {
      const [url, data] = args as [string, string];
      reqs.push({ url, data });
      return { data: { id: 'pi_1', object: 'payment_intent', status: 'succeeded', amount: 10000, currency: 'try' }, status: 200 };
    });
  });
  const base = {
    price: '100.00', currency: 'TRY', basketId: 'B1',
    paymentCard: { cardNumber: '4242424242424242', expireMonth: '12', expireYear: '2030', cvc: '123', cardHolderName: 'X' },
    buyer: { email: 'x@y.com' },
  };
  const form = () => new URLSearchParams(reqs[0].data);

  it('sends split[0].amountMinor as transfer_data[amount] when no commission is given', async () => {
    const res = await stripe.createPayment({ ...base, split: [{ submerchantId: 'acct_dest', amountMinor: 9000 }] } as any);
    expect(res.status).toBe('success');
    expect(form().get('transfer_data[destination]')).toBe('acct_dest');
    expect(form().get('transfer_data[amount]')).toBe('9000');
    expect(form().get('application_fee_amount')).toBeNull();
  });

  it('sends only application_fee_amount when a matching commission is given', async () => {
    await stripe.createPayment({
      ...base, split: [{ submerchantId: 'acct_dest', amountMinor: 9000 }], platformCommissionMinor: 1000,
    } as any);
    expect(form().get('application_fee_amount')).toBe('1000');
    expect(form().get('transfer_data[amount]')).toBeNull();
  });

  it('rejects amountMinor + commission that does not equal the payment amount', async () => {
    const res = await stripe.createPayment({
      ...base, split: [{ submerchantId: 'acct_dest', amountMinor: 9000 }], platformCommissionMinor: 500,
    } as any);
    expect(res.status).toBe('failure');
    expect(res.errorMessage).toContain('must equal the payment amount (10000)');
    expect(reqs).toHaveLength(0);
  });

  it('rejects more than one split destination', async () => {
    const res = await stripe.createPayment({
      ...base, split: [{ submerchantId: 'a', amountMinor: 5000 }, { submerchantId: 'b', amountMinor: 4000 }],
    } as any);
    expect(res.status).toBe('failure');
    expect(res.errorMessage).toContain('one split destination per payment, got 2');
    expect(reqs).toHaveLength(0);
  });

  it('rejects a split amount above the payment amount', async () => {
    const res = await stripe.createPayment({ ...base, split: [{ submerchantId: 'a', amountMinor: 10001 }] } as any);
    expect(res.status).toBe('failure');
    expect(res.errorMessage).toContain('exceeds the payment amount (10000)');
    expect(reqs).toHaveLength(0);
  });

  it('carries the split on the 3DS init intent as well', async () => {
    await stripe.initThreeDSPayment({
      ...base, callbackUrl: 'https://x/cb', split: [{ submerchantId: 'acct_dest', amountMinor: 9500 }],
    } as any);
    expect(form().get('transfer_data[amount]')).toBe('9500');
  });
});
