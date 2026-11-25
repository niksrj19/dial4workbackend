import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER } from '../../common/auth/role.enum';
import { AgreementsService } from './agreements.service';
import { CurrentAgreementQueryDto, PublishAgreementDto, UpdateConsentsDto } from './dto/agreements.dto';

@ApiTags('Agreements & consent')
@Controller()
export class AgreementsController {
  constructor(private readonly agreements: AgreementsService) {}

  /** The current agreement text + its short summary, in Hindi or English. */
  @Public()
  @Get('agreements/current')
  current(@Query() q: CurrentAgreementQueryDto) {
    return this.agreements.getCurrent(q.type, q.lang);
  }

  @ApiBearerAuth()
  @Post('agreements/:id/accept')
  accept(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.agreements.accept(user.id, id, req.ip, req.headers['user-agent']);
  }

  @ApiBearerAuth()
  @Get('me/consents')
  consents(@CurrentUser() user: AuthUser) {
    return this.agreements.listConsents(user.id);
  }

  /** e.g. { consents: [{ purpose: "show_phone", granted: false }] } hides the number immediately. */
  @ApiBearerAuth()
  @Put('me/consents')
  setConsents(@CurrentUser() user: AuthUser, @Body() dto: UpdateConsentsDto) {
    return this.agreements.setConsents(user.id, dto.consents);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/agreements')
  publish(@Body() dto: PublishAgreementDto, @CurrentUser() user: AuthUser) {
    return this.agreements.publish(dto, user.id);
  }
}
