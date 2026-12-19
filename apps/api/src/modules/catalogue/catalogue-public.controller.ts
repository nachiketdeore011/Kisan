import { Controller, Get, Param, ParseUUIDPipe, Query, UseFilters } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CatalogueExceptionFilter } from './catalogue-exception.filter';
import { CatalogueService } from './catalogue.service';
import { CatalogueProductQueryDto } from './dto/catalogue.dto';

@ApiTags('Public Catalogue')
@UseFilters(CatalogueExceptionFilter)
@Controller('catalogue')
export class CataloguePublicController {
  constructor(private readonly catalogueService: CatalogueService) {}

  @Get('categories')
  @ApiOperation({ summary: 'List active, visible product categories' })
  @ApiOkResponse()
  listCategories() {
    return this.catalogueService.listPublicCategories();
  }

  @Get('categories/:slug')
  @ApiOperation({ summary: 'Get category details by slug' })
  @ApiOkResponse()
  getCategory(@Param('slug') slug: string) {
    return this.catalogueService.getPublicCategoryBySlug(slug);
  }

  @Get('products')
  @ApiOperation({ summary: 'Browse and search published catalogue products' })
  @ApiOkResponse()
  listProducts(@Query() query: CatalogueProductQueryDto) {
    return this.catalogueService.listPublicProducts(query);
  }

  @Get('products/:slug')
  @ApiOperation({ summary: 'Get published product detail by slug' })
  @ApiOkResponse()
  getProduct(@Param('slug') slug: string) {
    return this.catalogueService.getPublicProductBySlug(slug);
  }

  @Get('products/:productId/variants')
  @ApiOperation({ summary: 'Get active variants and live availability for a product' })
  @ApiOkResponse()
  getProductVariants(@Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string) {
    return this.catalogueService.getPublicProductVariants(productId);
  }

  @Get('products/:productId/recommendations')
  @ApiOperation({ summary: 'Get related products from the same category' })
  @ApiOkResponse()
  getRecommendations(@Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string) {
    return this.catalogueService.getRecommendations(productId);
  }
}
