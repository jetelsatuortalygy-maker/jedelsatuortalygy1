import { describe, expect, it } from 'vitest';
import { AUCTION_ADMISSION_OPEN, AUCTION_FINAL, AUCTION_STATUSES, AUCTION_UPCOMING, AUCTION_WITHDRAWABLE, auctionMachine, lotMachine } from './lot';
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
    for (const s of AUCTION_FINAL) expect(auctionMachine.isTerminal(s)).toBe(true);
  });
  it('auction: descent → stop of applications → live session (docs/08 §3.5)', () => {
    const ok: Array<[string, string]> = [
      ['SCHEDULED', 'DUTCH'],
      ['SCHEDULED', 'READY'],
      ['SCHEDULED', 'NO_QUORUM'],
      ['DUTCH', 'READY'],
      ['DUTCH', 'NO_QUORUM'],
      ['DUTCH', 'WITHDRAWN'],
      ['READY', 'WAIT_FIRST_BID'],
      ['READY', 'ACTIVE'],
      ['READY', 'WITHDRAWN'],
      ['WAIT_FIRST_BID', 'ACTIVE'],
      ['ACTIVE', 'FINISHED'],
    ];
    for (const [from, to] of ok) expect(auctionMachine.can(from as never, to as never), `${from}→${to}`).toBe(true);
    // the live session never begins without the stop of applications; the descent cannot be paused (A23)
    for (const [from, to] of [
      ['SCHEDULED', 'WAIT_FIRST_BID'],
      ['SCHEDULED', 'ACTIVE'],
      ['DUTCH', 'ACTIVE'],
      ['DUTCH', 'PAUSED'],
      ['READY', 'PAUSED'],
      ['READY', 'NO_QUORUM'],
      ['DUTCH', 'SCHEDULED'],
      ['NO_QUORUM', 'READY'],
    ]) {
      expect(() => auctionMachine.assertTransition(from as never, to as never), `${from}→${to}`).toThrow(InvalidTransitionError);
    }
    expect(AUCTION_ADMISSION_OPEN).toEqual(['SCHEDULED', 'DUTCH']);
    expect(AUCTION_UPCOMING).toEqual(['SCHEDULED', 'DUTCH', 'READY']);
    expect(AUCTION_WITHDRAWABLE).not.toContain('ACTIVE');
    for (const s of AUCTION_STATUSES) expect(auctionMachine.transitions[s]).toBeDefined();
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
  it('the stop of applications cannot come after the start of the live session', () => {
    const base = { approvedBaseTenge: '30000000', visibleFields: ['city'], startsAt: '2026-12-05T10:00:00Z', firstBidDeadlineAt: '2026-12-05T10:30:00Z' };
    expect(publishLotSchema.safeParse({ ...base, admissionClosesAt: '2026-12-05T10:00:01Z' }).success).toBe(false);
    const ok = publishLotSchema.parse({ ...base, admissionClosesAt: '2026-12-04T22:00:00Z', dutch: { enabled: true, startsAt: '2026-12-01T10:00:00Z' } });
    expect(ok.admissionClosesAt).toEqual(new Date('2026-12-04T22:00:00Z'));
    expect(ok.dutch).toEqual({ enabled: true, startsAt: new Date('2026-12-01T10:00:00Z') });
    expect(publishLotSchema.parse(base).dutch).toBeUndefined();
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
