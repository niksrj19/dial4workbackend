import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, RawBodyRequest, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER, Role } from '../../common/auth/role.enum';
import { AdminPaymentsQueryDto, CreateOrderDto, CreatePlanDto, RefundDto, UpdatePlanDto, VerifyPaymentDto } from './dto/payments.dto';
import { PaymentsService } from './payments.service';

/**
 * Worker endpoints always act on the logged-in worker (from the verified token) — never on an id
 * sent in the request. Admin endpoints are role-checked; refunds are ops/super admin only.
 */
@ApiTags('Payments')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  // ---------------------------------------------------------------- worker

  @Roles(Role.Worker)
  @Get('plans')
  plans() {
    return this.payments.listActivePlans();
  }

  /** Free leads left, active plan, paid-until date, plans to buy. */
  @Roles(Role.Worker)
  @Get('workers/me/billing')
  billing(@CurrentUser() user: AuthUser) {
    return this.payments.billing(user.id);
  }

  @Roles(Role.Worker)
  @Get('workers/me/payments')
  myPayments(@CurrentUser() user: AuthUser) {
    return this.payments.myPayments(user.id);
  }

  /** Step 1 of Checkout: create (or reopen) the Razorpay order. */
  @Roles(Role.Worker)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('payments/orders')
  createOrder(@Body() dto: CreateOrderDto, @CurrentUser() user: AuthUser) {
    return this.payments.createOrder(user.id, dto.planId);
  }

  /** Step 3 of Checkout: the three values Razorpay returned; signature checked here. */
  @Roles(Role.Worker)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('payments/verify')
  verify(@Body() dto: VerifyPaymentDto, @CurrentUser() user: AuthUser) {
    return this.payments.verify(user.id, dto);
  }

  /** Razorpay → us. No login: authenticated by the webhook signature. */
  @Public()
  @HttpCode(200)
  @Post('webhooks/razorpay')
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('x-razorpay-signature') signature?: string) {
    return this.payments.handleWebhook(req.rawBody, signature);
  }

  // ---------------------------------------------------------------- admin

  @Roles(...OPS_OR_SUPER, Role.Analyst)
  @Get('admin/payments')
  adminList(@Query() q: AdminPaymentsQueryDto) {
    return this.payments.adminList(q);
  }

  @Roles(...OPS_OR_SUPER, Role.Analyst)
  @Get('admin/payments/:id')
  adminDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.payments.adminDetail(id);
  }

  @Roles(...OPS_OR_SUPER)
  @HttpCode(200)
  @Post('admin/payments/:id/recheck')
  recheck(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.payments.adminRecheck(id, user.id);
  }

  @Roles(...OPS_OR_SUPER)
  @HttpCode(200)
  @Post('admin/payments/:id/refund')
  refund(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RefundDto, @CurrentUser() user: AuthUser) {
    return this.payments.adminRefund(id, dto.reason, user.id);
  }

  @Roles(...OPS_OR_SUPER)
  @Get('admin/plans')
  allPlans() {
    return this.payments.allPlans();
  }

  @Roles(Role.SuperAdmin)
  @Post('admin/plans')
  createPlan(@Body() dto: CreatePlanDto, @CurrentUser() user: AuthUser) {
    return this.payments.createPlan(dto, user.id);
  }

  @Roles(Role.SuperAdmin)
  @Patch('admin/plans/:id')
  updatePlan(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePlanDto, @CurrentUser() user: AuthUser) {
    return this.payments.updatePlan(id, dto, user.id);
  }
}
