import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  INVOICE_FILTERS,
  type InvoiceFilter,
  MAX_INVOICE_LINES,
  PAYMENT_METHODS,
  type PaymentMethod,
} from '@alconst/shared';
import {
  IsDateOnly,
  IsNormalizedEmail,
  IsOptionalText,
  IsTrimmedText,
} from '../../common/dto-decorators.js';
import { PaginationQuery } from '../../common/pagination.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])-01$/;

export class TaxRateInput {
  @IsTrimmedText('Cota de TVA', 100)
  name: string;

  @IsNumber({}, { message: 'Cota de TVA nu este validă.' })
  @Min(0, { message: 'Cota de TVA nu este validă.' })
  @Max(100, { message: 'Cota de TVA nu este validă.' })
  percentage: number;
}

export class UpdateBillingSettingsDto {
  @IsTrimmedText('Seria facturilor', 50)
  invoiceSeries: string;

  @IsOptionalText('Seria chitanțelor', 50)
  receiptSeries?: string | null;

  /** Null = firma nu este plătitoare de TVA. */
  @IsOptional()
  @ValidateNested()
  @Type(() => TaxRateInput)
  tax?: TaxRateInput | null;

  @IsBoolean({ message: 'Spune dacă tarifele includ TVA.' })
  pricesIncludeTax: boolean;

  @IsInt({ message: 'Scadența trebuie să fie un număr întreg de zile.' })
  @Min(0, { message: 'Scadența nu poate fi negativă.' })
  @Max(365, { message: 'Scadența poate fi de cel mult 365 de zile.' })
  dueDays: number;

  @IsTrimmedText('Unitatea de măsură', 20)
  unitName: string;

  @IsBoolean({ message: 'Alegerea pentru email nu este validă.' })
  emailByDefault: boolean;
}

export class DueQuery {
  @Matches(MONTH, { message: 'Luna nu este validă.' })
  month: string;
}

export class SkipMonthDto {
  @Matches(MONTH, { message: 'Luna nu este validă.' })
  month: string;

  @IsArray({ message: 'Lista de contracte nu este validă.' })
  @ArrayMinSize(1, { message: 'Alege cel puțin un contract.' })
  @ArrayMaxSize(50, { message: 'Ai ales prea multe contracte.' })
  @IsUUID('all', { each: true, message: 'Contract invalid.' })
  contractIds: string[];

  /** `false` readuce contractele la „De facturat”. */
  @IsBoolean({ message: 'Alegerea nu este validă.' })
  skipped: boolean;
}

export class InvoiceLineInput {
  @IsTrimmedText('Denumirea', 300)
  name: string;

  @IsNumber(
    { maxDecimalPlaces: 3 },
    { message: 'Cantitatea trebuie să fie un număr cu cel mult trei zecimale.' },
  )
  @Min(0.001, { message: 'Cantitatea trebuie să fie mai mare decât 0.' })
  @Max(100_000, { message: 'Cantitatea este prea mare.' })
  quantity: number;

  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Prețul trebuie să fie un număr cu cel mult două zecimale.' },
  )
  @Min(0.01, { message: 'Prețul trebuie să fie mai mare decât 0.' })
  @Max(99_999_999, { message: 'Prețul este prea mare.' })
  unitPrice: number;
}

export class IssueInvoiceDto {
  /** Generat de interfață: aceeași cerere, repetată, nu emite a doua factură. */
  @IsUUID('all', { message: 'Cerere invalidă.' })
  id: string;

  @IsUUID('all', { message: 'Alege clientul.' })
  clientId: string;

  @IsOptional()
  @Matches(MONTH, { message: 'Luna nu este validă.' })
  period?: string | null;

  @IsArray({ message: 'Lista de contracte nu este validă.' })
  @ArrayUnique({ message: 'Un contract apare de două ori.' })
  @ArrayMaxSize(50, { message: 'Ai ales prea multe contracte.' })
  @IsUUID('all', { each: true, message: 'Contract invalid.' })
  contractIds: string[];

  @IsDateOnly('Data facturii')
  issueDate: string;

  @IsDateOnly('Scadența')
  dueDate: string;

  @IsOptionalText('Mențiunile', 1000)
  mentions?: string | null;

  @IsArray({ message: 'Factura nu are nicio linie.' })
  @ArrayMinSize(1, { message: 'Factura trebuie să aibă cel puțin o linie.' })
  @ArrayMaxSize(MAX_INVOICE_LINES, { message: 'Factura are prea multe linii.' })
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineInput)
  lines: InvoiceLineInput[];

  /** Totalul văzut de utilizator. Dacă serverul calculează altul, factura nu se emite. */
  @IsNumber({}, { message: 'Totalul nu este valid.' })
  expectedTotal: number;

  @IsBoolean({ message: 'Alegerea pentru email nu este validă.' })
  sendEmail: boolean;
}

export class ListInvoicesQuery extends PaginationQuery {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsIn(INVOICE_FILTERS)
  filter?: InvoiceFilter;

  @IsOptional()
  @IsUUID('all')
  clientId?: string;
}

export class RecordPaymentDto {
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Suma trebuie să fie un număr cu cel mult două zecimale.' },
  )
  @Min(0.01, { message: 'Suma trebuie să fie mai mare decât 0.' })
  amount: number;

  @IsIn(PAYMENT_METHODS, { message: 'Alege cum s-a plătit.' })
  method: PaymentMethod;

  @IsDateOnly('Data încasării')
  date: string;

  /**
   * Cât era încasat când utilizatorul a deschis fereastra. Dacă între timp s-a schimbat (de
   * exemplu aceeași cerere, trimisă a doua oară după un răspuns pierdut), încasarea nu se repetă.
   */
  @IsNumber({}, { message: 'Suma încasată până acum nu este validă.' })
  @Min(0, { message: 'Suma încasată până acum nu este validă.' })
  expectedPaid: number;
}

export class SendInvoiceEmailDto {
  @IsNormalizedEmail()
  to: string;
}

/** Răspunsul omului pentru o factură la care SmartBill nu a răspuns clar. */
export class ResolveInvoiceDto {
  @IsBoolean({ message: 'Spune dacă factura există în SmartBill.' })
  exists: boolean;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @Matches(/^\d{1,12}$/, { message: 'Numărul facturii conține doar cifre.' })
  number?: string | null;
}
