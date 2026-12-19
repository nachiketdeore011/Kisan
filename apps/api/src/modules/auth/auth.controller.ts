import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor, type RequestWithActor } from '../../common/decorators/current-actor.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import type { AppConfig } from '../../config/app.config';
import { UserType } from '../../generated/prisma/client';
import {
  clearAuthCookies,
  isOriginAllowedForCookieRefresh,
  readRefreshCookie,
  setAuthCookies,
  verifyCsrfDoubleSubmit,
} from './auth-cookie.util';
import { AuthExceptionFilter } from './auth-exception.filter';
import { AuthService } from './auth.service';
import {
  RefreshTokenDto,
  SendCustomerOtpDto,
  SendGuestOrderOtpDto,
  StaffLoginDto,
  VerifyCustomerOtpDto,
  VerifyGuestOrderOtpDto,
} from './dto/auth.dto';

@ApiTags('Authentication')
@UseFilters(AuthExceptionFilter)
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  private extractMeta(req: RequestWithActor, correlationId?: string) {
    return {
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
      correlationId,
    };
  }

  private getCookieSettings() {
    const appCfg = this.configService.get<AppConfig>('app');
    const env = appCfg?.environment ?? process.env.NODE_ENV ?? 'development';
    return {
      environment: env,
      allowedOrigins: appCfg?.corsOrigins ?? ['http://localhost:3000'],
      enabled: appCfg?.auth?.cookieEnabled ?? true,
      secure: appCfg?.auth?.cookieSecure ?? (env === 'production' || env === 'staging'),
      sameSite: appCfg?.auth?.cookieSameSite ?? 'lax',
      domain: appCfg?.auth?.cookieDomain,
      refreshTtlSeconds: appCfg?.auth?.refreshTokenTtlSeconds ?? 30 * 24 * 60 * 60,
    };
  }

  @Post('customer/send-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a hashed OTP challenge for customer registration or login' })
  @ApiOkResponse()
  sendCustomerOtp(
    @Body() dto: SendCustomerOtpDto,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.sendCustomerOtp(dto, this.extractMeta(req, correlationId));
  }

  @Post('customer/verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify customer OTP challenge and issue access + refresh tokens' })
  @ApiOkResponse()
  async verifyCustomerOtp(
    @Body() dto: VerifyCustomerOtpDto,
    @Req() req: RequestWithActor,
    @Res({ passthrough: true }) res: Response,
    @CorrelationId() correlationId?: string,
  ) {
    const result = await this.authService.verifyCustomerOtp(
      dto,
      this.extractMeta(req, correlationId),
    );
    setAuthCookies(res, 'customer', result.refreshToken, this.getCookieSettings());
    return result;
  }

  @Post('staff/login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate staff account and issue rotating session tokens' })
  @ApiOkResponse()
  async staffLogin(
    @Body() dto: StaffLoginDto,
    @Req() req: RequestWithActor,
    @Res({ passthrough: true }) res: Response,
    @CorrelationId() correlationId?: string,
  ) {
    const result = await this.authService.staffLogin(dto, this.extractMeta(req, correlationId));
    setAuthCookies(res, 'staff', result.refreshToken, this.getCookieSettings());
    return result;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue a fresh token pair' })
  @ApiOkResponse()
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: RequestWithActor,
    @Res({ passthrough: true }) res: Response,
    @CorrelationId() correlationId?: string,
  ) {
    const cookieSettings = this.getCookieSettings();
    let refreshToken = dto.refreshToken?.trim();
    const usedCookie = !refreshToken;

    if (usedCookie) {
      if (
        !isOriginAllowedForCookieRefresh(
          req,
          cookieSettings.allowedOrigins,
          cookieSettings.environment,
        )
      ) {
        throw new AppException(
          'Origin is not permitted for cookie-based session refresh',
          HttpStatus.FORBIDDEN,
          AUTH_ERROR_CODES.AUTH_CSRF_INVALID,
        );
      }

      if (!verifyCsrfDoubleSubmit(req)) {
        throw new AppException(
          'Missing or invalid CSRF token for session refresh',
          HttpStatus.FORBIDDEN,
          AUTH_ERROR_CODES.AUTH_CSRF_INVALID,
        );
      }

      refreshToken = readRefreshCookie(req, dto.scope);
    }

    if (!refreshToken) {
      throw new AppException(
        'Refresh token is required',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_REFRESH_TOKEN_REQUIRED,
      );
    }

    const rotated = await this.authService.refresh(
      { refreshToken, scope: dto.scope },
      this.extractMeta(req, correlationId),
    );
    const scope = rotated.userType === UserType.STAFF ? 'staff' : 'customer';
    setAuthCookies(res, scope, rotated.refreshToken, cookieSettings);

    // Avoid echoing raw refresh tokens when caller used HttpOnly cookie refresh.
    if (usedCookie) {
      const { refreshToken: _omit, ...safePayload } = rotated;
      return safePayload;
    }

    return rotated;
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the current authentication session' })
  @ApiOkResponse()
  async logout(
    @CurrentActor() actor: AuthenticatedActor,
    @Req() req: RequestWithActor,
    @Res({ passthrough: true }) res: Response,
    @CorrelationId() correlationId?: string,
  ) {
    const result = await this.authService.logout(
      actor,
      req.authSessionId,
      this.extractMeta(req, correlationId),
    );
    const cookieSettings = this.getCookieSettings();
    clearAuthCookies(res, actor.kind === 'STAFF' ? 'staff' : 'customer', cookieSettings);
    return result;
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke all active sessions for the authenticated user' })
  @ApiOkResponse()
  async logoutAll(
    @CurrentActor() actor: AuthenticatedActor,
    @Req() req: RequestWithActor,
    @Res({ passthrough: true }) res: Response,
    @CorrelationId() correlationId?: string,
  ) {
    const result = await this.authService.logoutAll(actor, this.extractMeta(req, correlationId));
    clearAuthCookies(res, 'all', this.getCookieSettings());
    return result;
  }

  @Post('guest-order/send-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send OTP to verify ownership of a guest order' })
  @ApiOkResponse()
  sendGuestOrderOtp(
    @Body() dto: SendGuestOrderOtpDto,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.sendGuestOrderOtp(dto, this.extractMeta(req, correlationId));
  }

  @Post('guest-order/verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify guest order OTP and issue a scoped guest order token' })
  @ApiOkResponse()
  verifyGuestOrderOtp(
    @Body() dto: VerifyGuestOrderOtpDto,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.verifyGuestOrderOtp(dto, this.extractMeta(req, correlationId));
  }
}
