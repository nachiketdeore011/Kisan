import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  RecordSearchEventDto,
  SearchProductsQueryDto,
  SearchSuggestionsQueryDto,
} from './dto/search.dto';
import { SearchService } from './search.service';

@ApiTags('Search & Discovery')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get('products')
  @ApiOperation({ summary: 'Search published catalogue products with filters and sorting' })
  @ApiOkResponse()
  searchProducts(@Query() query: SearchProductsQueryDto) {
    return this.searchService.searchProducts(query);
  }

  @Get('suggestions')
  @ApiOperation({ summary: 'Get autocomplete product, category, and popular query suggestions' })
  @ApiOkResponse()
  getSuggestions(@Query() query: SearchSuggestionsQueryDto) {
    return this.searchService.getSuggestions(query);
  }

  @Get('filters')
  @ApiOperation({ summary: 'Get available filter facets derived from real published products' })
  @ApiOkResponse()
  getFilters() {
    return this.searchService.getFilters();
  }

  @Post('events')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Record an anonymous aggregated search interaction event' })
  recordEvent(@Body() dto: RecordSearchEventDto) {
    return this.searchService.recordSearchEvent(dto);
  }
}
