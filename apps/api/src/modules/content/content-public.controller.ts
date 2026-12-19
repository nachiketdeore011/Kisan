import { Controller, Get, Param, Query, UseFilters } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { StandardErrorExceptionFilter } from '../../common/filters/standard-error-exception.filter';
import { ContentService } from './content.service';

@ApiTags('Public CMS Content')
@UseFilters(StandardErrorExceptionFilter)
@Controller('content')
export class ContentPublicController {
  constructor(private readonly contentService: ContentService) {}

  @Get('homepage')
  @ApiOperation({ summary: 'Retrieve published homepage content blocks' })
  getHomepage(@Query('locale') locale?: string) {
    return this.contentService.getHomepage(locale);
  }

  @Get('announcements')
  @ApiOperation({ summary: 'Retrieve active storefront announcements' })
  getAnnouncements(@Query('locale') locale?: string, @Query('placement') placement?: string) {
    return this.contentService.getActiveAnnouncements(locale, placement);
  }

  @Get('faq')
  @ApiOperation({ summary: 'Retrieve published FAQ page content' })
  getFaq(@Query('locale') locale?: string) {
    return this.contentService.getPublishedPageBySlug('faq', locale);
  }

  @Get('collections/:slug')
  @ApiOperation({ summary: 'Retrieve published editorial collection content' })
  getCollection(@Param('slug') slug: string, @Query('locale') locale?: string) {
    return this.contentService.getPublishedPageBySlug(`collection-${slug}`, locale);
  }

  @Get('pages/:slug')
  @ApiOperation({ summary: 'Retrieve published CMS page by slug' })
  getPage(@Param('slug') slug: string, @Query('locale') locale?: string) {
    return this.contentService.getPublishedPageBySlug(slug, locale);
  }
}
