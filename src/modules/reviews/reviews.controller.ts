import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER, Role } from '../../common/auth/role.enum';
import { CreateReviewDto, ListReviewsQueryDto, ReplyDto, ReportDto, ReportsQueryDto, ResolveReportDto } from './dto/reviews.dto';
import { ReviewsService } from './reviews.service';

@ApiTags('Reviews')
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @ApiBearerAuth()
  @Roles(Role.Customer)
  @Post('leads/:leadId/review')
  create(@CurrentUser() user: AuthUser, @Param('leadId', ParseUUIDPipe) leadId: string, @Body() dto: CreateReviewDto) {
    return this.reviews.create(user.id, leadId, dto);
  }

  @Public()
  @Get('workers/:workerId/reviews')
  list(@Param('workerId', ParseUUIDPipe) workerId: string, @Query() q: ListReviewsQueryDto) {
    return this.reviews.listForWorker(workerId, q.limit, q.offset, q.verifiedOnly);
  }

  /** The worker can reply once to a review about them. They can never delete it. */
  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Post('reviews/:id/reply')
  reply(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplyDto) {
    return this.reviews.reply(user.id, id, dto.text);
  }

  @ApiBearerAuth()
  @Post('reviews/:id/report')
  report(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReportDto) {
    return this.reviews.report(user.id, id, dto.reason);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Get('admin/reviews/reports')
  reports(@Query() q: ReportsQueryDto) {
    return this.reviews.listReports(q.status, q.limit, q.offset);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/reviews/reports/:id/resolve')
  resolve(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveReportDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.reviews.resolveReport(id, dto.action, user.id, req.ip);
  }
}
