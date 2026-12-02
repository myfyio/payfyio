import axios, { AxiosInstance } from 'axios';
import { PaymentProvider, PaymentProviderConfig } from '../../core/PaymentProvider';
import {
  PaymentRequest,
  PaymentResponse,
  ThreeDSPaymentRequest,
  ThreeDSInitResponse,
  RefundRequest,
  RefundResponse,
  CancelRequest,
  CancelResponse,
  PaymentStatus,
  CheckoutFormRequest,
  CheckoutFormInitResponse,
  CheckoutFormRetrieveResponse,
  BinCheckResponse,
  PWIPaymentRequest,
  PWIPaymentInitResponse,
  PWIPaymentRetrieveResponse,
  InstallmentInfoRequest,
  InstallmentInfoResponse,
  CaptureRequest,
  CaptureResponse,
  VoidAuthorizationRequest,
  VoidAuthorizationResponse,
  SubmerchantCreateRequest,
  SubmerchantUpdateRequest,
  SubmerchantResponse,
  SubscriptionInitializeRequest,
  SubscriptionInitializeResponse,
  SubscriptionCancelRequest,
  SubscriptionCancelResponse,
  SubscriptionUpgradeRequest,
  SubscriptionUpgradeResponse,
  SubscriptionRetrieveRequest,
  SubscriptionRetrieveResponse,
  SubscriptionCardUpdateRequest,
  SubscriptionCardUpdateResponse,
  SubscriptionProductCreateRequest,
  SubscriptionProductResponse,
  PricingPlanCreateRequest,
  PricingPlanResponse,
  CredentialCheckResult,
} from '../../types';
import { createIyzicoHeaders } from './utils';
import {
  IyzicoPaymentRequest,
  IyzicoPaymentResponse,
  IyzicoThreeDSInitResponse,
  IyzicoRefundResponse,
  IyzicoCancelResponse,
  IyzicoCheckoutFormRequest,
  IyzicoCheckoutFormInitResponse,
  IyzicoCheckoutFormRetrieveResponse,
  IyzicoBinCheckRequest,
  IyzicoBinCheckResponse,
  IyzicoPWIPaymentRequest,
  IyzicoPWIPaymentInitResponse,
  IyzicoPWIPaymentRetrieveResponse,
  IyzicoInstallmentInfoRequest,
  IyzicoInstallmentInfoResponse,
  IyzicoPostAuthResponse,
  IyzicoSubmerchantResponse,
} from './types';
import { toMinor, formatMinor } from '../../core/money';
import { assertSplitAmounts } from '../../core/split';

/**
 * İyzico ödeme sağlayıcısı
 */
export class Iyzico extends PaymentProvider {
  private client: AxiosInstance;

  constructor(config: PaymentProviderConfig) {
    super(config);
    this.client = axios.create({
      baseURL: this.config.baseUrl,
      timeout: 30000,
    });
    this.setupAxiosLogging(this.client, 'iyzico');
    this.setupAxiosRetry(this.client);
  }

  /**
   * İyzico status'ünü PaymentStatus'e çevir
   */
  private mapStatus(iyzicoStatus: string): PaymentStatus {
    switch (iyzicoStatus) {
      case 'success':
        return PaymentStatus.SUCCESS;
      case 'failure':
        return PaymentStatus.FAILURE;
      default:
        return PaymentStatus.PENDING;
    }
  }

  /**
   * iyzico'nun ayrı bir idempotency header'ı yoktur; dedup `conversationId`
   * üzerinden yapılır (iyzico bu değeri yanıtta aynen döndürür). Çağıran bir
   * `idempotencyKey` verip `conversationId` vermediyse, key'i conversationId
   * olarak kullanırız — böylece idempotency niyeti iyzico'nun gerçek dedup
   * alanına akar. `conversationId` zaten verilmişse ona dokunmayız.
   */
  private resolveConversationId(conversationId?: string, idempotencyKey?: string): string | undefined {
    return conversationId ?? idempotencyKey;
  }

  /**
   * Genel request gönderme metodu
   */
  private async sendRequest<T>(endpoint: string, data: any): Promise<T> {
    const requestBody = JSON.stringify(data);
    const headers = createIyzicoHeaders(
      this.config.apiKey,
      this.config.secretKey,
      endpoint,
      requestBody
    );

    // İmza için kullanılan body ile gönderilen body'nin aynı olması gerekiyor
    const response = await this.client.post<T>(endpoint, requestBody, {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
    });
    return response.data;
  }

