import { useEffect, useId, useRef, useState } from 'react'
import { CaretDown, Check } from '@phosphor-icons/react'

// Replaces the native <select>, whose popup cannot be styled, with a glass
// menu. Keeps the same props shape: value, onChange(value), options [{ value, label }].
export function GlassSelect({ value, onChange, options, label, className = '' }) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const rootRef = useRef(null)
  const listRef = useRef(null)
  const id = useId()
  const items = options.map((option) => (Array.isArray(option) ? { value: option[0], label: option[1] } : option))
  const selectedIndex = items.findIndex((item) => String(item.value) === String(value))
  const selected = items[selectedIndex]

  useEffect(() => {
    if (!open) return undefined
    const close = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  useEffect(() => {
    if (!open) return
    setActiveIndex(selectedIndex < 0 ? 0 : selectedIndex)
    const node = listRef.current?.children[selectedIndex]
    node?.scrollIntoView?.({ block: 'nearest' })
  }, [open, selectedIndex])

  function choose(index) {
    const item = items[index]
    if (!item) return
    onChange(item.value)
    setOpen(false)
  }

  function onKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) { setOpen(true); return }
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((current) => Math.min(items.length - 1, Math.max(0, (current < 0 ? selectedIndex : current) + step)))
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open && activeIndex >= 0) choose(activeIndex)
      else setOpen((state) => !state)
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <span className={`glass-select ${open ? 'is-open' : ''} ${className}`} ref={rootRef}>
      <button
        type="button"
        className="glass-select-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        onClick={() => setOpen((state) => !state)}
        onKeyDown={onKeyDown}
      >
        <span>{selected?.label ?? ''}</span>
        <CaretDown size={13} weight="bold" aria-hidden="true" />
      </button>
      {open && (
        <ul className="glass-select-menu" role="listbox" id={`${id}-list`} aria-label={label} ref={listRef}>
          {items.map((item, index) => (
            <li
              key={String(item.value)}
              role="option"
              aria-selected={index === selectedIndex}
              className={`${index === selectedIndex ? 'is-selected' : ''} ${index === activeIndex ? 'is-active' : ''}`}
              onPointerEnter={() => setActiveIndex(index)}
              onClick={() => choose(index)}
            >
              <span>{item.label}</span>
              {index === selectedIndex && <Check size={14} weight="bold" aria-hidden="true" />}
            </li>
          ))}
        </ul>
      )}
    </span>
  )
}
