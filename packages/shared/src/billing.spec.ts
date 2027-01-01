import { describe, expect, it } from 'vitest';
import { feeQuantity, invoiceTotals, isContractBillable, roundMoney } from './billing.js';

const contract = { status: 'ACTIVE' as const, startDate: '2026-02-10', endDate: null };
const fee = (
  frequencyUnit: 'WEEK' | 'MONTH' | 'YEAR' | 'VISIT' | 'ONCE',
  frequencyInterval = 1,
) => ({
  frequencyUnit,
  frequencyInterval,
});
const TVA = { name: 'Normala', percentage: 21 };

describe('totalurile facturii', () => {
  it('adaugă TVA-ul peste prețuri', () => {
    expect(
      invoiceTotals([{ quantity: 2, unitPrice: 250.5 }], { tax: TVA, pricesIncludeTax: false }),
    ).toEqual({ net: 501, tax: 105.21, total: 606.21 });
  });
  it('extrage TVA-ul din prețurile care îl includ', () => {
    expect(
      invoiceTotals([{ quantity: 1, unitPrice: 121 }], { tax: TVA, pricesIncludeTax: true }),
    ).toEqual({ net: 100, tax: 21, total: 121 });
  });
  it('fără TVA pentru firmele neplătitoare', () => {
    expect(
      invoiceTotals([{ quantity: 3, unitPrice: 0.1 }], { tax: null, pricesIncludeTax: false }),
    ).toEqual({ net: 0.3, tax: 0, total: 0.3 });
  });
  it('rotunjește corect la bani', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(-1.005)).toBe(-1.01);
  });
});

describe('ce se facturează într-o lună', () => {
  it('ritmul pornește de la începutul contractului', () => {
    const quarterly = fee('MONTH', 3);
    expect(feeQuantity(quarterly, contract, '2026-05-01', 0)).toBe(1);
    expect(feeQuantity(quarterly, contract, '2026-06-01', 0)).toBe(0);
    expect(feeQuantity(fee('YEAR'), contract, '2027-02-01', 0)).toBe(1);
    expect(feeQuantity(fee('YEAR'), contract, '2027-03-01', 0)).toBe(0);
    expect(feeQuantity(fee('ONCE'), contract, '2026-02-01', 0)).toBe(1);
    expect(feeQuantity(fee('ONCE'), contract, '2026-03-01', 0)).toBe(0);
  });
  it('tarifele la deplasare urmează deplasările făcute', () => {
    expect(feeQuantity(fee('VISIT'), contract, '2026-03-01', 3)).toBe(3);
  });
  it('numără săptămânile care cad în lună, de la începutul contractului', () => {
    // 10, 17, 24 februarie; apoi 3, 10, 17, 24, 31 martie.
    expect(feeQuantity(fee('WEEK'), contract, '2026-02-01', 0)).toBe(3);
    expect(feeQuantity(fee('WEEK'), contract, '2026-03-01', 0)).toBe(5);
    expect(feeQuantity(fee('WEEK'), { ...contract, endDate: '2026-03-12' }, '2026-03-01', 0)).toBe(
      2,
    );
  });
  it('doar contractele în vigoare în luna respectivă', () => {
    expect(isContractBillable(contract, '2026-01-01')).toBe(false);
    expect(isContractBillable(contract, '2026-02-01')).toBe(true);
    expect(isContractBillable({ ...contract, status: 'DRAFT' }, '2026-03-01')).toBe(false);
    // Încheiat la mijlocul lunii: luna aceea se mai facturează, următoarea nu.
    const ended = { ...contract, status: 'ENDED' as const, endDate: '2026-04-15' };
    expect(isContractBillable(ended, '2026-04-01')).toBe(true);
    expect(isContractBillable(ended, '2026-05-01')).toBe(false);
  });
});
