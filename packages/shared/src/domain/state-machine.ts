/**
 * Minimal state-machine helper. Every status change goes through `assertTransition`;
 * forbidden transitions throw `InvalidTransitionError`, which the API maps to INVALID_STATE_TRANSITION.
 */
export class InvalidTransitionError extends Error {
  constructor(
    public readonly machine: string,
    public readonly from: string,
    public readonly to: string,
  ) {
    super(`${machine}: transition ${from} → ${to} is not allowed`);
  }
}

export type TransitionMap<S extends string> = Readonly<Record<S, readonly S[]>>;

export function defineMachine<S extends string>(name: string, transitions: TransitionMap<S>) {
  return {
    name,
    transitions,
    can(from: S, to: S): boolean {
      return transitions[from]?.includes(to) ?? false;
    },
    assertTransition(from: S, to: S): void {
      if (!transitions[from]?.includes(to)) throw new InvalidTransitionError(name, from, to);
    },
    isTerminal(s: S): boolean {
      return (transitions[s]?.length ?? 0) === 0;
    },
  };
}
