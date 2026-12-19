import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ACTOR_TOKEN_VERIFIER,
  type ActorTokenVerifier,
  type AuthenticatedActor,
} from '../../common/auth/actor-context';
import { CurrentActor, type RequestWithActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { PrismaService } from '../../database/prisma.service';
import { AccountStatus, UserType } from '../../generated/prisma/client';
import { CartExceptionFilter } from './cart-exception.filter';
import { CartService, type CartIdentity } from './cart.service';
import {
  MergeGuestCartDto,
  UpdateCartItemQuantityDto,
  UpsertCartItemDto,
} from './dto/cart.dto';

@ApiTags('Shopping Cart')
@UseFilters(CartExceptionFilter)
@Controller('cart')
export class CartController {
  constructor(
    private readonly cartService: CartService,
    private readonly prisma: PrismaService,
    @Inject(ACTOR_TOKEN_VERIFIER) private readonly tokenVerifier: ActorTokenVerifier,
  ) {}

  private async resolveOptionalIdentity(
    req: RequestWithActor,
  ): Promise<{ identity: CartIdentity; actor?: AuthenticatedActor }> {
    const authHeader = req.header('authorization')?.trim();
    if (authHeader && /^Bearer\s+/i.test(authHeader)) {
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      const claims = await this.tokenVerifier.verifyToken(token, 'bearer');
      if (claims.kind === 'CUSTOMER') {
        const user = await this.prisma.user.findUnique({
          where: { id: claims.sub },
          include: { customerProfile: { select: { id: true } } },
        });
        if (
          user &&
          user.accountStatus === AccountStatus.ACTIVE &&
          user.userType === UserType.CUSTOMER &&
          user.customerProfile
        ) {
          const actor: AuthenticatedActor = {
            kind: 'CUSTOMER',
            userId: user.id,
            customerId: user.customerProfile.id,
          };
          return { identity: { customerId: user.customerProfile.id }, actor };
        }
      }
    }

    const guestCartToken = req.header('x-guest-cart-token')?.trim() || undefined;
    return { identity: { guestCartToken } };
  }

  @Get()
  @ApiOperation({ summary: 'Retrieve active B2C cart (authenticated customer or guest token)' })
  async getCart(@Req() req: RequestWithActor) {
    const { identity, actor } = await this.resolveOptionalIdentity(req);
    return this.cartService.getCart(identity, actor);
  }

  @Post('items')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add or update a variant quantity in the active B2C cart' })
  async upsertItem(@Req() req: RequestWithActor, @Body() dto: UpsertCartItemDto) {
    const { identity, actor } = await this.resolveOptionalIdentity(req);
    return this.cartService.upsertItem(identity, dto, actor);
  }

  @Patch('items/:itemId')
  @ApiOperation({ summary: 'Update quantity for an existing cart item' })
  async updateItem(
    @Req() req: RequestWithActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
    @Body() dto: UpdateCartItemQuantityDto,
  ) {
    const { identity, actor } = await this.resolveOptionalIdentity(req);
    return this.cartService.updateItemQuantity(identity, itemId, dto, actor);
  }

  @Delete('items/:itemId')
  @ApiOperation({ summary: 'Remove an item from the active B2C cart' })
  async removeItem(
    @Req() req: RequestWithActor,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    const { identity, actor } = await this.resolveOptionalIdentity(req);
    return this.cartService.removeItem(identity, itemId, actor);
  }

  @Delete()
  @ApiOperation({ summary: 'Clear all items in the active B2C cart' })
  async clearCart(@Req() req: RequestWithActor) {
    const { identity } = await this.resolveOptionalIdentity(req);
    return this.cartService.clearCart(identity);
  }

  @Post('validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-validate cart prices, availability, and live stock' })
  async validateCart(@Req() req: RequestWithActor) {
    const { identity, actor } = await this.resolveOptionalIdentity(req);
    return this.cartService.validateCart(identity, actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('merge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Merge a guest cart into the authenticated customer B2C cart' })
  mergeGuestCart(@CurrentActor() actor: AuthenticatedActor, @Body() dto: MergeGuestCartDto) {
    return this.cartService.mergeGuestCart(actor, dto);
  }
}
