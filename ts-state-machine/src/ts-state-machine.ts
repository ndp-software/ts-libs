// Transitions are stored as tuples so the builder can derive event and destination types.
type TransitionDefinition = readonly [from: string, event: string, to: string]

// The events accepted from one state and the destinations reachable through an event.
type EventsFrom<Transitions extends readonly TransitionDefinition[], From extends string> =
  Extract<Transitions[number], readonly [From, string, string]> extends infer Transition
    ? Transition extends readonly [string, infer Event, string] ? Event : never
    : never

type DestinationFor<
  Transitions extends readonly TransitionDefinition[],
  From extends string,
  Event extends string,
> = Extract<Transitions[number], readonly [From, Event, string]> extends readonly [string, string, infer To extends string]
  ? To
  : never

type DestinationForEvent<Transitions extends readonly TransitionDefinition[], Event extends string> =
  Extract<Transitions[number], readonly [string, Event, string]> extends readonly [string, string, infer To extends string]
    ? To
    : never

type TransitionSource<Transitions extends readonly TransitionDefinition[]> =
  Transitions[number] extends readonly [infer From extends string, string, string] ? From : never

type HasDuplicates<Values extends readonly string[], Seen extends string = never> =
  Values extends readonly [infer Value extends string, ...infer Rest extends string[]]
    ? Value extends Seen ? true : HasDuplicates<Rest, Seen | Value>
    : false

/** Read-only details passed to a transition's guard and `onTransition` callback. */
export interface TransitionContext<From extends string, Event extends string, To extends string> {
  readonly from: From
  readonly event: Event
  readonly to: To
}

/** Read-only state details passed to entry and exit hooks. */
export interface StateHookContext<State extends string> {
  readonly state: State
}

/** A synchronous guard applied to every transition before transition-specific guards. */
export type GlobalGuard = (this: any, context: TransitionContext<string, string, string>) => boolean

type StateHook<State extends string> = (this: any, context: StateHookContext<State>) => void
type TransitionGuard<From extends string, Event extends string, To extends string> =
  (this: any, context: TransitionContext<From, Event, To>) => boolean
type TransitionAction<From extends string, Event extends string, To extends string> =
  (this: any, context: TransitionContext<From, Event, To>) => void

interface RuntimeTransitionDefinition {
  to: string
}

interface RuntimeTransition extends RuntimeTransitionDefinition {
  guards: Array<(context: TransitionContext<string, string, string>) => boolean>
  actions: Array<(context: TransitionContext<string, string, string>) => void>
}

interface RuntimeStateHooks {
  onEntry?: (context: StateHookContext<string>) => void
  onExit?: (context: StateHookContext<string>) => void
}

/** Starts a fluent definition of a finite-state machine's states and transitions. */
export function defineStateMachine() {
  return new FiniteStateMachineDefinition()
}

class FiniteStateMachineDefinition<
  States extends string = never,
  Transitions extends readonly TransitionDefinition[] = [],
  TerminalStates extends string = never,
