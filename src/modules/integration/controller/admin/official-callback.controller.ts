import { Get, Header, HttpCode, Post, Query, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';
import type { Request } from 'express';
import { RawResponse } from '../../../../core/decorators/raw-response.decorator.js';
import {
  AdminController,
  Anonymous,
} from '../../../../core/endpoint/endpoint.decorators.js';
import { OfficialCallbackService } from '../../service/official-callback.service.js';

class SignedQuery {
  @Matches(/^[a-f0-9]{40}$/i) signature!: string;
  @Matches(/^\d{10,11}$/) timestamp!: string;
  @Matches(/^[a-zA-Z0-9_-]{1,128}$/) nonce!: string;
}
class Challenge extends SignedQuery {
  @Matches(/^[a-zA-Z0-9_-]{1,256}$/) echostr!: string;
}
class Delivery extends SignedQuery {
  @IsOptional() @Matches(/^[a-zA-Z0-9_-]{1,128}$/) openid?: string;
  @IsOptional() @IsIn(['raw']) encrypt_type?: string;
}

/** 公众号无法携带后台令牌，沿用匿名租户解析并核对部署给定的接收方。 */
@Anonymous()
@AdminController('integration/official-account/callback')
@ApiExcludeController()
export class OfficialCallbackController {
  constructor(private readonly service: OfficialCallbackService) {}

  @Get()
  @RawResponse()
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  verify(@Query() query: Challenge) {
    this.service.verify(query);
    return query.echostr;
  }

  @Post()
  @HttpCode(200)
  @RawResponse()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  receive(@Query() query: Delivery, @Req() req: Request) {
    return this.service.receive(query, req.body);
  }
}
