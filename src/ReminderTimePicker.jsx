import { useEffect, useId, useRef, useState } from 'react'
import { Check, Clock } from '@phosphor-icons/react'

const numbers = (count) => Array.from({ length: count }, (_, i) => String(i).padStart(2, '0'))
const hours = numbers(24)
const minutes = numbers(60)

export function ReminderTimePicker({ value, onChange, label }) {
  const id = useId()
  const trigger = useRef(null)
  const panel = useRef(null)
  const [open, setOpen] = useState(false)
  const [hour, minute] = value.split(':')

  function position() {
    const menu = panel.current
    const anchor = trigger.current.getBoundingClientRect()
    const below = window.innerHeight - anchor.bottom - 8
    const above = anchor.top - 8
    menu.style.height = Math.min(218, Math.max(above, below)) + 'px'
    const height = menu.offsetHeight
    menu.style.left = Math.max(4, Math.min(anchor.left, window.innerWidth - menu.offsetWidth - 4)) + 'px'
    menu.style.top = (below >= height ? anchor.bottom + 4 : anchor.top - height - 4) + 'px'
  }

  useEffect(() => {
    if (!open) return
    const menu = panel.current
    const reposition = (event) => { if (!menu.contains(event.target instanceof Node ? event.target : null)) position() }
    window.addEventListener('resize', reposition)
    document.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      document.removeEventListener('scroll', reposition, true)
    }
  }, [open])

  function toggled(event) {
    const visible = event.currentTarget.matches(':popover-open')
    setOpen(visible)
    if (!visible) return
    position()
    for (const list of panel.current.querySelectorAll('.reminder-values')) {
      const selected = list.querySelector('input:checked')
      if (selected) list.scrollTop = selected.parentElement.offsetTop - list.clientHeight / 2 + 16
    }
  }

  return <>
    <button ref={trigger} type="button" className="reminder-time-trigger" popoverTarget={id} autoFocus
      aria-haspopup="dialog" aria-label={label + ' ' + (value || '未设置')} aria-expanded={open}>
      {value || '--:--'} <Clock size={15} aria-hidden="true" />
    </button>
    <span ref={panel} id={id} popover="auto" role="dialog" aria-label={label}
      className="glass-select-menu reminder-time-menu" onToggle={toggled}>
      {[hours, minutes].map((choices, column) => {
        const title = column === 0 ? '小时' : '分钟'
        const current = column === 0 ? hour : minute
        return <span key={title} className="reminder-column" role="radiogroup" aria-label={title}>
          <span className="reminder-unit">{title}</span>
          <span className="reminder-values">
            {choices.map(number => <label key={number}>
              <input type="radio" name={id + title} value={number} checked={current === number}
                onChange={() => onChange(column === 0 ? number + ':' + (minute || '00') : (hour || '00') + ':' + number)} />
              {number}{current === number && <Check size={14} weight="bold" aria-hidden="true" />}
            </label>)}
          </span>
        </span>
      })}
    </span>
  </>
}
