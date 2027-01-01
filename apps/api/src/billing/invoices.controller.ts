import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import type { InvoiceDto, InvoiceListDto, IssueInvoiceResultDto } from '@alconst/shared';
import { Client, CurrentAuth, Roles } from '../common/decorators.js';
import type { AuthContext, ClientInfo } from '../common/request-context.js';
import {
  IssueInvoiceDto,
  ListInvoicesQuery,
  RecordPaymentDto,
  ResolveInvoiceDto,
  SendInvoiceEmailDto,
} from './dto/billing.dto.js';
import { InvoicesService } from './invoices.service.js';

/** Un angajat lucrează doar cu facturile clienților lui; administratorii, cu toate. */
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  list(
    @Query() query: ListInvoicesQuery,
    @CurrentAuth() auth: AuthContext,
  ): Promise<InvoiceListDto> {
    return this.invoices.list(query, auth);
  }

  @Post()
  issue(
    @Body() dto: IssueInvoiceDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<IssueInvoiceResultDto> {
    return this.invoices.issue(dto, auth, client);
  }

  @HttpCode(HttpStatus.OK)
  @Post('sync')
  async sync(@CurrentAuth() auth: AuthContext): Promise<{ changed: number }> {
    return { changed: await this.invoices.sync(auth) };
  }

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<InvoiceDto> {
    return this.invoices.get(id, auth);
  }

  @Get(':id/pdf')
  @Header('X-Content-Type-Options', 'nosniff')
  async pdf(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<StreamableFile> {
    const { name, content } = await this.invoices.pdf(id, auth);
    return new StreamableFile(content, {
      type: 'application/pdf',
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      length: content.length,
    });
  }

  @Post(':id/reverse')
  reverse(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<InvoiceDto> {
    return this.invoices.reverse(id, auth, client);
  }

  @Post(':id/payments')
  recordPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordPaymentDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<InvoiceDto> {
    return this.invoices.recordPayment(id, dto, auth, client);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/email')
  sendEmail(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendInvoiceEmailDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<InvoiceDto> {
    return this.invoices.sendEmail(id, dto.to, auth, client);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/resolve')
  async resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveInvoiceDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<{ invoice: InvoiceDto | null }> {
    return { invoice: await this.invoices.resolve(id, dto, auth, client) };
  }

  @Roles('ADMIN')
  @HttpCode(HttpStatus.OK)
  @Post(':id/void')
  markVoid(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<InvoiceDto> {
    return this.invoices.markVoid(id, auth, client);
  }
}
