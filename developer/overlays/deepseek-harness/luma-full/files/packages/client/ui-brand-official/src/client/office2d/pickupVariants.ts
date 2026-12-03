export type PickupVariant = 0 | 1 | 2

const bags = new Map<string, { remaining: PickupVariant[]; last?: PickupVariant }>()

/** Only the restored historical default costume ships multiple illustrated lifts. */
export function hasPickupVariants(role: string, skinId?: string): boolean {
  return role === 'gemini' && (!skinId || skinId === 'skin.gemini.v1') || role === 'longmama' && !skinId || role === 'lu-mi' && (!skinId || skinId === 'skin.lu-mi.v1')
}

// Draw only after this costume's gesture becomes a lift, never on a click.
export function nextPickupVariant(role: string, skinId?: string): PickupVariant | undefined {
  if (!hasPickupVariants(role, skinId)) return undefined
  const bag = bags.get(role) ?? { remaining: [] }
  if (!bag.remaining.length) bag.remaining = [0, 1, 2]
  const choices = bag.remaining.filter(variant => variant !== bag.last)
  const next = choices[Math.floor(Math.random() * choices.length)]!
  bag.remaining.splice(bag.remaining.indexOf(next), 1)
  bag.last = next
  bags.set(role, bag)
  return next
}

export function pickupAtlasFrame(variant: PickupVariant | undefined, frame: number): number | undefined {
  if (!variant || frame < 8 || frame >= 48) return undefined
  return (variant - 1) * 40 + frame - 8
}
