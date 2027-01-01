import { Injectable } from '@nestjs/common';
import type { BillingOptionsDto, BillingSettingsDto, BillingStatusDto } from '@alconst/shared';
import { ActivityService } from '../activity/activity.service.js';
import { AppException } from '../common/app.exception.js';
import type { AuthContext, ClientInfo } from '../common/request-context.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateBillingSettingsDto } from './dto/billing.dto.js';
import { SmartbillError, SmartbillGateway } from './smartbill.gateway.js';

/** Seria, TVA-ul și scadența facturilor. Datele de acces la SmartBill stau doar în mediu. */
@Injectable()
export class BillingSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly gateway: SmartbillGateway,
    private readonly activity: ActivityService,
  ) {}

  /** Modul de probă are setările lui: trecerea la modul real cere alegerea seriei adevărate. */
  private get key(): string {
    return `billing:${this.config.smartbill.mode}`;
  }

  async status(): Promise<BillingStatusDto> {
    const mode = this.config.smartbill.mode;
    if (mode === 'off') return { mode, settings: null };
    const row = await this.prisma.db.appSetting.findUnique({ where: { key: this.key } });
    return { mode, settings: row ? (JSON.parse(row.value) as BillingSettingsDto) : null };
  }

  assertEnabled(): void {
    if (this.config.smartbill.mode === 'off') {
      throw AppException.conflict('Facturarea nu este încă legată de SmartBill.');
    }
  }

  async require(): Promise<BillingSettingsDto> {
    this.assertEnabled();
    const { settings } = await this.status();
    if (!settings) {
      throw AppException.conflict(
        'Un administrator trebuie să aleagă întâi seria și TVA-ul, la „Facturi” → „Setări”.',
      );
    }
    return settings;
  }

  async options(): Promise<BillingOptionsDto> {
    this.assertEnabled();
    try {
      return await this.gateway.options();
    } catch (error) {
      if (error instanceof SmartbillError) throw AppException.conflict(error.message);
      throw error;
    }
  }

  async update(
    dto: UpdateBillingSettingsDto,
    auth: AuthContext,
    client: ClientInfo,
  ): Promise<BillingStatusDto> {
    // SmartBill cere denumirile exacte: se acceptă doar ce există în cont.
    const options = await this.options();
    const tax = dto.tax ?? null;
    const errors: Record<string, string[]> = {};
    if (!options.invoiceSeries.includes(dto.invoiceSeries)) {
      errors.invoiceSeries = ['Seria nu există în SmartBill.'];
    }
    if (dto.receiptSeries && !options.receiptSeries.includes(dto.receiptSeries)) {
      errors.receiptSeries = ['Seria nu există în SmartBill.'];
    }
    if (
      tax &&
      !options.taxes.some((item) => item.name === tax.name && item.percentage === tax.percentage)
    ) {
      errors.tax = ['Cota de TVA nu există în SmartBill.'];
    }
    if (Object.keys(errors).length > 0) {
      throw AppException.validation('Verifică datele introduse.', errors);
    }

    const settings: BillingSettingsDto = {
      invoiceSeries: dto.invoiceSeries,
      receiptSeries: dto.receiptSeries ?? null,
      tax: tax ? { name: tax.name, percentage: tax.percentage } : null,
      pricesIncludeTax: tax !== null && dto.pricesIncludeTax,
      dueDays: dto.dueDays,
      unitName: dto.unitName,
      emailByDefault: dto.emailByDefault,
    };
    const value = JSON.stringify(settings);
    await this.prisma.db.appSetting.upsert({
      where: { key: this.key },
      create: { key: this.key, value },
      update: { value },
    });
    await this.activity.log({
      action: 'billing.settings_updated',
      userId: auth.user.id,
      entityType: 'billing',
      entityLabel: 'Setări de facturare',
      metadata: { ...settings, tax: settings.tax ? { ...settings.tax } : null },
      ip: client.ip,
    });
    return this.status();
  }
}
