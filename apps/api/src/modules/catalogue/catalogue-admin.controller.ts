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
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { CatalogueAdminService } from './catalogue-admin.service';
import { CatalogueExceptionFilter } from './catalogue-exception.filter';
import {
  AdminProductQueryDto,
  CreateCategoryDto,
  CreateProductCertificateDto,
  CreateProductClaimDto,
  CreateProductDto,
  CreateVariantDto,
  DecidePriceProposalDto,
  ProposePriceChangeDto,
  RejectProductDto,
  UpdateCategoryDto,
  UpdateProductDto,
  UpdateVariantDto,
  UploadProductImageDto,
} from './dto/catalogue.dto';

@ApiTags('Admin Catalogue Management')
@ApiBearerAuth('bearer')
@UseFilters(CatalogueExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/catalogue')
export class CatalogueAdminController {
  constructor(private readonly adminService: CatalogueAdminService) {}

  @Get('categories')
  @ApiOperation({ summary: 'List all categories for administration' })
  listCategories(@CurrentActor() actor: AuthenticatedActor) {
    return this.adminService.listCategories(actor);
  }

  @Post('categories')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new product category' })
  createCategory(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateCategoryDto) {
    return this.adminService.createCategory(actor, dto);
  }

  @Patch('categories/:categoryId')
  @ApiOperation({ summary: 'Update a category (with circular-parent protection)' })
  updateCategory(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('categoryId', new ParseUUIDPipe({ version: '4' })) categoryId: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.adminService.updateCategory(actor, categoryId, dto);
  }

  @Get('products')
  @ApiOperation({ summary: 'List all products with admin filters' })
  listProducts(@CurrentActor() actor: AuthenticatedActor, @Query() query: AdminProductQueryDto) {
    return this.adminService.listProducts(actor, query);
  }

  @Get('products/:productId')
  @ApiOperation({ summary: 'Get full product details including pending claims & history' })
  getProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.adminService.getProductById(actor, productId);
  }

  @Post('products')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a draft product' })
  createProduct(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateProductDto) {
    return this.adminService.createProduct(actor, dto);
  }

  @Patch('products/:productId')
  @ApiOperation({ summary: 'Update product details' })
  updateProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.adminService.updateProduct(actor, productId, dto);
  }

  @Post('products/:productId/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit product for approval' })
  submitProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.adminService.submitProductForApproval(actor, productId);
  }

  @Post('products/:productId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve a product (MAIN_ADMIN)' })
  approveProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.adminService.approveProduct(actor, productId);
  }

  @Post('products/:productId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a product with reason (MAIN_ADMIN)' })
  rejectProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: RejectProductDto,
  ) {
    return this.adminService.rejectProduct(actor, productId, dto);
  }

  @Post('products/:productId/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Publish a product after verifying variant & claim requirements' })
  publishProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.adminService.publishProduct(actor, productId);
  }

  @Post('products/:productId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a product and unpublish it' })
  archiveProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.adminService.archiveProduct(actor, productId);
  }

  @Post('products/:productId/variants')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a product variant with unique SKU and fixed pack size' })
  createVariant(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: CreateVariantDto,
  ) {
    return this.adminService.createVariant(actor, productId, dto);
  }

  @Patch('variants/:variantId')
  @ApiOperation({ summary: 'Update non-price variant attributes' })
  updateVariant(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('variantId', new ParseUUIDPipe({ version: '4' })) variantId: string,
    @Body() dto: UpdateVariantDto,
  ) {
    return this.adminService.updateVariant(actor, variantId, dto);
  }

  @Post('variants/:variantId/price-proposals')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Propose a retail selling price change preserving history' })
  proposePrice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('variantId', new ParseUUIDPipe({ version: '4' })) variantId: string,
    @Body() dto: ProposePriceChangeDto,
  ) {
    return this.adminService.proposePriceChange(actor, variantId, dto);
  }

  @Post('price-proposals/:proposalId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve a price proposal (MAIN_ADMIN)' })
  approvePrice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('proposalId', new ParseUUIDPipe({ version: '4' })) proposalId: string,
    @Body() dto: DecidePriceProposalDto,
  ) {
    return this.adminService.approvePriceProposal(actor, proposalId, dto);
  }

  @Post('price-proposals/:proposalId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a price proposal (MAIN_ADMIN)' })
  rejectPrice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('proposalId', new ParseUUIDPipe({ version: '4' })) proposalId: string,
    @Body() dto: DecidePriceProposalDto,
  ) {
    return this.adminService.rejectPriceProposal(actor, proposalId, dto);
  }

  @Post('products/:productId/images')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Upload product image to MinIO object storage' })
  uploadImage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: UploadProductImageDto,
  ) {
    return this.adminService.uploadProductImage(actor, productId, dto);
  }

  @Delete('images/:imageId')
  @ApiOperation({ summary: 'Remove product image metadata' })
  deleteImage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('imageId', new ParseUUIDPipe({ version: '4' })) imageId: string,
  ) {
    return this.adminService.deleteProductImage(actor, imageId);
  }

  @Post('products/:productId/certificates')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Attach a certificate record to a product' })
  addCertificate(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: CreateProductCertificateDto,
  ) {
    return this.adminService.addCertificate(actor, productId, dto);
  }

  @Post('certificates/:certificateId/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify a product certificate (MAIN_ADMIN)' })
  verifyCertificate(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('certificateId', new ParseUUIDPipe({ version: '4' })) certificateId: string,
  ) {
    return this.adminService.verifyCertificate(actor, certificateId);
  }

  @Post('products/:productId/claims')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a product claim pending verification' })
  addClaim(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: CreateProductClaimDto,
  ) {
    return this.adminService.addClaim(actor, productId, dto);
  }

  @Post('claims/:claimId/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify a product claim (MAIN_ADMIN)' })
  verifyClaim(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('claimId', new ParseUUIDPipe({ version: '4' })) claimId: string,
  ) {
    return this.adminService.verifyClaim(actor, claimId);
  }
}
