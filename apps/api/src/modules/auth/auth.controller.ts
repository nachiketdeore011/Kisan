import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor, type RequestWithActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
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
  constructor(private readonly authService: AuthService) {}

  private extractMeta(req: RequestWithActor, correlationId?: string) {
    return {
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
      correlationId,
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
  verifyCustomerOtp(
    @Body() dto: VerifyCustomerOtpDto,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.verifyCustomerOtp(dto, this.extractMeta(req, correlationId));
  }

  @Post('staff/login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate staff account and issue rotating session tokens' })
  @ApiOkResponse()
  staffLogin(
    @Body() dto: StaffLoginDto,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.staffLogin(dto, this.extractMeta(req, correlationId));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue a fresh token pair' })
  @ApiOkResponse()
  refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.refresh(dto, this.extractMeta(req, correlationId));
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the current authentication session' })
  @ApiOkResponse()
  logout(
    @CurrentActor() actor: AuthenticatedActor,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.logout(actor, req.authSessionId, this.extractMeta(req, correlationId));
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke all active sessions for the authenticated user' })
  @ApiOkResponse()
  logoutAll(
    @CurrentActor() actor: AuthenticatedActor,
    @Req() req: RequestWithActor,
    @CorrelationId() correlationId?: string,
  ) {
    return this.authService.logoutAll(actor, this.extractMeta(req, correlationId));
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