  /**
   * iyzico carries the split per basket item (`split[i]` → `basketItems[i]`),
   * and the platform keeps every item's `price − subMerchantPrice` plus any item
   * without a split entry. `platformCommissionMinor`, when given, must equal
   * that remainder — iyzico has no separate commission field, so it's a
   * cross-check that the amounts add up. Throws on an invalid split.
   */
  private assertSplit(request: PaymentRequest): void {
    const split = request.split ?? [];
    const commission = request.platformCommissionMinor;
    if (!split.length) return;
    assertSplitAmounts(split, commission);
    const items = request.basketItems ?? [];
    if (split.length > items.length) {
      throw new Error(
        `iyzico applies split[i] to basketItems[i]: split has ${split.length} entries but basketItems has ${items.length}`,
      );
    }
    const currency = request.currency as string;
    let itemsTotal = 0;
    let sellersTotal = 0;
    items.forEach((item, i) => {
      const itemMinor = toMinor(item.price, currency);
      itemsTotal += itemMinor;
      const share = split[i]?.amountMinor;
      if (share == null) return;
      if (share > itemMinor) {
        throw new Error(`split[${i}].amountMinor (${share}) exceeds basketItems[${i}].price (${itemMinor})`);
      }
      sellersTotal += share;
    });
    if (commission != null && commission !== itemsTotal - sellersTotal) {
      throw new Error(
        `platformCommissionMinor (${commission}) must equal the basket total (${itemsTotal}) minus the split amounts (${sellersTotal}) = ${itemsTotal - sellersTotal}`,
      );
    }
  }

  /**
   * Uygulama request'ini İyzico formatına çevir
   */
  private mapToIyzicoRequest(request: PaymentRequest): IyzicoPaymentRequest {
    this.assertSplit(request);
    return {
      locale: this.config.locale || 'tr',
      conversationId: request.conversationId,
      price: request.price,
      paidPrice: request.paidPrice,
      currency: request.currency,
      installment: 1,
      basketId: request.basketId,
      paymentChannel: 'WEB',
      paymentGroup: 'PRODUCT',
      paymentCard: {
        cardHolderName: request.paymentCard.cardHolderName,
        cardNumber: request.paymentCard.cardNumber,
        expireMonth: request.paymentCard.expireMonth,
        expireYear: request.paymentCard.expireYear,
        cvc: request.paymentCard.cvc,
        registerCard: request.paymentCard.registerCard ? 1 : 0,
      },
      buyer: {
        id: request.buyer.id,
        name: request.buyer.name,
        surname: request.buyer.surname,
        gsmNumber: request.buyer.gsmNumber,
        email: request.buyer.email,
        identityNumber: request.buyer.identityNumber,
        registrationAddress: request.buyer.registrationAddress,
        ip: request.buyer.ip,
        city: request.buyer.city,
        country: request.buyer.country,
        zipCode: request.buyer.zipCode,
      },
      shippingAddress: {
        contactName: request.shippingAddress.contactName,
        city: request.shippingAddress.city,
        country: request.shippingAddress.country,
        address: request.shippingAddress.address,
        zipCode: request.shippingAddress.zipCode,
      },
      billingAddress: {
        contactName: request.billingAddress.contactName,
        city: request.billingAddress.city,
        country: request.billingAddress.country,
        address: request.billingAddress.address,
        zipCode: request.billingAddress.zipCode,
      },
      // Marketplace split: iyzico bölünmeyi kalem-bazlı taşır (subMerchantKey +
      // subMerchantPrice). split[i] → basketItems[i] eşlemesi yapılır; platform
      // komisyonu, item price ile subMerchantPrice farkında kalır (assertSplit).
      basketItems: request.basketItems.map((item, i) => {
        const split = request.split?.[i];
        return {
          id: item.id,
          name: item.name,
          category1: item.category1,
          category2: item.category2,
          itemType: item.itemType,
          price: item.price,
          ...(split
            ? {
                subMerchantKey: split.submerchantId,
                subMerchantPrice: formatMinor(split.amountMinor, request.currency as string),
              }
            : {}),
        };
      }),
    };
  }

