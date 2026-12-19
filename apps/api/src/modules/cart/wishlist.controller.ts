import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { CartExceptionFilter } from './cart-exception.filter';
import { CartService } from './cart.service';
import { AddWishlistItemDto, MoveWishlistToCartDto } from './dto/cart.dto';

@ApiTags('Wishlist')
@ApiBearerAuth('bearer')
@UseFilters(CartExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('wishlist')
export class WishlistController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  @ApiOperation({ summary: 'Retrieve authenticated customer wishlist' })
  getWishlist(@CurrentActor() actor: AuthenticatedActor) {
    return this.cartService.getWishlist(actor);
  }

  @Post('items')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a published product to customer wishlist' })
  addWishlistItem(@CurrentActor() actor: AuthenticatedActor, @Body() dto: AddWishlistItemDto) {
    return this.cartService.addWishlistItem(actor, dto);
  }

  @Delete('items/:itemId')
  @ApiOperation({ summary: 'Remove an item from customer wishlist' })
  removeWishlistItem(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    return this.cartService.removeWishlistItem(actor, itemId);
  }

  @Post('items/:itemId/move-to-cart')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move a wishlist product variant into the active B2C cart' })
  moveToCart(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
    @Body() dto: MoveWishlistToCartDto,
  ) {
    return this.cartService.moveWishlistItemToCart(actor, itemId, dto);
  }
}
