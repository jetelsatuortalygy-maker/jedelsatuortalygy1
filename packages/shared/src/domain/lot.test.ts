import { describe, expect, it } from 'vitest';
import { auctionMachine, lotMachine } from './lot';
import { InvalidTransitionError } from './state-machine';
import { cadastralSchema } from './assets';
import { createLotSchema, publishLotSchema } from '../schemas/lots';

describe('lot state machine', () => {
  it('follows draft → moderation → publication', () => {
    expect(lotMachine.can('DRAFT', 'SUBMITTED')).toBe(true);
    expect(lotMachine.can('SUBMITTED', 'NEEDS_CHANGES')).toBe(true);
    expect(lotMachine.can('NEEDS_CHANGES', 'SUBMITTED')).toBe(true);
    expect(lotMachine.can('SUBMITTED', 'APPROVED')).toBe(true);
    expect(lotMachine.can('APPROVED', 'PUBLISHED')).toBe(true);
    expect(lotMachine.can('PUBLISHED', 'WITHDRAWN')).toBe(true);
  });
  it('forbids skipping moderation and leaving terminal states', () => {
    expect(() => lotMachine.assertTransition('DRAFT', 'PUBLISHED')).toThrow(InvalidTransitionError);
    expect(() => lotMachine.assertTransition('NEEDS_CHANGES', 'APPROVED')).toThrow(InvalidTransitionError);
    for (const s of ['CLOSED', 'REJECTED', 'WITHDRAWN'] as const) expect(lotMachine.isTerminal(s)).toBe(true);
  });
  it('auction cannot restart once finished or cancelled', () => {
    expect(auctionMachine.can('SCHEDULED', 'WITHDRAWN')).toBe(true);
    expect(auctionMachine.can('FINISHED', 'ACTIVE')).toBe(false);
    expect(auctionMachine.can('WITHDRAWN', 'SCHEDULED')).toBe(false);
  });
});

describe('lot schemas', () => {
  const card = {
    category: 'APARTMENT',
    city: 'Алматы',
    addressFull: 'ул. Абая 1, кв. 5',
    addressPublic: 'Бостандыкский р-н',
    attrs: { cadastralNumber: '20 : 316:012:345', areaM2: '54,5', rooms: '2', floor: 3, floorsTotal: 9 },
    proposedBaseTenge: '30000000',
    title: 'Двухкомнатная квартира',
    description: 'Светлая квартира рядом с метро, ремонт 2024 года.',
  };
  it('normalizes cadastral number, area and price', () => {
    const v = createLotSchema.parse(card);
    expect(v.attrs.cadastralNumber).toBe('20:316:012:345');
    expect(v.attrs.areaM2).toBe('54.50');
    expect(v.proposedBaseTenge).toBe(30_000_000n);
  });
  it('rejects floor above floors total and bad cadastral', () => {
    expect(createLotSchema.safeParse({ ...card, attrs: { ...card.attrs, floor: 10 } }).success).toBe(false);
    expect(cadastralSchema.safeParse('abc').success).toBe(false);
  });
  it('first bid deadline must be after the start', () => {
    const base = { approvedBaseTenge: '30000000', selfAdvertising: false, visibleFields: ['city'] };
    expect(
      publishLotSchema.safeParse({
        ...base,
        startsAt: '2026-12-05T10:00:00Z',
        firstBidDeadlineAt: '2026-12-05T10:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      publishLotSchema.safeParse({
        ...base,
        startsAt: '2026-12-05T10:00:00Z',
        firstBidDeadlineAt: '2026-12-05T10:30:00Z',
      }).success,
    ).toBe(true);
  });
});
