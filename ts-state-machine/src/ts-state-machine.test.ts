import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {defineStateMachine} from './ts-state-machine.ts'

function defineWorkMachine() {
  return defineStateMachine()
    .states('beginning', 'working', 'stuck', 'ending')
    .transition({event: 'start', from: 'beginning', to: 'working'})
    .transition({event: 'found', from: 'working', to: 'working'})
    .transition({event: 'stuck', from: 'working', to: 'stuck'})
    .transition({event: 'end', from: 'working', to: 'ending'})
    .transition({event: 'found', from: 'stuck', to: 'working'})
    .transition({event: 'end', from: 'stuck', to: 'ending'})
    .terminal('ending')
}

function createWorkMachine() {
  return defineWorkMachine().withBehaviors().create('beginning')
}

describe('FiniteStateMachine', () => {
  test('advances through transitions from the current state', () => {
    const machine = createWorkMachine()

    assert.equal(machine.state, 'beginning')
    assert.equal(machine.fireEvent('start'), 'working')
    assert.equal(machine.state, 'working')
    assert.equal(machine.fireEvent('found'), 'working')
    assert.equal(machine.fireEvent('stuck'), 'stuck')
    assert.equal(machine.state, 'stuck')
    assert.equal(machine.fireEvent('found'), 'working')
    assert.equal(machine.fireEvent('end'), 'ending')
    assert.equal(machine.state, 'ending')
  })

  test('does not change state when an event has no transition', () => {
    const machine = createWorkMachine()

    assert.equal(machine.canFire('found'), false)
    assert.equal(machine.canFire('start'), true)
    assert.equal(machine.state, 'beginning')
    assert.equal(machine.fireEvent('found'), null)
    assert.equal(machine.fireEvent('start'), 'working')
  })

  test('rejects an initial state that is not defined', () => {
    assert.throws(() => defineWorkMachine().withBehaviors().create('missing' as never), /Initial state missing not defined/)
  })

  test('keeps behavior builders independent from their definitions', () => {
    const definition = defineStateMachine()
      .states('ready', 'done')
      .transition({event: 'finish', from: 'ready', to: 'done'})
    const behaviors = definition.withBehaviors()

    definition.transition({event: 'reopen', from: 'ready', to: 'ready'}) // ignored by the behavior builder

    assert.equal(behaviors.create('ready').fireEvent('reopen' as never), null)
  })

  test('keeps created instances independent from their behavior builders', () => {
    const behaviors = defineStateMachine()
      .states('ready', 'done')
      .transition({event: 'finish', from: 'ready', to: 'done'})
      .withBehaviors()
    const machine = behaviors.create('ready')

    behaviors.globalGuard(() => false) // ignored by the already-created instance

    assert.equal(machine.fireEvent('finish'), 'done')
    assert.equal(behaviors.create('ready').fireEvent('finish'), null)
  })

  test('provides transition-specific event and destination types', () => {
    const definition = defineStateMachine()
      .states('idle', 'running', 'done', 'retrying', 'failed')
      .transition({event: 'start', from: 'idle', to: 'running'})
      .transition({event: 'finish', from: 'running', to: 'done'})
      .transition({event: 'submit', from: 'idle', to: 'done'})
      .transition({event: 'submit', from: 'retrying', to: 'failed'})
      .terminal('done')
      .terminal('failed')
    const machine = definition.withBehaviors()
      .transitionGuard('running', 'finish', ({from, event, to}) => {
        const source: 'running' = from
        const transitionEvent: 'finish' = event
        const destination: 'done' = to
        return source === 'running' && transitionEvent === 'finish' && destination === 'done'
      })
      .create('idle')

    if (false) {
      const destination: 'running' | null = machine.fireEvent('start')
      // @ts-expect-error The destination of start is always running when it succeeds.
      const wrongDestination: 'done' | null = machine.fireEvent('start')
      const possibleSubmitDestinations: 'done' | 'failed' | null = machine.fireEvent('submit')
      const preciseSubmitDestination: 'done' | null = machine.fireEvent('submit', {from: 'idle'})
      // @ts-expect-error The destination from retrying is failed, not done.
      const wrongSubmitDestination: 'done' | null = machine.fireEvent('submit', {from: 'retrying'})
      // @ts-expect-error finish is not a transition from idle.
      machine.fireEvent('finish', {from: 'idle'})
      // @ts-expect-error Events must be declared on the machine.
      machine.fireEvent('unknown')
      // @ts-expect-error Events must be declared on the machine.
      machine.canFire('unknown')
      // @ts-expect-error Global guards must be functions.
      defineWorkMachine().withBehaviors().globalGuard('not a guard')
      // @ts-expect-error State hooks must be functions.
      defineWorkMachine().withBehaviors().onEntry('beginning', 'not a hook')
      // @ts-expect-error Transition sources must be declared states.
      defineStateMachine().states('idle').transition({event: 'start', from: 'missing', to: 'idle'})
      // @ts-expect-error Transition destinations must be declared states.
      defineStateMachine().states('idle').transition({event: 'start', from: 'idle', to: 'missing'})
      // @ts-expect-error A terminal state cannot have outgoing transitions.
      defineStateMachine().states('done', 'idle').terminal('done').transition({event: 'restart', from: 'done', to: 'idle'})
      // @ts-expect-error An event may only be declared once per source state.
      defineStateMachine().states('idle', 'running').transition({event: 'start', from: 'idle', to: 'running'}).transition({event: 'start', from: 'idle', to: 'idle'})
      // @ts-expect-error Transition topology cannot include callbacks.
      defineStateMachine().states('idle', 'done').transition({event: 'finish', from: 'idle', to: 'done', guard: () => true})
      // @ts-expect-error A behavior callback must reference a declared transition.
      defineWorkMachine().withBehaviors().onTransition('beginning', 'end', () => {})
      // @ts-expect-error A state can only be declared once.
      defineStateMachine().states('idle', 'idle')

      assert.equal(destination, wrongDestination)
      assert.equal(possibleSubmitDestinations, preciseSubmitDestination)
      assert.equal(preciseSubmitDestination, wrongSubmitDestination)
    }

    assert.equal(machine.fireEvent('start'), 'running')
  })

  test('validates definitions and fireEvent source assertions at runtime', () => {
    const definition = defineStateMachine()
      .states('ready', 'done')
      .transition({event: 'finish', from: 'ready', to: 'done'})
      .terminal('done')
    const untypedDefinition = definition as unknown as {
      states(...states: string[]): unknown
      transition(transition: unknown): unknown
      terminal(state: string): unknown
    }

    assert.throws(() => untypedDefinition.states('ready'), /State ready already defined/)
    assert.throws(() => untypedDefinition.transition(null), /Transition must be an object/)
    assert.throws(() => untypedDefinition.transition({event: 'invalid', from: 'missing', to: 'done'}), /State missing not defined/)
    assert.throws(() => untypedDefinition.transition({event: 'invalid', from: 'ready', to: 'missing'}), /State missing not defined/)
    assert.throws(() => untypedDefinition.transition({event: 'finish', from: 'ready', to: 'ready'}), /Transition finish already defined from state ready/)
    assert.throws(() => untypedDefinition.transition({event: 'restart', from: 'done', to: 'ready'}), /Terminal state done cannot have outgoing transitions/)
    assert.throws(() => untypedDefinition.transition({event: 'reopen', from: 'ready', to: 'ready', guard: true}), /Transition callbacks must be registered with withBehaviors/)
    assert.throws(() => untypedDefinition.terminal('missing'), /State missing not defined/)

    const behaviors = definition.withBehaviors()
    const untypedBehaviors = behaviors as unknown as {
      onEntry(state: string, callback: unknown): unknown
      globalGuard(guard: unknown): unknown
      transitionGuard(from: string, event: string, guard: unknown): unknown
      onTransition(from: string, event: string, callback: unknown): unknown
      create(initialState: string, bindTo?: unknown): unknown
    }
    assert.throws(() => untypedBehaviors.onEntry('missing', () => {}), /State missing not defined/)
    assert.throws(() => untypedBehaviors.onEntry('ready', true), /State onEntry hook must be a function/)
    assert.throws(() => untypedBehaviors.globalGuard(true), /Global guard must be a function/)
    assert.throws(() => untypedBehaviors.transitionGuard('ready', 'missing', () => true), /Event missing has no transition from state ready/)
    assert.throws(() => untypedBehaviors.transitionGuard('ready', 'finish', true), /Transition guard must be a function/)
    assert.throws(() => untypedBehaviors.onTransition('ready', 'finish', true), /Transition callback must be a function/)
    assert.throws(() => untypedBehaviors.create('ready', 1), /Callback binding must be an object/)

    const machine = behaviors.create('ready')
    const untypedMachine = machine as unknown as {
      fireEvent(event: unknown, options?: unknown): unknown
      canFire(event: unknown): boolean
    }
    assert.throws(() => untypedMachine.fireEvent('invalid', {from: 'ready'}), /Event invalid has no transition from state ready/)
    assert.throws(() => untypedMachine.fireEvent('finish', {from: 'done'}), /Current state ready does not match done/)
    assert.throws(() => untypedMachine.fireEvent('finish', null), /Event options must be an object/)
    assert.throws(() => untypedMachine.fireEvent('finish', {from: 'missing'}), /State missing not defined/)
    assert.equal(untypedMachine.canFire('finish'), true)
    assert.equal(untypedMachine.fireEvent('finish', {from: 'ready'}), 'done')
    assert.throws(() => untypedMachine.fireEvent(1), /Event must be a string/)
    assert.throws(() => untypedMachine.canFire(1), /Event must be a string/)
    assert.throws(() => behaviors.create('missing' as never), /Initial state missing not defined/)
  })

  test('guards transitions, runs onTransition only when allowed, and resets to the initial state', () => {
    let canFinish = false
    let actionContext: readonly [string, string, string] | undefined
    const machine = defineStateMachine()
      .states('idle', 'done')
      .transition({event: 'finish', from: 'idle', to: 'done'})
      .terminal('done')
      .withBehaviors()
      .transitionGuard('idle', 'finish', () => canFinish)
      .onTransition('idle', 'finish', ({from, event, to}) => {
        actionContext = [from, event, to]
        return false
      })
      .create('idle')

    assert.equal(machine.canFire('finish'), false)
    assert.equal(machine.fireEvent('finish', {from: 'idle'}), null)
    assert.equal(machine.state, 'idle')
    assert.equal(actionContext, undefined)

    canFinish = true
    assert.equal(machine.canFire('finish'), true)
    assert.equal(machine.state, 'idle')
    assert.equal(actionContext, undefined)
    assert.equal(machine.fireEvent('finish', {from: 'idle'}), 'done')
    assert.deepEqual(actionContext, ['idle', 'finish', 'done'])
    assert.equal(machine.isTerminal, true)
    assert.equal(machine.canFire('finish'), false)
    assert.equal(machine.fireEvent('finish'), null)
    assert.equal(machine.reset(), 'idle')
    assert.equal(machine.state, 'idle')
    assert.equal(machine.isTerminal, false)
  })

  test('applies global guards before transition-specific guards', () => {
    let globallyAllowed = false
    let transitionGuardCalls = 0
    let actionCalls = 0
    const globalGuardContexts: Array<readonly [string, string, string]> = []
    const machine = defineStateMachine()
      .states('idle', 'done')
      .transition({event: 'finish', from: 'idle', to: 'done'})
      .withBehaviors()
      .globalGuard(({from, event, to}) => {
        globalGuardContexts.push([from, event, to])
        return globallyAllowed
      })
      .transitionGuard('idle', 'finish', () => {
        transitionGuardCalls++
        return true
      })
      .onTransition('idle', 'finish', () => { actionCalls++ })
      .create('idle')

    assert.equal(machine.canFire('finish'), false)
    assert.equal(machine.fireEvent('finish', {from: 'idle'}), null)
    assert.equal(machine.state, 'idle')
    assert.equal(transitionGuardCalls, 0)
    assert.equal(actionCalls, 0)

    globallyAllowed = true
    assert.equal(machine.canFire('finish'), true)
    assert.equal(machine.state, 'idle')
    assert.equal(machine.fireEvent('finish'), 'done')
    assert.equal(transitionGuardCalls, 2)
    assert.equal(actionCalls, 1)
    assert.deepEqual(globalGuardContexts, [
      ['idle', 'finish', 'done'],
      ['idle', 'finish', 'done'],
      ['idle', 'finish', 'done'],
      ['idle', 'finish', 'done'],
    ])
  })

  test('runs state lifecycle hooks on create, transitions, self-transitions, and reset', () => {
    const calls: string[] = []
    const machine = defineStateMachine()
      .states('idle', 'running')
      .transition({event: 'run', from: 'idle', to: 'running'})
      .transition({event: 'again', from: 'running', to: 'running'})
      .withBehaviors()
      .onEntry('idle', ({state}) => {
        const typedState: 'idle' = state
        calls.push(`enter:${typedState}`)
      })
      .onExit('idle', ({state}) => calls.push(`exit:${state}`))
      .onEntry('running', ({state}) => calls.push(`enter:${state}`))
      .onExit('running', ({state}) => calls.push(`exit:${state}`))
      .onTransition('idle', 'run', () => calls.push('action:run'))
      .onTransition('running', 'again', () => calls.push('action:again'))
      .create('idle')

    assert.deepEqual(calls, ['enter:idle'])
    assert.equal(machine.fireEvent('run'), 'running')
    assert.deepEqual(calls, ['enter:idle', 'exit:idle', 'action:run', 'enter:running'])

    assert.equal(machine.fireEvent('again'), 'running')
    assert.deepEqual(calls.slice(-3), ['exit:running', 'action:again', 'enter:running'])

    assert.equal(machine.reset(), 'idle')
    assert.deepEqual(calls.slice(-2), ['exit:running', 'enter:idle'])
    const callsAfterReset = [...calls]
    assert.equal(machine.reset(), 'idle')
    assert.deepEqual(calls, callsAfterReset)
  })

  test('binds every callback to the object passed to create', () => {
    class Worker {
      calls: string[] = []

      enter({state}: {state: string}) {
        this.calls.push(`enter:${state}`)
      }

      exit({state}: {state: string}) {
        this.calls.push(`exit:${state}`)
      }

      allow({event}: {event: string}) {
        this.calls.push(`global:${event}`)
        return true
      }

      allowFinish({event}: {event: string}) {
        this.calls.push(`guard:${event}`)
        return true
      }

      finish({event}: {event: string}) {
        this.calls.push(`action:${event}`)
      }
    }

    const worker = new Worker()
    const machine = defineStateMachine()
      .states('idle', 'done')
      .transition({event: 'finish', from: 'idle', to: 'done'})
      .withBehaviors()
      .onEntry('idle', worker.enter)
      .onExit('idle', worker.exit)
      .onEntry('done', worker.enter)
      .globalGuard(worker.allow)
      .transitionGuard('idle', 'finish', worker.allowFinish)
      .onTransition('idle', 'finish', worker.finish)
      .create('idle', worker)

    assert.equal(machine.canFire('finish'), true)
    assert.equal(machine.fireEvent('finish'), 'done')
    assert.deepEqual(worker.calls, [
      'enter:idle',
      'global:finish', 'guard:finish',
      'global:finish', 'guard:finish',
      'exit:idle', 'action:finish', 'enter:done',
    ])
  })

  test('keeps the source or committed destination when lifecycle hooks throw', () => {
    let throwOnExit = true
    let throwOnEntry = false
    const machine = defineStateMachine()
      .states('idle', 'running')
      .transition({event: 'run', from: 'idle', to: 'running'})
      .withBehaviors()
      .onExit('idle', () => { if (throwOnExit) throw new Error('exit failed') })
      .onEntry('running', () => { if (throwOnEntry) throw new Error('entry failed') })
      .create('idle')

    assert.throws(() => machine.fireEvent('run'), /exit failed/)
    assert.equal(machine.state, 'idle')

    throwOnExit = false
    throwOnEntry = true
    assert.throws(() => machine.fireEvent('run'), /entry failed/)
    assert.equal(machine.state, 'running')
  })
})