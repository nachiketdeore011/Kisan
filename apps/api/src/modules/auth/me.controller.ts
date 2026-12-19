import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { CustomerAccountService } from './customer-account.service';
import {
  CreateAddressDto,
  UpdateAddressDto,
  UpdateConsentDto,
  UpdateProfileDto,
} from './dto/auth.dto';

@ApiTags('Customer Account & Identity')
@UseFilters(AuthExceptionFilter)
@UseGuards(ActorContextGuard)
@ApiBearerAuth('bearer')
@Controller('me')
export class MeController {
  constructor(private readonly accountService: CustomerAccountService) {}

  @Get()
  @ApiOperation({ summary: 'Retrieve authenticated user profile' })
  @ApiOkResponse()
  getMe(@CurrentActor() actor: AuthenticatedActor) {
    return this.accountService.getMe(actor);
  }

  @Patch()
  @ApiOperation({ summary: 'Update authenticated customer profile' })
  @ApiOkResponse()
  updateMe(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpdateProfileDto,
    @CorrelationId() correlationId?: string,
  ) {
    return this.accountService.updateMe(actor, dto, correlationId);
  }

  @Get('addresses')
  @ApiOperation({ summary: 'List saved customer addresses' })
  @ApiOkResponse()
  listAddresses(@CurrentActor() actor: AuthenticatedActor) {
    return this.accountService.listAddresses(actor);
  }

  @Post('addresses')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a saved customer address' })
  createAddress(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateAddressDto,
    @CorrelationId() correlationId?: string,
  ) {
    return this.accountService.createAddress(actor, dto, correlationId);
  }

  @Patch('addresses/:addressId')
  @ApiOperation({ summary: 'Update a saved customer address' })
  updateAddress(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('addressId', new ParseUUIDPipe({ version: '4' })) addressId: string,
    @Body() dto: UpdateAddressDto,
    @CorrelationId() correlationId?: string,
  ) {
    return this.accountService.updateAddress(actor, addressId, dto, correlationId);
  }

  @Patch('addresses/:addressId/default')
  @ApiOperation({ summary: 'Mark an address as default' })
  setDefaultAddress(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('addressId', new ParseUUIDPipe({ version: '4' })) addressId: string,
    @CorrelationId() correlationId?: string,
  ) {
    return this.accountService.setDefaultAddress(actor, addressId, correlationId);
  }

  @Delete('addresses/:addressId')
  @ApiOperation({ summary: 'Delete a saved customer address' })
  deleteAddress(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('addressId', new ParseUUIDPipe({ version: '4' })) addressId: string,
    @CorrelationId() correlationId?: string,
  ) {
    return this.accountService.deleteAddress(actor, addressId, correlationId);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'List active sessions for the authenticated user' })
  listSessions(@CurrentActor() actor: AuthenticatedActor, @Req() req: RequestWithActor) {
    return this.accountService.listSessions(actor, req.authSessionId);
  }

  @Delete('sessions/:sessionId')
  @ApiOperation({ summary: 'Revoke a specific active session' })
  revokeSession(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('sessionId', new ParseUUIDPipe({ version: '4' })) sessionId: string,
    @CorrelationId() correlationId?: string,
  ) {
    return this.accountService.revokeSession(actor, sessionId, correlationId);
  }

  @Get('consents')
  @ApiOperation({ summary: 'Retrieve current consents and recent consent history' })
  getConsents(@CurrentActor() actor: AuthenticatedActor) {
    return this.accountService.getConsents(actor);
  }

  @Patch('consents')
  @ApiOperation({ summary: 'Record a customer consent preference update' })
  updateConsent(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpdateConsentDto,
    @CorrelationId() correlationId?: string,
  ) {
    return this.accountService.updateConsent(actor, dto, correlationId);
  }
}
