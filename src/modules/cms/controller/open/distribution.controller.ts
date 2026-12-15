import { crudErrors } from '../../../../core/crud/index.js';
import { Get, Param, Query, StreamableFile, Header } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { RawResponse } from '../../../../core/decorators/raw-response.decorator.js';
import { OpenController } from '../../../../core/endpoint/endpoint.decorators.js';
import { LoginOnly } from '../../../../core/permission/perms.decorator.js';
import { CmsDistribution } from '../../service/distribution.service.js';
@ApiExcludeController()
@OpenController('v1/:site/:locale')
export class CmsDistributionController {
  constructor(private readonly api: CmsDistribution) {}
  @Get('channels')
  @Header('Cache-Control', 'private, no-store')
  @LoginOnly()
  channels(@Param('site') site: string) {
    return this.api.channels(site);
  }
  @Get('contents')
  @Header('Cache-Control', 'private, no-store')
  @LoginOnly()
  contents(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Query('page') page?: string,
    @Query('channelId') channel?: string,
  ) {
    return this.api.contents(site, locale, undefined, page, channel);
  }
  @Get('contents/:slug')
  @Header('Cache-Control', 'private, no-store')
  @LoginOnly()
  detail(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Param('slug') slug: string,
  ) {
    return this.api.detail(site, locale, slug);
  }
  @Get('contents/:slug/media/:id')
  @RawResponse()
  @Header('X-Content-Type-Options', 'nosniff')
  @LoginOnly()
  @Header('Cache-Control', 'private, no-store')
  async file(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Param('slug') slug: string,
    @Param('id') id: string,
  ) {
    const file = await this.api.file(site, locale, slug, id);
    return new StreamableFile(file.data, {
      type: file.mime,
      length: file.data.length,
      disposition: 'attachment',
    });
  }
}
@ApiExcludeController()
@OpenController('v2/:site/:locale')
export class CmsSiteDistributionController {
  constructor(private readonly api: CmsDistribution) {}
  @Get('contents')
  @Header('Cache-Control', 'private, no-store')
  @LoginOnly()
  list(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Query('type') type?: string,
    @Query('page') page?: string,
  ) {
    if (page !== undefined && typeof page !== 'string')
      throw crudErrors.badRequest('页码无效');
    return this.api.contents(site, locale, undefined, page, undefined, {
      type,
    });
  }
  @Get('single/:type')
  @Header('Cache-Control', 'private, no-store')
  @LoginOnly()
  async single(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Param('type') type: string,
  ) {
    const item = (
      await this.api.contents(site, locale, undefined, undefined, undefined, {
        type,
        single: true,
      })
    ).list[0];
    if (!item) throw crudErrors.notFound();
    return item;
  }
  @Get('menus/:slot')
  @Header('Cache-Control', 'private, no-store')
  @LoginOnly()
  menu(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Param('slot') slot: string,
  ) {
    return this.api.navigation(site, locale, slot);
  }
  @Get('contents/:slug')
  @Header('Cache-Control', 'private, no-store')
  @LoginOnly()
  detail(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Param('slug') slug: string,
  ) {
    return this.api.detail(site, locale, slug, true);
  }
  @Get('contents/:slug/media/:id')
  @RawResponse()
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @LoginOnly()
  async file(
    @Param('site') site: string,
    @Param('locale') locale: string,
    @Param('slug') slug: string,
    @Param('id') id: string,
  ) {
    const file = await this.api.file(site, locale, slug, id, true);
    return new StreamableFile(file.data, {
      type: file.mime,
      length: file.data.length,
      disposition: 'attachment',
    });
  }
}