> {
  private stateNames = new Set<string>()
  private transitions = new Map<string, Map<string, RuntimeTransitionDefinition>>()
  private terminalStates = new Set<string>()

  /** Declares one or more unique states before they are used by transitions. */
  states<const Added extends readonly [string, ...string[]]>(
    ...names: Added & (Extract<Added[number], States> extends never ? unknown : never)
      & (HasDuplicates<Added> extends true ? never : unknown)
  ): FiniteStateMachineDefinition<States | Added[number], Transitions, TerminalStates> {
    for (const state of names) {
      if (typeof state !== 'string') throw new TypeError('State must be a string')
      if (this.stateNames.has(state)) throw new Error(`State ${state} already defined`)

      this.stateNames.add(state)
      this.transitions.set(state, new Map())
    }
    return this as unknown as FiniteStateMachineDefinition<States | Added[number], Transitions, TerminalStates>
  }

  /**
   * Declares a topology-only transition between existing states. Each event may occur once per
   * source state; callbacks are registered separately after calling `withBehaviors()`.
   */
  transition<const Event extends string, const From extends States, const To extends States>(
    transition: TransitionContext<From extends TerminalStates ? never : From, Event extends EventsFrom<Transitions, From> ? never : Event, To>,
  ): FiniteStateMachineDefinition<States, [...Transitions, readonly [From, Event, To]], TerminalStates> {
    if (transition === null || typeof transition !== 'object') throw new TypeError('Transition must be an object')
    const {event, from, to} = transition
    if (typeof event !== 'string') throw new TypeError('Event must be a string')
    if (typeof from !== 'string' || !this.stateNames.has(from)) throw new Error(`State ${String(from)} not defined`)
    if (typeof to !== 'string' || !this.stateNames.has(to)) throw new Error(`State ${String(to)} not defined`)
    if (this.terminalStates.has(from)) throw new Error(`Terminal state ${from} cannot have outgoing transitions`)
    if ('guard' in transition || 'action' in transition) throw new TypeError('Transition callbacks must be registered with withBehaviors()')

    const events = this.transitions.get(from)!
    if (events.has(event)) throw new Error(`Transition ${event} already defined from state ${from}`)
    events.set(event, {to})
    return this as unknown as FiniteStateMachineDefinition<States, [...Transitions, readonly [From, Event, To]], TerminalStates>
  }

  /** Marks a state with no outgoing transitions as terminal. */
  terminal<const S extends States>(
    state: S extends TerminalStates | TransitionSource<Transitions> ? never : S,
  ): FiniteStateMachineDefinition<States, Transitions, TerminalStates | S> {
    if (typeof state !== 'string' || !this.stateNames.has(state)) throw new Error(`State ${String(state)} not defined`)
    if (this.terminalStates.has(state)) throw new Error(`Terminal state ${state} already defined`)
    if (this.transitions.get(state)!.size > 0) throw new Error(`State ${state} has outgoing transitions and cannot be terminal`)

    this.terminalStates.add(state)
    return this as unknown as FiniteStateMachineDefinition<States, Transitions, TerminalStates | S>
  }

  /** Creates an independent behavior builder from a snapshot of this topology. */
  withBehaviors(): FiniteStateMachineBehaviorBuilder<States, Transitions, TerminalStates> {
    const transitions = new Map<string, Map<string, RuntimeTransition>>()
    for (const [state, events] of this.transitions) {
      transitions.set(state, new Map([...events].map(([event, transition]) => [event, {
        ...transition,
        guards: [],
        actions: [],
      }])))
    }

    return new FiniteStateMachineBehaviorBuilder(
      new Set(this.stateNames),
      transitions,
      new Set(this.terminalStates),
    )
  }
}

class FiniteStateMachineBehaviorBuilder<
  States extends string,
  Transitions extends readonly TransitionDefinition[],
  TerminalStates extends string,
