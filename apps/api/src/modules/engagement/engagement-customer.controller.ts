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
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { CartService } from '../cart/cart.service';
import { AddWishlistItemDto, MoveWishlistToCartDto } from '../cart/dto/cart.dto';
import { EngagementExceptionFilter } from './engagement-exception.filter';
import { EngagementService } from './engagement.service';
import { CreateProductReviewDto, UpdateProductReviewDto } from './dto/engagement.dto';

@ApiTags('Wishlist, Recently Viewed & Verified Reviews')
@UseFilters(EngagementExceptionFilter)
@Controller()
export class EngagementCustomerController {
  constructor(
    private readonly engagementService: EngagementService,
    private readonly cartService: CartService,
  ) {}

  // Wishlist aliases under /me/wishlist matching Task 29 contract
  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('me/wishlist')
  getWishlist(@CurrentActor() actor: AuthenticatedActor) {
    return this.cartService.getWishlist(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('me/wishlist/items')
  @HttpCode(HttpStatus.CREATED)
  addWishlistItem(@CurrentActor() actor: AuthenticatedActor, @Body() dto: AddWishlistItemDto) {
    return this.cartService.addWishlistItem(actor, dto);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Delete('me/wishlist/items/:itemId')
  removeWishlistItem(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    return this.cartService.removeWishlistItem(actor, itemId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('me/wishlist/items/:itemId/move-to-cart')
  @HttpCode(HttpStatus.OK)
  moveWishlistItem(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
    @Body() dto: MoveWishlistToCartDto,
  ) {
    return this.cartService.moveWishlistItemToCart(actor, itemId, dto);
  }

  // Recently Viewed
  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('me/recently-viewed')
  listRecentlyViewed(@CurrentActor() actor: AuthenticatedActor) {
    return this.engagementService.listRecentlyViewed(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('me/recently-viewed/:productId')
  @HttpCode(HttpStatus.OK)
  recordRecentlyViewed(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.engagementService.recordRecentlyViewed(actor, productId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Delete('me/recently-viewed')
  clearRecentlyViewed(@CurrentActor() actor: AuthenticatedActor) {
    return this.engagementService.clearRecentlyViewed(actor);
  }

  // Verified Product Reviews
  @Get('catalogue/products/:productId/reviews')
  @ApiOperation({ summary: 'List approved verified reviews and rating summary for a product' })
  listReviews(@Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string) {
    return this.engagementService.listApprovedProductReviews(productId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('catalogue/products/:productId/reviews')
  @HttpCode(HttpStatus.CREATED)
  submitReview(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Body() dto: CreateProductReviewDto,
  ) {
    return this.engagementService.submitProductReview(actor, productId, dto);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Patch('me/reviews/:reviewId')
  updateOwnReview(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
    @Body() dto: UpdateProductReviewDto,
  ) {
    return this.engagementService.updateOwnReview(actor, reviewId, dto);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Delete('me/reviews/:reviewId')
  deleteOwnReview(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
  ) {
    return this.engagementService.deleteOwnReview(actor, reviewId);
  }

  @Post('catalogue/products/:productId/reviews/:reviewId/report')
  @HttpCode(HttpStatus.OK)
  reportReview(
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
  ) {
    return this.engagementService.reportReview(productId, reviewId);
  }
}
