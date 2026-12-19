import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export class UpsertCartItemDto {
  @IsUUID('4')
  productVariantId!: string;

  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;
}

export class UpdateCartItemQuantityDto {
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;
}

export class MergeGuestCartDto {
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  guestCartToken!: string;
}

export class AddWishlistItemDto {
  @IsUUID('4')
  productId!: string;
}

export class MoveWishlistToCartDto {
  @IsOptional()
  @IsUUID('4')
  productVariantId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity?: number;
}