> {
  private stateHooks = new Map<string, RuntimeStateHooks>()
  private globalGuards: GlobalGuard[] = []
  private states: Set<string>
  private transitions: Map<string, Map<string, RuntimeTransition>>
  private terminalStates: Set<string>

  constructor(
    states: Set<string>,
    transitions: Map<string, Map<string, RuntimeTransition>>,
    terminalStates: Set<string>,
  ) {
    this.states = states
    this.transitions = transitions
    this.terminalStates = terminalStates
  }

  /** Registers a callback for entering a declared state. */
  onEntry<const State extends States>(state: State, callback: StateHook<State>): this {
    if (typeof state !== 'string' || !this.states.has(state)) throw new Error(`State ${String(state)} not defined`)
    if (typeof callback !== 'function') throw new TypeError('State onEntry hook must be a function')
    const hooks = this.stateHooks.get(state) ?? {}
    if (hooks.onEntry) throw new Error(`State ${state} already has an onEntry hook`)
    hooks.onEntry = callback as RuntimeStateHooks['onEntry']
    this.stateHooks.set(state, hooks)
    return this
  }

  /** Registers a callback for leaving a declared state. */
  onExit<const State extends States>(state: State, callback: StateHook<State>): this {
    if (typeof state !== 'string' || !this.states.has(state)) throw new Error(`State ${String(state)} not defined`)
    if (typeof callback !== 'function') throw new TypeError('State onExit hook must be a function')
    const hooks = this.stateHooks.get(state) ?? {}
    if (hooks.onExit) throw new Error(`State ${state} already has an onExit hook`)
    hooks.onExit = callback as RuntimeStateHooks['onExit']
    this.stateHooks.set(state, hooks)
    return this
  }

  /** Registers a guard that must allow every transition; guards run in registration order. */
  globalGuard(guard: GlobalGuard): this {
    if (typeof guard !== 'function') throw new TypeError('Global guard must be a function')
    this.globalGuards.push(guard)
    return this
  }

  /** Registers a guard for one declared transition. Multiple guards are checked in order. */
  transitionGuard<const From extends TransitionSource<Transitions>, const Event extends EventsFrom<Transitions, From>>(
    from: From,
    event: Event,
    guard: TransitionGuard<From, Event, DestinationFor<Transitions, From, Event>>,
  ): this {
    const transition = this.getTransition(from, event)
    if (typeof guard !== 'function') throw new TypeError('Transition guard must be a function')
    transition.guards.push(guard as RuntimeTransition['guards'][number])
    return this
  }

  /**
   * Registers a callback for one declared transition. It runs after guards and `onExit` but before
   * the destination is committed; its return value is ignored. Use a guard to veto the transition.
   * Multiple callbacks run in registration order.
   */
  onTransition<const From extends TransitionSource<Transitions>, const Event extends EventsFrom<Transitions, From>>(
    from: From,
    event: Event,
    callback: TransitionAction<From, Event, DestinationFor<Transitions, From, Event>>,
  ): this {
    const transition = this.getTransition(from, event)
    if (typeof callback !== 'function') throw new TypeError('Transition callback must be a function')
    transition.actions.push(callback as RuntimeTransition['actions'][number])
    return this
  }

  /**
   * Creates an independent state-machine instance. When provided, `bindTo` becomes `this` for
   * every registered callback, including guards, `onTransition` callbacks, and lifecycle hooks.
   */
  create<const InitialState extends States>(initialState: InitialState, bindTo?: object): FiniteStateMachine<States, Transitions, TerminalStates, InitialState> {
    if (typeof initialState !== 'string' || !this.states.has(initialState))
      throw new Error(`Initial state ${String(initialState)} not defined`)
    if (bindTo !== undefined && (bindTo === null || (typeof bindTo !== 'object' && typeof bindTo !== 'function')))
      throw new TypeError('Callback binding must be an object')

    const transitions = new Map<string, Map<string, RuntimeTransition>>()
    for (const [state, events] of this.transitions) {
      transitions.set(state, new Map([...events].map(([event, transition]) => [event, {
        to: transition.to,
        guards: [...transition.guards],
        actions: [...transition.actions],
      }])))
    }

    return new FiniteStateMachine(
      transitions,
      new Set(this.states),
      new Map([...this.stateHooks].map(([state, hooks]) => [state, {...hooks}])),
      new Set(this.terminalStates),
      [...this.globalGuards],
      initialState,
      bindTo,
    )
  }

  private getTransition(from: string, event: string): RuntimeTransition {
    if (typeof from !== 'string' || !this.states.has(from)) throw new Error(`State ${String(from)} not defined`)
    if (typeof event !== 'string') throw new TypeError('Event must be a string')
    const transition = this.transitions.get(from)?.get(event)
    if (!transition) throw new Error(`Event ${event} has no transition from state ${from}`)
    return transition
  }
}

class FiniteStateMachine<
  States extends string,
  Transitions extends readonly TransitionDefinition[],
  TerminalStates extends string,
  InitialState extends States,
