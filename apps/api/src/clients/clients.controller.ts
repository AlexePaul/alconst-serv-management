import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type ClientDto,
  type ClientListItemDto,
  type ClientsSummaryDto,
  type CompanyLookupDto,
  type Paginated,
  todayIn,
} from '@alconst/shared';
import { Client, CurrentAuth, Roles } from '../common/decorators.js';
import type { AuthContext, ClientInfo } from '../common/request-context.js';
import { ClientsService } from './clients.service.js';
import { CompanyLookupService } from './company-lookup.service.js';
import {
  CompanyLookupParams,
  CreateClientDto,
  ListClientsQuery,
  SetClientServicesDto,
  SetResponsiblesDto,
  UpdateClientDto,
} from './dto/clients.dto.js';

@Controller('clients')
export class ClientsController {
  constructor(
    private readonly clients: ClientsService,
    private readonly companies: CompanyLookupService,
  ) {}

  @Get()
  list(
    @Query() query: ListClientsQuery,
    @CurrentAuth() auth: AuthContext,
  ): Promise<Paginated<ClientListItemDto>> {
    return this.clients.list(query, auth);
  }

  @Get('summary')
  summary(@CurrentAuth() auth: AuthContext): Promise<ClientsSummaryDto> {
    return this.clients.summary(auth);
  }

  /** Datele unei firme de la ANAF, pentru completarea formularului „Client nou”. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('company/:cui')
  company(@Param() { cui }: CompanyLookupParams): Promise<CompanyLookupDto> {
    return this.companies.find(cui, todayIn());
  }

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<ClientDto> {
    return this.clients.get(id, auth);
  }

  @Post()
  create(
    @Body() dto: CreateClientDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<ClientDto> {
    return this.clients.create(dto, auth, client);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClientDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<ClientDto> {
    return this.clients.update(id, dto, auth, client);
  }

  /** Ștergerea definitivă este rezervată administratorilor; angajații pot doar dezactiva. */
  @Roles('ADMIN')
  @Put(':id/responsibles')
  setResponsibles(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetResponsiblesDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<ClientDto> {
    return this.clients.setResponsibles(id, dto.userIds, auth, client);
  }

  @Put(':id/services')
  setServices(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetClientServicesDto,
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
  ): Promise<ClientDto> {
    return this.clients.setServices(id, dto.serviceIds, auth, client);
  }
}
