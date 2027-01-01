import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Query } from '@nestjs/common';
import type { BillingOptionsDto, BillingStatusDto, DueMonthDto } from '@alconst/shared';
import { Client, CurrentAuth, Roles } from '../common/decorators.js';
import type { AuthContext, ClientInfo } from '../common/request-context.js';
import { BillingSettingsService } from './billing-settings.service.js';
import { DueQuery, SkipMonthDto, UpdateBillingSettingsDto } from './dto/billing.dto.js';
import { DueService } from './due.service.js';

@Controller('billing')
export class BillingController {
  constructor(
    private readonly settings: BillingSettingsService,
    private readonly due: DueService,
  ) {}

  @Get('status')
  status(): Promise<BillingStatusDto> {
    return this.settings.status();
  }

  @Roles('ADMIN')
  @Get('options')
  options(): Promise<BillingOptionsDto> {
    return this.settings.options();
  }

  @Roles('ADMIN')
  @Put('settings')
  update(
    @Body() dto: UpdateBillingSettingsDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<BillingStatusDto> {
    return this.settings.update(dto, auth, client);
  }

  @Get('due')
  dueMonth(@Query() query: DueQuery, @CurrentAuth() auth: AuthContext): Promise<DueMonthDto> {
    return this.due.month(query.month, auth);
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @Post('skip')
  skip(
    @Body() dto: SkipMonthDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.due.skip(dto, auth, client);
  }
}