> {
  private currentState: States
  private transitions: Map<string, Map<string, RuntimeTransition>>
  private stateHooks: Map<string, RuntimeStateHooks>
  private states: Set<string>
  private terminalStates: Set<string>
  private globalGuards: GlobalGuard[]
  private initialState: InitialState
  private bindTo?: object

  constructor(
    transitions: Map<string, Map<string, RuntimeTransition>>,
    states: Set<string>,
    stateHooks: Map<string, RuntimeStateHooks>,
    terminalStates: Set<string>,
    globalGuards: GlobalGuard[],
    initialState: InitialState,
    bindTo?: object,
  ) {
    this.transitions = transitions
    this.states = states
    this.stateHooks = stateHooks
    this.terminalStates = terminalStates
    this.globalGuards = globalGuards
    this.initialState = initialState
    this.bindTo = bindTo
    this.currentState = initialState
    this.enterState(initialState)
  }

  /** The machine's current state. */
  get state(): States {
    return this.currentState
  }

  /** Whether the current state was declared terminal. */
  get isTerminal(): boolean {
    return this.terminalStates.has(this.currentState)
  }

  /** Attempts an event from the current state, returning the union of its possible destinations. */
  fireEvent<const Event extends EventsFrom<Transitions, States>>(
    event: Event,
  ): DestinationForEvent<Transitions, Event> | null

  /**
   * Attempts an event while asserting its expected source state. The source assertion is checked at
   * runtime; a stale source or undeclared transition throws. A blocked guard still returns null.
   */
  fireEvent<const From extends States, const Event extends EventsFrom<Transitions, From>>(
    event: Event,
    options: {from: From},
  ): DestinationFor<Transitions, From, Event> | null

  fireEvent(event: string, options?: {from: string}): any {
    if (typeof event !== 'string') throw new TypeError('Event must be a string')

    if (options !== undefined) {
      if (options === null || typeof options !== 'object') throw new TypeError('Event options must be an object')
      const {from} = options
      if (typeof from !== 'string' || !this.states.has(from)) throw new Error(`State ${String(from)} not defined`)
      if (this.currentState !== from) throw new Error(`Current state ${this.currentState} does not match ${from}`)
      if (!this.transitions.get(from)?.has(event)) throw new Error(`Event ${event} has no transition from state ${from}`)
    }

    return this.transition(event)
  }

  /**
   * Checks whether an event has a transition from the current state and all guards allow it.
   * Guards are evaluated, but `onTransition` callbacks are not run and the machine state is not changed.
   */
  canFire<const Event extends EventsFrom<Transitions, States>>(event: Event): boolean {
    if (typeof event !== 'string') throw new TypeError('Event must be a string')
    if (this.terminalStates.has(this.currentState)) return false

    const transition = this.transitions.get(this.currentState)?.get(event)
    if (!transition) return false

    const context: TransitionContext<string, string, string> = {
      from: this.currentState,
      event,
      to: transition.to,
    }
    return this.guardsAllow(context, transition)
  }

  /** Returns the machine to its original state, running lifecycle hooks if the state changes. */
  reset(): InitialState {
    if (this.currentState === this.initialState) return this.initialState

    this.exitState(this.currentState)
    this.currentState = this.initialState
    this.enterState(this.initialState)
    return this.initialState
  }

  private guardsAllow(context: TransitionContext<string, string, string>, transition: RuntimeTransition): boolean {
    return this.globalGuards.every(guard => guard.call(this.bindTo, context))
      && transition.guards.every(guard => guard.call(this.bindTo, context))
  }

  private transition(event: string): States | null {
    if (typeof event !== 'string') throw new TypeError('Event must be a string')
    if (this.terminalStates.has(this.currentState)) return null

    const transition = this.transitions.get(this.currentState)?.get(event)
    if (!transition) return null

    const context: TransitionContext<string, string, string> = {
      from: this.currentState,
      event,
      to: transition.to,
    }
    if (!this.guardsAllow(context, transition)) return null
    this.exitState(this.currentState)
    // onTransition callbacks run before the state update; if one throws, the transition is not committed.
    for (const action of transition.actions)
      action.call(this.bindTo, context)

    this.currentState = transition.to as States
    this.enterState(this.currentState)
    return this.currentState
  }

  private enterState(state: States): void {
    this.stateHooks.get(state)?.onEntry?.call(this.bindTo, {state})
  }

  private exitState(state: States): void {
    this.stateHooks.get(state)?.onExit?.call(this.bindTo, {state})
  }
}