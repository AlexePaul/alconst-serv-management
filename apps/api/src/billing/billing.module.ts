import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BillingController } from './billing.controller.js';
import { BillingSettingsService } from './billing-settings.service.js';
import { DemoSmartbillGateway } from './demo-smartbill.gateway.js';
import { DueService } from './due.service.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { LiveSmartbillGateway } from './live-smartbill.gateway.js';
import { SmartbillGateway } from './smartbill.gateway.js';

/** Facturarea prin SmartBill: ce este de facturat, emitere, încasări. */
@Module({
  imports: [ClientsModule],
  controllers: [BillingController, InvoicesController],
  providers: [
    {
      provide: SmartbillGateway,
      inject: [AppConfig, PrismaService],
      // Contul real se folosește doar în modul `live`, ales explicit în mediu.
      useFactory: (config: AppConfig, prisma: PrismaService): SmartbillGateway =>
        config.smartbill.mode === 'live'
          ? new LiveSmartbillGateway(config.smartbill)
          : new DemoSmartbillGateway(prisma),
    },
    BillingSettingsService,
    DueService,
    InvoicesService,
  ],
})
export class BillingModule {}
