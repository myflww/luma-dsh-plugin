import { useRef, type KeyboardEvent, type Ref, type TextareaHTMLAttributes } from 'react'

export const composerShortcutHint = 'Enter 发送，Shift+Enter 换行'

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  canSend: boolean
  inputRef?: Ref<HTMLTextAreaElement>
}

export function MessageInput({ canSend, inputRef, onKeyDown, onBlur, onCompositionStart, onCompositionEnd, ...props }: Props) {
  const composing = useRef(false)
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    const sendKey = event.key === 'Enter' && !event.shiftKey && !event.altKey
    if (sendKey && event.repeat) {
      event.preventDefault()
      return
    }
    onKeyDown?.(event)
    if (sendKey && !event.defaultPrevented) {
      event.preventDefault()
      if (canSend) event.currentTarget.form?.requestSubmit()
    }
  }

  return <textarea ref={inputRef} rows={1} maxLength={32000} enterKeyHint="send" aria-description={composerShortcutHint}
    {...props} onKeyDown={handleKeyDown}
    onCompositionStart={event => { composing.current = true; onCompositionStart?.(event) }}
    onCompositionEnd={event => { composing.current = false; onCompositionEnd?.(event) }}
    onBlur={event => { composing.current = false; onBlur?.(event) }}/>
}
