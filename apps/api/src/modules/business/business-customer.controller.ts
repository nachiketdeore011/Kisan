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
  Query,
  Res,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { BusinessCommerceService } from './business-commerce.service';
import { BusinessExceptionFilter } from './business-exception.filter';
import { BusinessOnboardingService, type UploadedBinaryFile } from './business-onboarding.service';
import {
  AddBusinessCartItemDto,
  BusinessCatalogueQueryDto,
  BusinessDocumentResponseDto,
  BusinessErrorEnvelopeDto,
  BusinessProfileResponseDto,
  CreateBusinessMembershipDto,
  CreateBusinessOrderDto,
  ListBusinessOrdersQueryDto,
  QuoteBusinessPricingDto,
  SubmitBusinessApplicationDto,
  UpdateBusinessCartItemDto,
  UpdateBusinessProfileDto,
  UploadBusinessDocumentBodyDto,
  VariantPricingQueryDto,
} from './dto/business.dto';

@ApiTags('B2B Business Customer & Purchasing')
@ApiBearerAuth('bearer')
@UseFilters(BusinessExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('business')
export class BusinessCustomerController {
  constructor(
    private readonly onboardingService: BusinessOnboardingService,
    private readonly commerceService: BusinessCommerceService,
  ) {}

  @Post('applications')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or submit a B2B business verification application' })
  @ApiCreatedResponse({ type: BusinessProfileResponseDto })
  @ApiBadRequestResponse({ type: BusinessErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  submitOrCreateApplication(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: SubmitBusinessApplicationDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.submitOrCreateApplication(actor, dto, correlationId);
  }

  @Post('applications/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit draft or updated business application for review' })
  @ApiOkResponse({ type: BusinessProfileResponseDto })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  submitApplicationForReview(
    @CurrentActor() actor: AuthenticatedActor,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.submitApplicationForReview(actor, correlationId);
  }

  @Post('application/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit draft or updated business application for review' })
  @ApiOkResponse({ type: BusinessProfileResponseDto })
  submitSingleApplicationForReview(
    @CurrentActor() actor: AuthenticatedActor,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.submitApplicationForReview(actor, correlationId);
  }

  @Get('application')
  @ApiOperation({ summary: 'Retrieve current customer business verification application state' })
  @ApiOkResponse()
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  getOwnApplication(@CurrentActor() actor: AuthenticatedActor) {
    return this.onboardingService.getOwnApplication(actor);
  }

  @Get('memberships')
  @ApiOperation({ summary: 'List authorized users associated with the business account' })
  listOwnMemberships(@CurrentActor() actor: AuthenticatedActor) {
    return this.onboardingService.listOwnMemberships(actor);
  }

  @Post('memberships')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add or update an authorized business membership for a user' })
  addBusinessMembership(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateBusinessMembershipDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.onboardingService.addBusinessMembership(actor, dto, correlationId);
  }

  @Delete('memberships/:membershipId')
  @ApiOperation({ summary: 'Revoke an authorized business user membership' })
  revokeBusinessMembership(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('membershipId', new ParseUUIDPipe({ version: '4' })) membershipId: string,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.onboardingService.revokeBusinessMembership(actor, membershipId, correlationId);
  }

  @Get('profile')
  @ApiOperation({ summary: 'Retrieve authenticated customer business profile' })
  @ApiOkResponse({ type: BusinessProfileResponseDto })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  getOwnProfile(@CurrentActor() actor: AuthenticatedActor): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.getOwnProfile(actor);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Update authenticated customer business profile' })
  @ApiOkResponse({ type: BusinessProfileResponseDto })
  @ApiBadRequestResponse({ type: BusinessErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  updateOwnProfile(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpdateBusinessProfileDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.updateOwnProfile(actor, dto, correlationId);
  }

  @Post('documents')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload or replace a private business verification document' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['documentType', 'file'],
      properties: {
        documentType: { type: 'string' },
        replacesDocumentId: { type: 'string', format: 'uuid' },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiCreatedResponse({ type: BusinessDocumentResponseDto })
  @ApiBadRequestResponse({ type: BusinessErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  uploadOwnDocument(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UploadBusinessDocumentBodyDto,
    @UploadedFile() file: UploadedBinaryFile | undefined,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessDocumentResponseDto> {
    return this.onboardingService.uploadOwnDocument(actor, dto, file, correlationId);
  }

  @Get('documents')
  @ApiOperation({ summary: 'View uploaded business verification documents and statuses' })
  @ApiOkResponse({ type: [BusinessDocumentResponseDto] })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  listOwnDocuments(
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<BusinessDocumentResponseDto[]> {
    return this.onboardingService.listOwnDocuments(actor);
  }

  @Get('documents/:documentId')
  @ApiOperation({ summary: 'Retrieve metadata for a single owned business verification document' })
  @ApiOkResponse({ type: BusinessDocumentResponseDto })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  getOwnDocument(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('documentId', new ParseUUIDPipe({ version: '4' })) documentId: string,
  ): Promise<BusinessDocumentResponseDto> {
    return this.onboardingService.getOwnDocument(actor, documentId);
  }

  @Get('documents/:documentId/download')
  @ApiProduces('application/octet-stream')
  @ApiOperation({ summary: 'Download own private business verification document' })
  async downloadOwnDocument(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('documentId', new ParseUUIDPipe({ version: '4' })) documentId: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.onboardingService.downloadOwnDocument(actor, documentId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(HttpStatus.OK).send(file.buffer);
  }

  @Get('catalogue')
  @ApiOperation({ summary: 'Retrieve approved B2B wholesale catalogue with tier pricing breaks' })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  getWholesaleCatalogue(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: BusinessCatalogueQueryDto,
  ) {
    return this.commerceService.getWholesaleCatalogue(actor, query);
  }

  @Get('catalogue/categories')
  @ApiOperation({ summary: 'List B2B-permitted categories for the authenticated business account' })
  getWholesaleCategories(@CurrentActor() actor: AuthenticatedActor) {
    return this.commerceService.getWholesaleCategories(actor);
  }

  @Get('products/:productId')
  @ApiOperation({ summary: 'Retrieve B2B wholesale product details and variant quantity breaks' })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  getProductForBusiness(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.commerceService.getProductForBusiness(actor, productId);
  }

  @Post('pricing/quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate an authoritative multi-line B2B wholesale price quote' })
  quoteBusinessPricing(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: QuoteBusinessPricingDto,
  ) {
    return this.commerceService.quoteBusinessPricing(actor, dto);
  }

  @Get('products/:productId/variants/:variantId/pricing')
  @ApiOperation({ summary: 'Retrieve approved B2B wholesale pricing breakdown for a variant' })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  getVariantPricing(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Param('variantId', new ParseUUIDPipe({ version: '4' })) variantId: string,
    @Query() query: VariantPricingQueryDto,
  ) {
    return this.commerceService.getVariantPricingForBusiness(actor, productId, variantId, query);
  }

  @Get('cart')
  @ApiOperation({ summary: 'Retrieve active B2B wholesale cart with recalculated pricing' })
  getCart(@CurrentActor() actor: AuthenticatedActor) {
    return this.commerceService.getOwnBusinessCart(actor);
  }

  @Post('cart/items')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add or set a product variant quantity in B2B cart' })
  addCartItem(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: AddBusinessCartItemDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.addOrSetCartItem(actor, dto, correlationId);
  }

  @Patch('cart/items/:itemId')
  @ApiOperation({
    summary: 'Update product variant quantity in B2B cart (by cartItemId or variantId)',
  })
  updateCartItem(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
    @Body() dto: UpdateBusinessCartItemDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.updateCartItem(actor, itemId, dto, correlationId);
  }

  @Delete('cart/items/:itemId')
  @ApiOperation({ summary: 'Remove product variant from B2B cart (by cartItemId or variantId)' })
  removeCartItem(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    return this.commerceService.removeCartItem(actor, itemId);
  }

  @Post('checkout/validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate B2B cart/items, stock, MOQ, and pricing prior to payment' })
  validateCheckout(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateBusinessOrderDto) {
    return this.commerceService.validateBusinessCheckout(actor, dto);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Checkout B2B order requiring online advance payment' })
  @ApiBadRequestResponse({ type: BusinessErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  checkoutOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateBusinessOrderDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.checkoutBusinessOrder(actor, dto, correlationId);
  }

  @Post('orders')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Place B2B wholesale order (alias for checkout)' })
  createOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateBusinessOrderDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.checkoutBusinessOrder(actor, dto, correlationId);
  }

  @Get('orders')
  @ApiOperation({ summary: 'List authenticated customer business orders' })
  listOrders(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListBusinessOrdersQueryDto,
  ) {
    return this.commerceService.listBusinessOrders(actor, query);
  }

  @Get('orders/:orderId')
  @ApiOperation({ summary: 'Retrieve business order details, payment, fulfilment, and invoices' })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  getOrderDetails(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.commerceService.getBusinessOrderDetails(actor, orderId);
  }

  @Get('orders/:orderId/invoice')
  @ApiOperation({ summary: 'Retrieve GST invoice summary for an owned business order' })
  getOrderInvoice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.commerceService.getOrderInvoice(actor, orderId);
  }

  @Get('orders/:orderId/invoice/download')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Download verified GST invoice PDF for an owned business order' })
  async downloadOrderInvoicePdf(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @CorrelationId() correlationId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.commerceService.downloadOrderInvoicePdf(actor, orderId, correlationId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(HttpStatus.OK).send(file.buffer);
  }

  @Get('orders/:orderId/refunds')
  @ApiOperation({ summary: 'Retrieve customer-safe refund history for an owned business order' })
  getOrderRefunds(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.commerceService.getOrderRefunds(actor, orderId);
  }

  @Get('orders/:orderId/credit-notes')
  @ApiOperation({ summary: 'Retrieve issued GST credit notes for an owned business order' })
  getOrderCreditNotes(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.commerceService.getOrderCreditNotes(actor, orderId);
  }

  @Post('orders/:orderId/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Recalculate prices/stock and populate B2B cart for reorder' })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  reorderOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.reorderBusinessOrder(actor, orderId, correlationId);
  }
}
