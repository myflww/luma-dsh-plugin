import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { roomChatPlan } from './room-speakers.ts'
import { MessageInput, composerShortcutHint } from './MessageInput.tsx'
import './RoomMentionInput.css'

const maxLength = 32000
const normalize = (text: string) => text.trim().normalize('NFKC').toLowerCase()

function mentionAt(text: string, caret: number) {
  const match = /[@＠]([^\s@＠，、。；：！？,.;:!?]*)$/u.exec(text.slice(0, caret))
  if (!match || /[a-z\d._%+@＠-]/i.test(text[match.index - 1] ?? '')) return
  return { start: match.index, query: normalize(match[1]!) }
}

export function RoomMentionInput({ text, change, roomName, members, aliases, disabled, readOnly, canSend }: {
  text: string; change(text: string): void; roomName: string
  members: string[]; aliases: Record<string, string[]>; disabled: boolean; readOnly: boolean; canSend: boolean
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const listId = useId()
  const [caret, setCaret] = useState<number | null>(null)
  const [index, setIndex] = useState(0)
  const [composing, setComposing] = useState(false)
  const restoreCaret = useRef<number | null>(null)
  const token = !disabled && !readOnly && !composing && caret !== null ? mentionAt(text, caret) : undefined
  const options = token ? members.flatMap(id => {
    const names = aliases[id] ?? []
    if (!names.some(name => normalize(name).includes(token.query))) return []
    // A shared nickname or a nickname like “全员” must never address the wrong member.
    const name = names.find(name => {
      const plan = roomChatPlan('@' + name, members, aliases, members)
      return plan.required === undefined && plan.ids.length === 1 && plan.ids[0] === id
    })?.trim()
    if (!name || text.length - (caret! - token.start) + name.length + 2 > maxLength) return []
    return [{ id, label: names[0]!, name }]
  }) : []
  const activeIndex = Math.min(index, options.length - 1)
  const activeOptionId = activeIndex >= 0 ? listId + '-' + options[activeIndex]!.id : undefined

  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeOptionId])
  useLayoutEffect(() => {
    if (restoreCaret.current === null) return
    field.current?.setSelectionRange(restoreCaret.current, restoreCaret.current)
    restoreCaret.current = null
  }, [text])

  function track(input: HTMLTextAreaElement) {
    setCaret(input.selectionStart === input.selectionEnd ? input.selectionStart : null)
  }
  function choose(name: string) {
    if (!token || caret === null) return
    const prefix = text.slice(0, token.start) + '@' + name + ' '
    restoreCaret.current = prefix.length
    change(prefix + text.slice(caret))
    setCaret(null)
    field.current?.focus()
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!options.length || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault()
        setIndex((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
        break
      case 'Enter':
        event.preventDefault()
        choose(options[activeIndex]!.name)
        break
      case 'Escape':
        event.stopPropagation()
        setCaret(null)
        break
    }
  }
  return <>
    <MessageInput inputRef={field} canSend={canSend} aria-label="群消息" placeholder={'发消息到「' + roomName + '」…'}
      aria-description={options.length ? '上下键选择成员，Enter 确认，Esc 收起' : composerShortcutHint}
      maxLength={maxLength} value={text} disabled={disabled} readOnly={readOnly} aria-autocomplete={members.length ? 'list' : undefined}
      aria-controls={options.length ? listId : undefined} aria-activedescendant={activeOptionId}
      onChange={event => { setIndex(0); change(event.target.value); track(event.target) }} onSelect={event => track(event.currentTarget)}
      onBlur={() => { setComposing(false); setCaret(null) }} onCompositionStart={() => setComposing(true)}
      onCompositionEnd={event => { setComposing(false); track(event.currentTarget) }} onKeyDown={keyDown}/>
    {options.length > 0 && <div className="lumaRoomMentionList" id={listId} role="listbox" aria-label="点名工作室成员">
      {options.map(({ id, label, name }, i) => <button key={id} id={listId + '-' + id} type="button" role="option"
        aria-selected={i === activeIndex} tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => choose(name)}>
        <span>{label}</span>{label !== name && <small>@{name}</small>}
      </button>)}
    </div>}
  </>
}
