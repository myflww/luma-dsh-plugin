import type { ActorPickupLayers } from './actorPoseAtlas.ts'
import { PICKUP_MS, type ActorMotion } from './actorMotion.ts'
import type { PickupVariant } from './pickupVariants.ts'

// Hair, legs and cloth filter pointer acceleration at different rates.
// The opposing vertical terms let the left and right parts react separately.
const materials = [
  { response: 65, stiffness: 76, damping: 6.8, horizontal: 9, vertical: 4 },
  { response: 30, stiffness: 125, damping: 9.2, horizontal: 6.5, vertical: 3 },
  { response: 12, stiffness: 240, damping: 14, horizontal: 4.5, vertical: 2 },
] as const
const firstLandingFrameMs = 50
type Axis = { input: number; angle: number; speed: number }
const axis = (): Axis => ({ input: 0, angle: 0, speed: 0 })
const spring = () => ({ x: axis(), y: axis() })

export interface PickupDynamics {
  x: number
  y: number
  time: number
  inputAt: number
  driveX: number
  driveY: number
  parts: [ReturnType<typeof spring>, ReturnType<typeof spring>, ReturnType<typeof spring>]
}

function integrate(state: Axis, target: number, gain: number, blend: number, stiffness: number, damping: number, dt: number) {
  state.input += (target - state.input) * blend
  state.speed += (stiffness * (state.input * gain - state.angle) - damping * state.speed) * dt
  state.angle += state.speed * dt
}

export function samplePickupDynamics(state: PickupDynamics | undefined, x: number, y: number, now: number, height: number): PickupDynamics {
  if (!state || now < state.time || now - state.time > 450)
    return { x, y, time: now, inputAt: now, driveX: 0, driveY: 0, parts: [spring(), spring(), spring()] }
  if (x !== state.x || y !== state.y) {
    const scale = 1000 / (Math.max(1, height) * Math.max(8, Math.min(100, now - state.inputAt)))
    const clamp = (speed: number) => Math.max(-2.6, Math.min(2.6, speed))
    state.driveX = clamp((x - state.x) * scale)
    state.driveY = clamp((y - state.y) * scale)
    state.inputAt = now
    state.x = x
    state.y = y
  }
  while (state.time < now) {
    const step = Math.min(8, now - state.time)
    state.time += step
    const decay = Math.exp(-Math.max(0, state.time - state.inputAt - 24) / 55)
    materials.forEach((material, i) => {
      const part = state.parts[i]!
      const blend = 1 - Math.exp(-step / material.response)
      const dt = step / 1000
      integrate(part.x, state.driveX * decay, material.horizontal, blend, material.stiffness, material.damping, dt)
      integrate(part.y, state.driveY * decay, material.vertical, blend, material.stiffness, material.damping, dt)
    })
  }
  return state
}

function pickupAngles(state: PickupDynamics, elapsed: number): readonly number[] {
  const weight = Math.max(0, Math.min(1, (elapsed - PICKUP_MS) / 120))
  const [hair, legs, skirt] = state.parts
  const bend = (degrees: number, limit: number) => limit * Math.tanh(degrees / limit) * weight
  return [
    bend(hair.x.angle + hair.y.angle, 12),
    bend(.93 * hair.x.angle - hair.y.angle, 12),
    bend(legs.x.angle + legs.y.angle, 14),
    bend(.86 * legs.x.angle - 1.08 * legs.y.angle, 14),
    bend(skirt.x.angle + skirt.y.angle, 8),
    0,
  ]
}

export function visiblePickupAngles(motion: ActorMotion, elapsed: number, held: PickupDynamics | undefined, released: readonly number[] | undefined) {
  if (motion === 'held' && held && elapsed >= PICKUP_MS) return pickupAngles(held, elapsed)
  if (motion === 'landing' && released && elapsed >= 0 && elapsed < firstLandingFrameMs)
    return released.map(angle => angle * (1 - elapsed / firstLandingFrameMs))
  return undefined
}

export function drawPickupLayers(context: CanvasRenderingContext2D, image: CanvasImageSource, atlas: ActorPickupLayers,
    variant: PickupVariant, angles: readonly number[], x = 0, y = 0, scale = 1) {
  const [width, height] = atlas.cell
  context.save()
  try {
    context.translate(x, y)
    context.scale(scale, scale)
    context.drawImage(image, variant * width, 3 * height, width, height, 0, 0, width, height)
    atlas.pivots[variant]!.forEach(([pivotX, pivotY], column) => {
      context.save()
      try {
        context.translate(pivotX, pivotY)
        context.rotate(angles[column]! * Math.PI / 180)
        context.drawImage(image, column * width, variant * height, width, height, -pivotX, -pivotY, width, height)
      } finally { context.restore() }
    })
  } finally { context.restore() }
}
