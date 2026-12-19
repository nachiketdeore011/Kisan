import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../../common/exceptions/app.exception';
import type { PaymentProvider } from '../../../generated/prisma/client';
import {
  GATEWAY_NORMALIZED_STATUSES,
  type NormalizedGatewayRefundResponse,
  type NormalizedGatewayResponse,
  REFUND_GATEWAY_NORMALIZED_STATUSES,
} from './payment-gateway.interface';

export interface ValidateGatewayResponseOptions {
  expectedProvider: PaymentProvider;
  expectedAmountPaise: number;
  expectedCurrency: string;
  requireReference?: boolean;
  isInitiation?: boolean;
}

export interface ValidateGatewayRefundResponseOptions {
  expectedProvider: PaymentProvider;
  expectedAmountPaise: number;
  expectedCurrency: string;
  expectedOriginalTransactionRef: string;
}

@Injectable()
export class PaymentGatewayResponseValidator {
  validate(
    response: NormalizedGatewayResponse,
    options: ValidateGatewayResponseOptions,
  ): NormalizedGatewayResponse {
    if (!response || typeof response !== 'object') {
      throw new AppException(
        'Payment provider returned an invalid response.',
        HttpStatus.BAD_GATEWAY,
        'INVALID_GATEWAY_RESPONSE',
      );
    }

    if (response.provider !== options.expectedProvider) {
      throw new AppException(
        'Payment provider response did not match the selected provider.',
        HttpStatus.BAD_GATEWAY,
        'INVALID_GATEWAY_RESPONSE',
      );
    }

    if (!GATEWAY_NORMALIZED_STATUSES.includes(response.normalizedStatus)) {
      throw new AppException(
        'Payment provider returned an unrecognized status.',
        HttpStatus.BAD_GATEWAY,
        'INVALID_GATEWAY_RESPONSE',
      );
    }

    if (response.currency !== options.expectedCurrency) {
      throw new AppException(
        'Payment provider returned an unsupported currency.',
        HttpStatus.CONFLICT,
        'UNSUPPORTED_CURRENCY',
      );
    }

    if (response.amountPaise !== null) {
      if (!Number.isInteger(response.amountPaise) || response.amountPaise <= 0) {
        throw new AppException(
          'Payment provider returned an invalid monetary amount.',
          HttpStatus.BAD_GATEWAY,
          'INVALID_GATEWAY_RESPONSE',
        );
      }

      if (response.amountPaise !== options.expectedAmountPaise) {
        throw new AppException(
          'Payment provider amount does not match expected order amount.',
          HttpStatus.CONFLICT,
          'PAYMENT_AMOUNT_MISMATCH',
        );
      }
    }

    if (
      options.requireReference &&
      (response.normalizedStatus === 'CREATED' ||
        response.normalizedStatus === 'PENDING' ||
        response.normalizedStatus === 'SUCCESS') &&
      !response.providerOrderRef &&
      !response.providerTransactionRef
    ) {
      throw new AppException(
        'Payment provider response is missing required transaction references.',
        HttpStatus.BAD_GATEWAY,
        'INVALID_GATEWAY_RESPONSE',
      );
    }

    if (options.isInitiation && response.isAuthoritativelyVerified) {
      throw new AppException(
        'Payment initiation responses cannot bypass authoritative verification.',
        HttpStatus.BAD_GATEWAY,
        'INVALID_GATEWAY_RESPONSE',
      );
    }

    return response;
  }

  validateRefundResponse(
    response: NormalizedGatewayRefundResponse,
    options: ValidateGatewayRefundResponseOptions,
  ): NormalizedGatewayRefundResponse {
    if (!response || typeof response !== 'object') {
      throw new AppException(
        'Refund provider returned an invalid response',
        HttpStatus.BAD_GATEWAY,
        'REFUND_PROVIDER_RESPONSE_INVALID',
      );
    }

    if (
      response.provider !== options.expectedProvider ||
      !REFUND_GATEWAY_NORMALIZED_STATUSES.includes(response.normalizedStatus)
    ) {
      throw new AppException(
        'Refund provider returned an invalid response',
        HttpStatus.BAD_GATEWAY,
        'REFUND_PROVIDER_RESPONSE_INVALID',
      );
    }

    if (
      response.originalProviderTransactionRef !== null &&
      response.originalProviderTransactionRef !== options.expectedOriginalTransactionRef
    ) {
      throw new AppException(
        'Provider reference does not match the original payment',
        HttpStatus.CONFLICT,
        'REFUND_PROVIDER_REFERENCE_MISMATCH',
      );
    }

    if (response.currency !== options.expectedCurrency) {
      throw new AppException(
        'Provider currency does not match the payment currency',
        HttpStatus.CONFLICT,
        'REFUND_PROVIDER_CURRENCY_MISMATCH',
      );
    }

    if (response.amountPaise !== null) {
      if (!Number.isInteger(response.amountPaise) || response.amountPaise <= 0) {
        throw new AppException(
          'Refund provider returned an invalid amount',
          HttpStatus.BAD_GATEWAY,
          'REFUND_PROVIDER_RESPONSE_INVALID',
        );
      }

      if (response.amountPaise !== options.expectedAmountPaise) {
        throw new AppException(
          'Provider refund amount does not match the requested amount',
          HttpStatus.CONFLICT,
          'REFUND_PROVIDER_AMOUNT_MISMATCH',
        );
      }
    }

    if (response.normalizedStatus === 'SUCCEEDED') {
      if (!response.providerRefundRef || !response.providerRefundRef.trim()) {
        throw new AppException(
          'Refund provider response is missing refund reference',
          HttpStatus.BAD_GATEWAY,
          'REFUND_PROVIDER_RESPONSE_INVALID',
        );
      }

      if (!response.isAuthoritativelyVerified) {
        throw new AppException(
          'Provider refund result is not authoritatively verified',
          HttpStatus.CONFLICT,
          'REFUND_PROVIDER_STATUS_UNVERIFIED',
        );
      }
    }

    return response;
  }
}
