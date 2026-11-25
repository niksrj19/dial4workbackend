import { Body, Controller, Get, Headers, HttpCode, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { RawBodyRequest } from '@nestjs/common';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER, Role } from '../../common/auth/role.enum';
import { DateRangeQueryDto } from '../analytics/dto/analytics.dto';
import { istToday } from '../analytics/analytics.service';
import { CreateOrderDto, CreatePlanDto } from './dto/payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('Payments (off until enabled by admin)')
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Get('plans')
  plans() {
    return this.payments.listActivePlans();
  }

  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Get('workers/me/subscription')
  mySubscription(@CurrentUser() user: AuthUser) {
    return this.payments.mySubscription(user.id);
  }

  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Post('subscriptions/order')
  createOrder(@CurrentUser() user: AuthUser, @Body() dto: CreateOrderDto) {
    return this.payments.createOrder(user.id, dto.planId);
  }

  /** Called by Razorpay. Authenticated by the X-Razorpay-Signature header, not a JWT. */
  @Public()
  @SkipThrottle()
  @Post('webhooks/razorpay')
  @HttpCode(200)
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('x-razorpay-signature') signature?: string) {
    return this.payments.handleWebhook(req.rawBody, signature);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Get('admin/plans')
  allPlans() {
    return this.payments.allPlans();
  }

  @ApiBearerAuth()
  @Roles(Role.SuperAdmin)
  @Post('admin/plans')
  createPlan(@Body() dto: CreatePlanDto, @CurrentUser() user: AuthUser) {
    return this.payments.createPlan(dto, user.id);
  }

  @ApiBearerAuth()
  @Roles(Role.OpsAdmin, Role.Analyst, Role.SuperAdmin)
  @Get('admin/revenue')
  revenue(@Query() q: DateRangeQueryDto) {
    return this.payments.revenue(q.from ?? '2000-01-01', q.to ?? istToday());
  }
}