  /**
   * Checkout Form request'ini İyzico formatına çevir
   */
  private mapToIyzicoCheckoutFormRequest(request: CheckoutFormRequest): IyzicoCheckoutFormRequest {
    return {
      locale: this.config.locale || 'tr',
      conversationId: request.conversationId,
      price: request.price,
      paidPrice: request.paidPrice,
      currency: request.currency,
      basketId: request.basketId,
      paymentGroup: 'PRODUCT',
      paymentChannel: 'WEB',
      callbackUrl: request.callbackUrl,
      enabledInstallments: request.enabledInstallments,
      buyer: {
        id: request.buyer.id,
        name: request.buyer.name,
        surname: request.buyer.surname,
        gsmNumber: request.buyer.gsmNumber,
        email: request.buyer.email,
        identityNumber: request.buyer.identityNumber,
        registrationAddress: request.buyer.registrationAddress,
        ip: request.buyer.ip,
        city: request.buyer.city,
        country: request.buyer.country,
        zipCode: request.buyer.zipCode,
      },
      shippingAddress: {
        contactName: request.shippingAddress.contactName,
        city: request.shippingAddress.city,
        country: request.shippingAddress.country,
        address: request.shippingAddress.address,
        zipCode: request.shippingAddress.zipCode,
      },
      billingAddress: {
        contactName: request.billingAddress.contactName,
        city: request.billingAddress.city,
        country: request.billingAddress.country,
        address: request.billingAddress.address,
        zipCode: request.billingAddress.zipCode,
      },
      basketItems: request.basketItems.map((item) => ({
        id: item.id,
        name: item.name,
        category1: item.category1,
        category2: item.category2,
        itemType: item.itemType,
        price: item.price,
      })),
    };
  }

