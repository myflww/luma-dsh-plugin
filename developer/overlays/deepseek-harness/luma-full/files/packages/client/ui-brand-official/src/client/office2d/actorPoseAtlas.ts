import { hasPickupVariants } from './pickupVariants.ts'
import poses from './actorPoseAtlas.generated.json'
import pickupPoses from './actorPickupAtlas.generated.json'
import pickupLayers from './actorPickupLayers.generated.json'

export interface ActorMotionSheet {
  readonly src: string
  readonly sha256: string
  readonly cell: readonly [number, number]
  readonly columns: number
  readonly count: number
  readonly figureHeight: number
  readonly foot: readonly [number, number]
  readonly grip: readonly [number, number]
}

export interface ActorPoseAtlas extends ActorMotionSheet {
  readonly eyes: readonly (readonly [number, number, number, number])[]
  readonly faceOffsets?: readonly (readonly [number, number])[]
  readonly idleEyes?: readonly (readonly (readonly [number, number, number, number])[])[]
  readonly idleDurationsMs: readonly number[]
}

export interface ActorPickupLayers extends ActorMotionSheet {
  readonly pivots: readonly (readonly (readonly [number, number])[])[]
}

function costumeAtlas<T>(index: Readonly<Record<string, T>>, role: string, skinId?: string): T | undefined {
  if (skinId && skinId !== 'skin.' + role + '.v1') return undefined
  const variant = skinId || role === 'gemini' || role === 'grok' ? 'v1' : 'base'
  return index[role + '-' + variant]
}

export function getActorPoseAtlas(role: string, skinId?: string) {
  return costumeAtlas(poses as unknown as Readonly<Record<string, ActorPoseAtlas>>, role, skinId)
}

export function getActorPickupAtlas(role: string, skinId?: string) {
  if (!hasPickupVariants(role, skinId)) return undefined
  return costumeAtlas(pickupPoses as unknown as Readonly<Record<string, ActorMotionSheet>>, role, skinId)
}

export function getActorPickupLayers(role: string, skinId?: string) {
  if (!hasPickupVariants(role, skinId)) return undefined
  const atlas = costumeAtlas(pickupLayers as unknown as Readonly<Record<string, ActorPickupLayers>>, role, skinId)
  return atlas?.pivots?.length === 3 && atlas.pivots.every(row => row.length === 6) ? atlas : undefined
}

export function preloadActorPoseArt(role: string, skinId: string | undefined, animate: boolean) {
  for (const atlas of [getActorPoseAtlas(role, skinId), getActorPickupAtlas(role, skinId), animate && getActorPickupLayers(role, skinId)]) {
    if (!atlas) continue
    const image = new Image()
    image.src = atlas.src
    void image.decode?.().catch(() => {})
  }
}
