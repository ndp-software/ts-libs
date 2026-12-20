import assert from 'node:assert/strict'
import {example} from '@ndp-software/lit-md'

import {defineStateMachine} from './ts-state-machine.ts'

// # TypeScript state machine
//
// A small, synchronous finite-state machine with a fluent, transition-aware TypeScript API.
//
// Install it from npm with `npm install ts-state-machine`.
//
// The API separates three stages:
// 1. A definition describes states and transitions, without callbacks.
// 2. A behavior builder adds guards and callbacks to that topology.
// 3. Each call to `create` produces an independent state-machine instance.
//
// ```ts
// import {defineStateMachine} from 'ts-state-machine'
// ```
//
// ## Goals
//
// - Make states and transitions explicit and easy to inspect.
// - Catch invalid states, transitions, and events with TypeScript where possible.
// - Retain runtime assertions for untyped callers and conditions the type system cannot prove.
// - Support lifecycle hooks, guards, transition callbacks, terminal states, and reset.
// - Keep the runtime model small: string states and events, with synchronous callbacks.

// ## Define topology, add behavior, and create an instance
//
// Start with topology only, then register behavior through individual fluent calls. `canFire`
// evaluates guards without running transition callbacks; `fireEvent` attempts the transition.
example('define a machine and fire guarded transitions', () => {
  let mayFinish = false
  let machinePaused = false
  const calls: string[] = []

  const definition = defineStateMachine()
    .states('idle', 'running', 'done')
    .transition({event: 'start', from: 'idle', to: 'running'})
    .transition({event: 'finish', from: 'running', to: 'done'})
    .terminal('done')

  const behaviors = definition.withBehaviors()
    .onEntry('idle', ({state}) => calls.push(`enter:${state}`))
    .onExit('running', ({state}) => calls.push(`exit:${state}`))
    .globalGuard(() => !machinePaused)
    .transitionGuard('running', 'finish', () => mayFinish)
    .onTransition('running', 'finish', ({from, event, to}) => {
      calls.push(`${from} --${event}--> ${to}`)
    })

  const machine = behaviors.create('idle')

  machinePaused = true
  assert.equal(machine.canFire('start'), false)
  machinePaused = false

  assert.equal(machine.fireEvent('start'), 'running')
  assert.equal(machine.canFire('finish'), false)
  mayFinish = true
  assert.equal(machine.canFire('finish'), true)

  const finished: 'done' | null = machine.fireEvent('finish', {from: 'running'})
  assert.equal(finished, 'done')
  assert.equal(machine.state, 'done')
  assert.equal(machine.isTerminal, true)
  assert.deepEqual(calls, ['enter:idle', 'exit:running', 'running --finish--> done'])

  machine.reset()
  assert.equal(machine.state, 'idle')
  assert.equal(machine.isTerminal, false)
})

// ## Callback binding
//
// The optional second argument to `create` binds every registered callback's `this` to the
// supplied object. Use ordinary functions or class methods; arrow functions keep lexical `this`.
example('bind class methods as machine callbacks', () => {
  class Worker {
    mayFinish = true
    calls: string[] = []

    canFinish() {
      return this.mayFinish
    }

    recordTransition({from, event, to}: {from: string; event: string; to: string}) {
      this.calls.push(`${from} --${event}--> ${to}`)
    }
  }

  const worker = new Worker()
  const machine = defineStateMachine()
    .states('working', 'done')
    .transition({event: 'finish', from: 'working', to: 'done'})
    .terminal('done')
    .withBehaviors()
    .transitionGuard('working', 'finish', worker.canFinish)
    .onTransition('working', 'finish', worker.recordTransition)
    .create('working', worker)

  assert.equal(machine.fireEvent('finish'), 'done')
  assert.deepEqual(worker.calls, ['working --finish--> done'])
})

// ## API and behavior
//
// - `defineStateMachine()` starts a topology definition.
// - `states(...names)` adds unique states. Declare states before referencing them in transitions.
// - `transition({event, from, to})` declares a transition without callbacks. An event may be
//   reused from different states, but may be declared only once per source state.
// - `terminal(state)` marks a state terminal; it cannot have outgoing transitions.
// - `withBehaviors()` snapshots the current topology and starts a behavior builder.
// - `onEntry(state, callback)` and `onExit(state, callback)` register state lifecycle hooks.
// - `globalGuard(guard)` adds an ordered guard that must allow every attempted transition.
// - `transitionGuard(from, event, guard)` registers a transition-specific veto.
// - `onTransition(from, event, callback)` registers a callback that runs when guards allow the
//   transition. Returning `false` does not veto it; use a guard to reject it.
// - `create(initialState, bindTo?)` checks the initial state and creates an independent instance.
//   Later changes to the topology or behavior builder do not affect existing snapshots.
// - `state` reads the current state; `isTerminal` reports whether that state is terminal.
// - `canFire(event)` checks whether a transition from the current state passes all guards.
// - `fireEvent(event, options?)` attempts the event. `{from}` asserts the expected source state
//   and narrows the returned destination type to that transition.
// - `reset()` returns to the initial state and runs lifecycle hooks only if the state changes.

// ### State lifecycle hooks
//
// The initial state's `onEntry` hook runs while the instance is created. For an allowed
// transition, callback order is source `onExit`, transition `onTransition`, state commit, then
// destination `onEntry`. Self-transitions run both lifecycle hooks. Rejected events and blocked
// guards run no lifecycle hooks. Reset skips transition guards and callbacks.
//
// Hooks receive a read-only context with the state's literal name in `state`. Transition guards
// and callbacks receive a read-only `{from, event, to}` context. All callbacks are synchronous
// from the machine's perspective: return values are ignored and promises are not awaited.
// Exceptions propagate. A throwing `onExit` prevents the transition or reset; a throwing
// `onTransition` leaves the machine in its source state after `onExit` has run; a throwing
// `onEntry` occurs after the destination has been committed. Side effects are never rolled back.

// ### Attempting transitions and guards
//
// `fireEvent(event)` returns `null` without changing state when the current state has no matching
// transition, is terminal, or a guard returns `false`. Otherwise it returns the destination, with
// a type inferred from the declared transitions. If an event has multiple possible destinations,
// the return type is their union. Providing `{from}` narrows the return type and performs a runtime
// check that the machine is actually in that source state and that the transition exists; a failed
// assertion throws, while a blocked guard still returns `null`.
//
// `canFire(event)` returns `true` only if a transition exists from the current state and every
// global and transition-specific guard allows it. It evaluates guards, but does not run
// `onTransition` callbacks or change state. `fireEvent` evaluates guards again, so guards should
// generally be side-effect-free.

// ### Type safety and runtime validation
//
// Types track the literal states and transitions to reject invalid endpoints, duplicate states or
// transitions, outgoing transitions from terminal states, and undeclared events. They also infer
// event destinations and callback contexts. Runtime checks remain in place for values from
// JavaScript, type assertions, and other untyped boundaries.
//
// ## Scope and future direction
//
// This is a lightweight synchronous finite-state machine, not a workflow engine. It does not
// currently provide asynchronous guards or callbacks, state payloads, transition history,
// persistence, or visualization. Those are possible future directions, not current guarantees.
//
// ## Related files and checks
//
// - `ts-state-machine.ts` — implementation and API documentation.
// - `ts-state-machine.test.ts` — runtime behavior and compile-time type checks.
// - This README is generated from `ts-state-machine.README.lit-md.ts`; its examples are tests.
//
// Run the runtime tests and documentation examples with:
//
// ```sh
// npm test
// ```