  /**
   * Direkt ödeme (3D Secure olmadan)
   */
  async createPayment(request: PaymentRequest): Promise<PaymentResponse> {
    try {
      const iyzicoRequest = {
        ...this.mapToIyzicoRequest(request),
        conversationId: this.resolveConversationId(request.conversationId, request.idempotencyKey),
      };
      // capture === false → sadece provizyon al (pre-auth). Sonradan
      // capturePayment ile çekilir veya voidAuthorization ile serbest bırakılır.
      const endpoint = request.capture === false ? '/payment/preauth' : '/payment/auth';
      const response = await this.sendRequest<IyzicoPaymentResponse>(
        endpoint,
        iyzicoRequest
      );

      return {
        status: this.mapStatus(response.status),
        paymentId: response.paymentId,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        errorGroup: response.errorGroup,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Payment failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * 3D Secure ödeme başlat
   */
  async initThreeDSPayment(request: ThreeDSPaymentRequest): Promise<ThreeDSInitResponse> {
    try {
      const iyzicoRequest = {
        ...this.mapToIyzicoRequest(request),
        callbackUrl: request.callbackUrl,
        conversationId: this.resolveConversationId(request.conversationId, request.idempotencyKey),
      };

      // capture === false → 3DS provizyon (pre-auth) akışı. Callback'ten sonra
      // completeThreeDSPayment provizyonu oluşturur; çekim capturePayment ile.
      const endpoint =
        request.capture === false
          ? '/payment/3dsecure/initialize/preauth'
          : '/payment/3dsecure/initialize';
      const response = await this.sendRequest<IyzicoThreeDSInitResponse>(
        endpoint,
        iyzicoRequest
      );

      // İyzico threeDSHtmlContent'i Base64 encoded olarak döndürür, decode edelim
      let decodedHtmlContent: string | undefined;
      if (response.threeDSHtmlContent) {
        try {
          decodedHtmlContent = Buffer.from(response.threeDSHtmlContent, 'base64').toString('utf-8');
        } catch {
          // Eğer decode edilemezse, raw halini kullan
          decodedHtmlContent = response.threeDSHtmlContent;
        }
      }

      return {
        status: this.mapStatus(response.status),
        threeDSHtmlContent: decodedHtmlContent,
        paymentId: response.paymentId,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || '3DS initialization failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * 3D Secure ödeme tamamla
   */
  async completeThreeDSPayment(callbackData: any): Promise<PaymentResponse> {
    try {
      // Callback'ten gelen token ve conversationId ile ödemeyi tamamla
      const response = await this.sendRequest<IyzicoPaymentResponse>('/payment/3dsecure/auth', {
        locale: this.config.locale || 'tr',
        conversationId: callbackData.conversationId,
        paymentId: callbackData.paymentId,
        conversationData: callbackData.conversationData,
      });

      return {
        status: this.mapStatus(response.status),
        paymentId: response.paymentId,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        errorGroup: response.errorGroup,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || '3DS completion failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * İade işlemi
   */
  async refund(request: RefundRequest): Promise<RefundResponse> {
    try {
      const response = await this.sendRequest<IyzicoRefundResponse>('/payment/refund', {
        locale: this.config.locale || 'tr',
        conversationId: this.resolveConversationId(request.conversationId, request.idempotencyKey),
        paymentTransactionId: request.paymentId,
        price: request.price,
        currency: request.currency,
        ip: request.ip,
      });

      return {
        status: this.mapStatus(response.status),
        refundId: response.paymentTransactionId,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Refund failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * İptal işlemi
   */
  async cancel(request: CancelRequest): Promise<CancelResponse> {
    try {
      const response = await this.sendRequest<IyzicoCancelResponse>('/payment/cancel', {
        locale: this.config.locale || 'tr',
        conversationId: this.resolveConversationId(request.conversationId, request.idempotencyKey),
        paymentId: request.paymentId,
        ip: request.ip,
      });

      return {
        status: this.mapStatus(response.status),
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Cancel failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * Capture (PostAuth) — bir pre-auth (`capture: false`) ile tutulan tutarın
   * tamamını veya bir kısmını çeker.
   *
   * Kısmi capture için `amountMinor` (+ `currency`) verin; verilmezse provizyonun
   * tamamı çekilir. iyzico kısmi capture'da `paidPrice` alanını bekler.
   */
  async capturePayment(request: CaptureRequest): Promise<CaptureResponse> {
    try {
      const currency = (request.currency as string) || 'TRY';
      const paidPrice =
        request.amountMinor != null
          ? formatMinor(request.amountMinor, currency)
          : undefined;

      const response = await this.sendRequest<IyzicoPostAuthResponse>('/payment/postauth', {
        locale: this.config.locale || 'tr',
        conversationId: this.resolveConversationId(request.conversationId, request.idempotencyKey),
        paymentId: request.paymentId,
        // Tam capture'da paidPrice gönderilmez → iyzico provizyonun tamamını çeker.
        paidPrice,
        ip: request.ip,
      });

      const capturedAmountMinor =
        response.paidPrice != null
          ? toMinor(response.paidPrice, response.currency || currency)
          : request.amountMinor;

      return {
        status: this.mapStatus(response.status),
        paymentId: response.paymentId,
        capturedAmountMinor,
        currency: response.currency || currency,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Capture failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * Void — henüz capture edilmemiş bir pre-auth'u serbest bırakır. iyzico'da
   * ayrı bir void uç noktası yoktur; capture edilmemiş provizyon `/payment/cancel`
   * ile serbest bırakılır (aynı gün iptaliyle aynı uç nokta).
   */
  async voidAuthorization(
    request: VoidAuthorizationRequest,
  ): Promise<VoidAuthorizationResponse> {
    try {
      const response = await this.sendRequest<IyzicoCancelResponse>('/payment/cancel', {
        locale: this.config.locale || 'tr',
        conversationId: this.resolveConversationId(request.conversationId, request.idempotencyKey),
        paymentId: request.paymentId,
        ip: request.ip,
      });

      return {
        status: this.mapStatus(response.status),
        paymentId: response.paymentId,
        voidId: response.paymentId,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Void failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * ===================
   * SUBMERCHANT (Marketplace) METHODS
   * ===================
   */

  /** Ortak: PayfyioSubmerchant alanlarını iyzico submerchant gövdesine çevirir. */
  private mapSubmerchantBody(request: SubmerchantCreateRequest | SubmerchantUpdateRequest): Record<string, unknown> {
    return {
      locale: this.config.locale || 'tr',
      conversationId: request.conversationId,
      subMerchantExternalId: request.externalId,
      subMerchantType: request.type,
      address: request.address,
      // İşletme adı (name) ile yetkili kişi (contactName/Surname) ayrıdır.
      // iyzico PERSONAL/PRIVATE_COMPANY alt-satıcılarda contactName zorunlu.
      contactName: request.contactName,
      contactSurname: request.contactSurname,
      name: request.name,
      email: request.email,
      gsmNumber: request.gsmNumber,
      iban: request.iban,
      currency: request.currency,
      // Tüzel kişi
      legalCompanyTitle: request.legalCompanyTitle,
      taxOffice: request.taxOffice,
      taxNumber: request.taxNumber,
      // Şahıs
      identityNumber: request.identityNumber,
      // Güncellemede provider referansı
      subMerchantKey: (request as SubmerchantUpdateRequest).submerchantKey,
    };
  }

  private mapSubmerchantResponse(response: IyzicoSubmerchantResponse): SubmerchantResponse {
    return {
      status: this.mapStatus(response.status),
      submerchantKey: response.subMerchantKey,
      externalId: response.subMerchantExternalId,
      conversationId: response.conversationId,
      errorCode: response.errorCode,
      errorMessage: response.errorMessage,
      rawResponse: response,
    };
  }

  async createSubmerchant(request: SubmerchantCreateRequest): Promise<SubmerchantResponse> {
    try {
      const response = await this.sendRequest<IyzicoSubmerchantResponse>(
        '/onboarding/submerchant',
        this.mapSubmerchantBody(request),
      );
      return this.mapSubmerchantResponse(response);
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Submerchant create failed',
        rawResponse: error.response?.data,
      };
    }
  }

  async updateSubmerchant(request: SubmerchantUpdateRequest): Promise<SubmerchantResponse> {
    try {
      const response = await this.sendRequest<IyzicoSubmerchantResponse>(
        '/onboarding/submerchant/update',
        this.mapSubmerchantBody(request),
      );
      return this.mapSubmerchantResponse(response);
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Submerchant update failed',
        rawResponse: error.response?.data,
      };
    }
  }

  async retrieveSubmerchant(externalId: string): Promise<SubmerchantResponse> {
    try {
      const response = await this.sendRequest<IyzicoSubmerchantResponse>(
        '/onboarding/submerchant/detail',
        {
          locale: this.config.locale || 'tr',
          subMerchantExternalId: externalId,
        },
      );
      return this.mapSubmerchantResponse(response);
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Submerchant retrieve failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * Ödeme sorgulama
   */
  async getPayment(paymentId: string): Promise<PaymentResponse> {
    try {
      const response = await this.sendRequest<IyzicoPaymentResponse>('/payment/detail', {
        locale: this.config.locale || 'tr',
        paymentId: paymentId,
      });

      return {
        status: this.mapStatus(response.status),
        paymentId: response.paymentId,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        errorGroup: response.errorGroup,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Get payment failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * Checkout Form başlat
   */
  async initCheckoutForm(request: CheckoutFormRequest): Promise<CheckoutFormInitResponse> {
    try {
      const iyzicoRequest = this.mapToIyzicoCheckoutFormRequest(request);

      const response = await this.sendRequest<IyzicoCheckoutFormInitResponse>(
        '/payment/iyzipos/checkoutform/initialize/auth/ecom',
        iyzicoRequest
      );

      return {
        status: this.mapStatus(response.status),
        checkoutFormContent: response.checkoutFormContent,
        paymentPageUrl: response.paymentPageUrl,
        token: response.token,
        tokenExpireTime: response.tokenExpireTime,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Checkout form initialization failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * Checkout Form sonucunu sorgula
   */
  async retrieveCheckoutForm(
    token: string,
    conversationId?: string
  ): Promise<CheckoutFormRetrieveResponse> {
    try {
      const response = await this.sendRequest<IyzicoCheckoutFormRetrieveResponse>(
        '/payment/iyzipos/checkoutform/auth/ecom/detail',
        {
          locale: this.config.locale || 'tr',
          conversationId: conversationId,
          token: token,
        }
      );

      return {
        status: this.mapStatus(response.status),
        paymentId: response.paymentId,
        paymentStatus: response.paymentStatus,
        price: response.price,
        paidPrice: response.paidPrice,
        currency: response.currency,
        basketId: response.basketId,
        installment: response.installment,
        binNumber: response.binNumber,
        lastFourDigits: response.lastFourDigits,
        cardType: response.cardType,
        cardAssociation: response.cardAssociation,
        cardFamily: response.cardFamily,
        cardToken: response.cardToken,
        cardUserKey: response.cardUserKey,
        fraudStatus: response.fraudStatus,
        merchantCommissionRate: response.merchantCommissionRate,
        merchantCommissionRateAmount: response.merchantCommissionRateAmount,
        iyziCommissionRateAmount: response.iyziCommissionRateAmount,
        iyziCommissionFee: response.iyziCommissionFee,
        paymentTransactionId: response.paymentTransactionId,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Retrieve checkout form failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * ===================
   * SUBSCRIPTION METHODS
   * ===================
   */

  async initializeSubscription(
    request: SubscriptionInitializeRequest
  ): Promise<SubscriptionInitializeResponse> {
    try {
      const iyzicoRequest = {
        locale: request.locale || this.config.locale || 'tr',
        conversationId: request.conversationId,
        pricingPlanReferenceCode: request.pricingPlanReferenceCode,
        subscriptionInitialStatus: request.subscriptionInitialStatus,
        customer: {
          name: request.customer.name,
          surname: request.customer.surname,
          email: request.customer.email,
          gsmNumber: request.customer.gsmNumber,
          identityNumber: request.customer.identityNumber,
          billingAddress: {
            contactName: request.customer.billingAddress.contactName,
            city: request.customer.billingAddress.city,
            country: request.customer.billingAddress.country,
            address: request.customer.billingAddress.address,
            zipCode: request.customer.billingAddress.zipCode,
          },
          shippingAddress: request.customer.shippingAddress
            ? {
                contactName: request.customer.shippingAddress.contactName,
                city: request.customer.shippingAddress.city,
                country: request.customer.shippingAddress.country,
                address: request.customer.shippingAddress.address,
                zipCode: request.customer.shippingAddress.zipCode,
              }
            : undefined,
        },
        paymentCard: {
          cardHolderName: request.paymentCard.cardHolderName,
          cardNumber: request.paymentCard.cardNumber,
          expireMonth: request.paymentCard.expireMonth,
          expireYear: request.paymentCard.expireYear,
          cvc: request.paymentCard.cvc,
        },
      };

      const response = await this.sendRequest<any>('/v2/subscription/initialize', iyzicoRequest);

      return response;
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Subscription initialization failed',
        errorCode: error.response?.data?.errorCode,
      };
    }
  }

  async cancelSubscription(
    request: SubscriptionCancelRequest
  ): Promise<SubscriptionCancelResponse> {
    try {
      const response = await this.sendRequest<any>(
        `/v2/subscription/subscriptions/${request.subscriptionReferenceCode}/cancel`,
        {}
      );

      return response;
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Subscription cancellation failed',
        errorCode: error.response?.data?.errorCode,
      };
    }
  }

  async upgradeSubscription(
    request: SubscriptionUpgradeRequest
  ): Promise<SubscriptionUpgradeResponse> {
    try {
      const iyzicoRequest = {
        newPricingPlanReferenceCode: request.newPricingPlanReferenceCode,
        useTrial: request.useTrial,
        resetRecurrenceCount: request.resetRecurrenceCount,
      };

      const response = await this.sendRequest<any>(
        `/v2/subscription/subscriptions/${request.subscriptionReferenceCode}/upgrade`,
        iyzicoRequest
      );

      return response;
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Subscription upgrade failed',
        errorCode: error.response?.data?.errorCode,
      };
    }
  }

  async retrieveSubscription(
    request: SubscriptionRetrieveRequest
  ): Promise<SubscriptionRetrieveResponse> {
    try {
      const response = await this.sendRequest<any>(
        `/v2/subscription/subscriptions/${request.subscriptionReferenceCode}`,
        {}
      );

      return response;
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Subscription retrieve failed',
        errorCode: error.response?.data?.errorCode,
      };
    }
  }

  async updateSubscriptionCard(
    request: SubscriptionCardUpdateRequest
  ): Promise<SubscriptionCardUpdateResponse> {
    try {
      const iyzicoRequest = {
        locale: request.locale || this.config.locale || 'tr',
        conversationId: request.conversationId,
        subscriptionReferenceCode: request.subscriptionReferenceCode,
        callbackUrl: request.callbackUrl,
      };

      const response = await this.sendRequest<any>(
        '/v2/subscription/card-update/checkoutform/initialize',
        iyzicoRequest
      );

      return response;
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Card update initialization failed',
        errorCode: error.response?.data?.errorCode,
      };
    }
  }

  async createSubscriptionProduct(
    request: SubscriptionProductCreateRequest
  ): Promise<SubscriptionProductResponse> {
    try {
      const iyzicoRequest = {
        locale: request.locale || this.config.locale || 'tr',
        conversationId: request.conversationId,
        name: request.name,
        description: request.description,
      };

      const response = await this.sendRequest<any>('/v2/subscription/products', iyzicoRequest);

      return response;
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Product creation failed',
        errorCode: error.response?.data?.errorCode,
      };
    }
  }

  async createPricingPlan(
    request: PricingPlanCreateRequest
  ): Promise<PricingPlanResponse> {
    try {
      const iyzicoRequest = {
        locale: request.locale || this.config.locale || 'tr',
        conversationId: request.conversationId,
        productReferenceCode: request.productReferenceCode,
        name: request.name,
        price: request.price,
        currency: request.currency || 'TRY',
        paymentInterval: request.paymentInterval,
        paymentIntervalCount: request.paymentIntervalCount,
        trialPeriodDays: request.trialPeriodDays,
        recurrenceCount: request.recurrenceCount,
      };

      const response = await this.sendRequest<any>(
        `/v2/subscription/products/${request.productReferenceCode}/pricing-plans`,
        iyzicoRequest
      );

      return response;
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Pricing plan creation failed',
        errorCode: error.response?.data?.errorCode,
      };
    }
  }

  /**
   * BIN sorgulama
   */
  async binCheck(binNumber: string): Promise<BinCheckResponse> {
    const request: IyzicoBinCheckRequest = {
      locale: this.config.locale,
      conversationId: '123456789',
      binNumber: binNumber,
    };

    const response = await this.sendRequest<IyzicoBinCheckResponse>('/payment/bin/check', request);

    if (response.status !== 'success') {
      throw new Error(response.errorMessage || 'BIN check failed');
    }

    return {
      binNumber: response.binNumber || binNumber,
      cardType: response.cardType || '',
      cardAssociation: response.cardAssociation || '',
      cardFamily: response.cardFamily || '',
      bankName: response.bankName || '',
      bankCode: response.bankCode || 0,
      commercial: response.commercial === 1,
      rawResponse: response,
    };
  }

  /**
   * Yan etkisiz kimlik testi: imzalı `/payment/bin/check` ile bilinen bir BIN.
   * `binCheck` hata kodunu düşürdüğü için `sendRequest` doğrudan çağrılır.
   */
  async verifyCredentials(): Promise<CredentialCheckResult> {
    try {
      const res = await this.sendRequest<IyzicoBinCheckResponse>('/payment/bin/check', {
        locale: this.config.locale,
        conversationId: 'verify-credentials',
        binNumber: '554960',
      });
      // shortcut: iyzico'nun 200 + status:failure ile döndüğü imza/anahtar hata kodları
      // repoda belgelenmemiş, UNKNOWN döner; sandbox'ta doğrulanınca AUTH_REJECTED'a eşlenmeli.
      return res?.status === 'success' ? { ok: true } : { ok: false, reason: 'UNKNOWN' };
    } catch (err) {
      return this.credentialFailure(err);
    }
  }

  /**
   * ===================
   * PWI (Payment With IBAN - Korumalı Havale/EFT) METHODS
   * ===================
   */

  /**
   * PWI request'ini İyzico formatına çevir
   */
  private mapToPWIRequest(request: PWIPaymentRequest): IyzicoPWIPaymentRequest {
    return {
      locale: this.config.locale || 'tr',
      conversationId: request.conversationId,
      price: request.price,
      paidPrice: request.paidPrice,
      currency: request.currency,
      basketId: request.basketId,
      paymentGroup: 'PRODUCT',
      callbackUrl: request.callbackUrl,
      buyer: {
        id: request.buyer.id,
        name: request.buyer.name,
        surname: request.buyer.surname,
        gsmNumber: request.buyer.gsmNumber,
        email: request.buyer.email,
        identityNumber: request.buyer.identityNumber,
        registrationAddress: request.buyer.registrationAddress,
        ip: request.buyer.ip,
        city: request.buyer.city,
        country: request.buyer.country,
        zipCode: request.buyer.zipCode,
      },
      shippingAddress: {
        contactName: request.shippingAddress.contactName,
        city: request.shippingAddress.city,
        country: request.shippingAddress.country,
        address: request.shippingAddress.address,
        zipCode: request.shippingAddress.zipCode,
      },
      billingAddress: {
        contactName: request.billingAddress.contactName,
        city: request.billingAddress.city,
        country: request.billingAddress.country,
        address: request.billingAddress.address,
        zipCode: request.billingAddress.zipCode,
      },
      basketItems: request.basketItems.map((item) => ({
        id: item.id,
        name: item.name,
        category1: item.category1,
        category2: item.category2,
        itemType: item.itemType,
        price: item.price,
      })),
    };
  }

  /**
   * PWI Ödeme Başlat
   *
   * Korumalı havale/EFT ile ödeme başlatır. Kullanıcıya IBAN numarası ve ödeme bilgileri gösterilir.
   * Kullanıcı havale yaptıktan sonra, ödeme onaylandığında satıcıya aktarılır.
   *
   * @param request - PWI ödeme isteği parametreleri
   * @returns PWI ödeme başlatma yanıtı (HTML içeriği, token, ödeme sayfası URL'i)
   *
   * @example
   * ```typescript
   * const result = await iyzico.initPWIPayment({
   *   price: '100.00',
   *   paidPrice: '100.00',
   *   currency: Currency.TRY,
   *   basketId: 'B67832',
   *   callbackUrl: 'https://your-site.com/payment/callback',
   *   buyer: { ... },
   *   shippingAddress: { ... },
   *   billingAddress: { ... },
   *   basketItems: [ ... ]
   * });
   *
   * if (result.status === 'success') {
   *   // Option 1: HTML içeriğini göster
   *   document.body.innerHTML = result.htmlContent;
   *
   *   // Option 2: Ödeme sayfasına yönlendir
   *   window.location.href = result.paymentPageUrl;
   * }
   * ```
   */
  async initPWIPayment(request: PWIPaymentRequest): Promise<PWIPaymentInitResponse> {
    try {
      const iyzicoRequest = this.mapToPWIRequest(request);

      const response = await this.sendRequest<IyzicoPWIPaymentInitResponse>(
        '/payment/iyzipos/item/initialize',
        iyzicoRequest
      );

      return {
        status: this.mapStatus(response.status),
        htmlContent: response.htmlContent,
        token: response.token,
        tokenExpireTime: response.tokenExpireTime,
        paymentPageUrl: response.paymentPageUrl,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'PWI payment initialization failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * PWI Ödeme Sorgula
   *
   * Başlatılmış PWI ödemesinin durumunu sorgular.
   * Havale yapıldıysa ödeme bilgilerini, yapılmadıysa IBAN ve banka bilgilerini döndürür.
   *
   * @param token - PWI ödeme token'ı (initPWIPayment metodundan döner)
   * @param conversationId - Opsiyonel conversation ID
   * @returns PWI ödeme durumu ve detayları
   *
   * @example
   * ```typescript
   * const result = await iyzico.retrievePWIPayment(token);
   *
   * if (result.status === 'success') {
   *   if (result.paymentStatus === 'SUCCESS') {
   *     console.log('Ödeme başarılı:', result.paymentId);
   *   } else if (result.paymentStatus === 'WAITING') {
   *     console.log('Havale bekleniyor');
   *     console.log('IBAN:', result.iban);
   *     console.log('Banka:', result.bankName);
   *   }
   * }
   * ```
   */
  async retrievePWIPayment(
    token: string,
    conversationId?: string
  ): Promise<PWIPaymentRetrieveResponse> {
    try {
      const response = await this.sendRequest<IyzicoPWIPaymentRetrieveResponse>(
        '/payment/iyzipos/item/detail',
        {
          locale: this.config.locale || 'tr',
          conversationId: conversationId,
          token: token,
        }
      );

      return {
        status: this.mapStatus(response.status),
        token: response.token,
        callbackUrl: response.callbackUrl,
        paymentStatus: response.paymentStatus,
        paymentId: response.paymentId,
        price: response.price,
        paidPrice: response.paidPrice,
        currency: response.currency,
        basketId: response.basketId,
        merchantCommissionRate: response.merchantCommissionRate,
        merchantCommissionRateAmount: response.merchantCommissionRateAmount,
        iyziCommissionRateAmount: response.iyziCommissionRateAmount,
        iyziCommissionFee: response.iyziCommissionFee,
        iban: response.iban,
        bankName: response.bankName,
        buyerName: response.buyerName,
        buyerSurname: response.buyerSurname,
        buyerEmail: response.buyerEmail,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'PWI payment retrieve failed',
        rawResponse: error.response?.data,
      };
    }
  }

  /**
   * ===================
   * INSTALLMENT (Taksit) METHODS
   * ===================
   */

  /**
   * Taksit Sorgulama
   *
   * Belirli bir BIN numarası ve tutar için kullanılabilir taksit seçeneklerini sorgular.
   * Her banka için farklı taksit oranlarını ve toplam tutarları gösterir.
   *
   * @param request - Taksit sorgulama isteği (BIN numarası ve tutar)
   * @returns Taksit seçenekleri ve detayları
   *
   * @example
   * ```typescript
   * const result = await iyzico.installmentInfo({
   *   binNumber: '552879',
   *   price: '100.00'
   * });
   *
   * if (result.status === 'success' && result.installmentDetails) {
   *   result.installmentDetails.forEach(detail => {
   *     console.log(`Banka: ${detail.bankName}`);
   *     console.log(`Kart Ailesi: ${detail.cardFamilyName}`);
   *     detail.installmentPrices.forEach(installment => {
   *       console.log(`${installment.installmentNumber} taksit: ${installment.totalPrice} TL (Taksit başına: ${installment.installmentPrice} TL)`);
   *     });
   *   });
   * }
   * ```
   */
  async installmentInfo(request: InstallmentInfoRequest): Promise<InstallmentInfoResponse> {
    try {
      const iyzicoRequest: IyzicoInstallmentInfoRequest = {
        locale: this.config.locale || 'tr',
        conversationId: request.conversationId,
        binNumber: request.binNumber,
        price: request.price,
      };

      const response = await this.sendRequest<IyzicoInstallmentInfoResponse>(
        '/payment/iyzipos/installment',
        iyzicoRequest
      );

      return {
        status: this.mapStatus(response.status),
        installmentDetails: response.installmentDetails,
        conversationId: response.conversationId,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        rawResponse: response,
      };
    } catch (error: any) {
      return {
        status: PaymentStatus.FAILURE,
        errorMessage: error.message || 'Installment info request failed',
        rawResponse: error.response?.data,
      };
    }
  }
}
