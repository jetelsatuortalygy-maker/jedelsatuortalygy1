import { describe, expect, it } from 'vitest';
import { defineMachine, InvalidTransitionError } from './state-machine';

describe('state machine', () => {
  const m = defineMachine<'A' | 'B' | 'C'>('test', { A: ['B'], B: ['C', 'A'], C: [] });
  it('allows defined transitions only', () => {
    expect(() => m.assertTransition('A', 'B')).not.toThrow();
    expect(() => m.assertTransition('A', 'C')).toThrow(InvalidTransitionError);
    expect(m.isTerminal('C')).toBe(true);
    expect(m.can('B', 'A')).toBe(true);
  });
});
