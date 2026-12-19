import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import {
  InvoiceErrorEnvelopeDto,
  UpsertCompanyTaxProfileDto,
  UpsertProductTaxClassificationDto,
} from './dto/invoice.dto';
import { InvoiceExceptionFilter } from './invoice-exception.filter';
import { InvoiceService } from './invoice.service';

@ApiTags('Admin Tax Configuration')
@ApiBearerAuth('bearer')
@UseFilters(InvoiceExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/tax-configuration')
export class TaxConfigurationAdminController {
  constructor(private readonly invoiceService: InvoiceService) {}

  @Put('company-profile')
  @ApiOperation({
    summary: 'Create a versioned active company GST tax profile (MAIN_ADMIN only)',
  })
  @ApiOkResponse({ description: 'Versioned company tax profile saved' })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  upsertCompanyProfile(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpsertCompanyTaxProfileDto,
  ) {
    return this.invoiceService.upsertCompanyTaxProfile(actor, dto);
  }

  @Get('company-profile')
  @ApiOperation({ summary: 'Get active company GST tax profile (MAIN_ADMIN only)' })
  @ApiOkResponse({ description: 'Active company tax profile' })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  getCompanyProfile(@CurrentActor() actor: AuthenticatedActor) {
    return this.invoiceService.getActiveCompanyTaxProfile(actor);
  }

  @Put('products/:productId/classification')
  @ApiOperation({
    summary:
      'Configure versioned HSN/SAC and GST rate classification for a product (MAIN_ADMIN only)',
  })
  @ApiOkResponse({ description: 'Versioned product tax classification saved' })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  upsertProductClassification(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: UpsertProductTaxClassificationDto,
  ) {
    return this.invoiceService.upsertProductTaxClassification(actor, productId, dto);
  }

  @Get('products/:productId/classification')
  @ApiOperation({ summary: 'List product tax classifications (MAIN_ADMIN only)' })
  @ApiOkResponse({ description: 'Product tax classification history' })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  getProductClassification(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.invoiceService.getProductTaxClassifications(actor, productId);
  }
}
