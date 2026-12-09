import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowClockwise, ArrowRight, CalendarBlank, CaretDown, CheckCircle, Cloud, CloudCheck, CloudSlash, Clock, Coffee, Flag, LinkSimple, ListChecks, MagnifyingGlass, NotePencil, Paperclip, PencilSimple, Play, PushPin, SignOut, Target, Trash, WarningCircle } from '@phosphor-icons/react'
import { DAILY_TEMPLATE_BUCKET, DEADLINE_BUCKET, HABIT_BUCKET, HABIT_MINIMUM_UNIT_CUSTOM, HABIT_MINIMUM_UNIT_HOURS, HABIT_MINIMUM_UNIT_MINUTES, HABIT_STATE_ACTIVE, HABIT_STATE_CANDIDATE, HABIT_STATE_FINISHED, IDEA_BUCKET, IDEA_FILTER_ALL, IDEA_TAG_GOAL, IDEA_TAG_INTEREST, NOTE_BUCKET, REVIEW_BUCKET, REVIEW_CATEGORY_ATTENTION, REVIEW_CATEGORY_COMMUNICATION, REVIEW_CATEGORY_INFORMATION, REVIEW_CATEGORY_OTHER, REVIEW_CATEGORY_PREPARATION, REVIEW_CATEGORY_PROCESS, REVIEW_CATEGORY_TIME, REVIEW_FILTER_ALL, REVIEW_STATUS_IMPROVED, REVIEW_STATUS_PENDING, REVIEW_STATUS_VERIFY, addNoteToIdeas, addNoteToToday, addReviewActionToHabits, addReviewActionToToday, addReviewFeedback, archiveTask, carryOverUnfinishedTasks, carryoverLabel, compareDeadlineTasks, compareNotes, compareTaskImportance, createDailyTaskSeries, deadlineStatus, findDueTaskReminders, finishHabitCycle, formatHabitMinimum, habitMinimumLabel, habitProgress, ideaMatchesFilter, incrementReviewOccurrence, markTaskReminderFired, materializeDailyTasks, migrateTasks, moveDeadlineToToday, moveHabitToToday, normalizeDeadlineDate, normalizeHabitDuration, normalizeHabitWeeklyTarget, normalizeReminderTime, normalizeReviewCategory, normalizeReviewStatus, noteDisplayTitle, noteMatchesQuery, parseHabitMinimum, recordHabitCheckIn, recordHabitRest, reminderOccurrenceKey, reviewFeedbacks, reviewMatchesFilter, setTaskReminder, skipDailyTaskForDate, startHabitCycle, stopDailyTaskSeries, toggleNotePinned, toggleTaskImportance, updateIdeaDetails, updateReviewFeedback, updateTaskDetails, upsertNote } from './task-model.js'
import { useCloudSync } from './use-cloud-sync.js'
import { cloudClient } from './cloud-client.js'
import { DEADLINE_ATTACHMENT_BUCKET, MAX_DEADLINE_DESCRIPTION_LENGTH, MAX_DEADLINE_FILES, MAX_DEADLINE_IMAGES, MAX_DEADLINE_LINKS, deadlineLinkLabel, jpegDataUrlToBlob, normalizeDeadlineUrl, uploadDeadlineFile, uploadDeadlineImage, validateDeadlineFile } from './deadline-attachments.js'
import { compressIdeaImage, MAX_IDEA_IMAGE_DATA_LENGTH, MAX_IDEA_IMAGES } from './idea-images.js'
import { GlassSelect } from './GlassSelect.jsx'
import { ReminderTimePicker } from './ReminderTimePicker.jsx'

const seedTitles = ['整理会议资料', '回复客户邮件', '完成产品方案初稿']
const TASK_REMINDER_CHECK_MS = 15 * 1000
const DATE_CHANGE_CHECK_MS = 60 * 1000
const REVIEW_CATEGORIES = [
  [REVIEW_CATEGORY_PREPARATION, '准备不足'],
  [REVIEW_CATEGORY_TIME, '时间安排'],
  [REVIEW_CATEGORY_ATTENTION, '注意力问题'],
  [REVIEW_CATEGORY_COMMUNICATION, '沟通偏差'],
  [REVIEW_CATEGORY_INFORMATION, '信息不足'],
  [REVIEW_CATEGORY_PROCESS, '流程缺失'],
  [REVIEW_CATEGORY_OTHER, '其他'],
]
const REVIEW_STATUSES = [
  [REVIEW_STATUS_PENDING, '待复盘'],
  [REVIEW_STATUS_VERIFY, '待验证'],
  [REVIEW_STATUS_IMPROVED, '已改善'],
]
const reviewCategoryLabel = (value) => REVIEW_CATEGORIES.find(([key]) => key === normalizeReviewCategory(value))?.[1] || '其他'
const reviewStatusLabel = (value) => REVIEW_STATUSES.find(([key]) => key === normalizeReviewStatus(value))?.[1] || '待复盘'

function DeadlineStoredImage({ image, userId, alt }) {
  const [source, setSource] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    let objectUrl = ''
    setSource('')
    setFailed(false)
    if (cloudClient && userId && image.path) {
      cloudClient.storage.from(DEADLINE_ATTACHMENT_BUCKET).download(image.path).then(({ data, error }) => {
        if (!active) return
        if (error || !data) { setFailed(true); return }
        objectUrl = URL.createObjectURL(data)
        setSource(objectUrl)
      }).catch(() => { if (active) setFailed(true) })
    }
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [image.path, userId])

  return source ? <img src={source} alt={alt} loading="lazy" /> : <span className="deadline-image-placeholder" role="img" aria-label={alt}>{!userId ? '登录后查看图片' : failed ? '图片加载失败' : '加载图片…'}</span>
}

function dateLabel(offsetDays) {
  const now = new Date()
  now.setDate(now.getDate() + offsetDays)
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

function formatNoteTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

function loadTasks() {
  try {
    const saved = localStorage.getItem('glass-todo.tasks.v2')
    if (saved) return migrateTasks(JSON.parse(saved))
    const legacy = localStorage.getItem('glass-todo.tasks.v1')
    if (legacy) return migrateTasks(JSON.parse(legacy).map((task) => ({ ...task, date: dateLabel(0) })))
    return seedTitles.map((title, index) => ({ id: `seed-${index + 1}`, title, completed: false, date: dateLabel(0) }))
  } catch {
    return []
  }
}

export function App() {
  const hasDesktopBridge = Boolean(window.desktopAPI)
  const desktopPreview = new URLSearchParams(window.location.search).has('desktopPreview')
  const isDesktop = hasDesktopBridge || desktopPreview
  const [tasks, setTasks] = useState(loadTasks)
  const [draft, setDraft] = useState('')
  const [dailyFixed, setDailyFixed] = useState(false)
  const [deadlineDate, setDeadlineDate] = useState(() => dateLabel(1))
  const [deadlineTime, setDeadlineTime] = useState('')
  const [habitName, setHabitName] = useState('')
  const [habitMinimum, setHabitMinimum] = useState('')
  const [habitMinimumUnit, setHabitMinimumUnit] = useState(HABIT_MINIMUM_UNIT_MINUTES)
  const [habitDuration, setHabitDuration] = useState('45')
  const [habitWeeklyTarget, setHabitWeeklyTarget] = useState('4')
  const [editingHabitId, setEditingHabitId] = useState(null)
  const [reviewDraft, setReviewDraft] = useState('')
  const [reviewFilter, setReviewFilter] = useState(REVIEW_FILTER_ALL)
  const [editingReviewId, setEditingReviewId] = useState(null)
  const [reviewEditor, setReviewEditor] = useState({ title: '', scene: '', category: REVIEW_CATEGORY_OTHER, cause: '', action: '', status: REVIEW_STATUS_PENDING })
  const [feedbackReviewId, setFeedbackReviewId] = useState(null)
  const [reviewFeedbackDraft, setReviewFeedbackDraft] = useState('')
  const [editingReviewFeedback, setEditingReviewFeedback] = useState(null)
  const [reviewFeedbackEditDraft, setReviewFeedbackEditDraft] = useState('')
  const [confirmAction, setConfirmAction] = useState(null)
  const [selectedDay, setSelectedDay] = useState('today')
  const [todayDate, setTodayDate] = useState(() => dateLabel(0))
  const [ideaFilter, setIdeaFilter] = useState(IDEA_FILTER_ALL)
  const [ideaMode, setIdeaMode] = useState('ideas')
  const [noteQuery, setNoteQuery] = useState('')
  const [noteDraft, setNoteDraft] = useState(null)
  const [showCompleted, setShowCompleted] = useState(false)
  const [sinkingId, setSinkingId] = useState(null)
  const [panelOpen, setPanelOpen] = useState(!hasDesktopBridge)
  const [panelDirection, setPanelDirection] = useState('left')
  const [reminderState, setReminderState] = useState({ visible: false, reminder: null })
  const [editingReminderId, setEditingReminderId] = useState(null)
  const [reminderDraft, setReminderDraft] = useState('')
  const [editingTaskId, setEditingTaskId] = useState(null)
  const [taskEditor, setTaskEditor] = useState({ title: '', deadlineDate: '', deadlineTime: '', reminderTime: '' })
  const [deadlineLinkDraft, setDeadlineLinkDraft] = useState({ label: '', url: '' })
  const [deadlinePendingFiles, setDeadlinePendingFiles] = useState([])
  const [deadlinePendingImages, setDeadlinePendingImages] = useState([])
  const [deadlineAttachmentError, setDeadlineAttachmentError] = useState('')
  const [deadlineUploadBusy, setDeadlineUploadBusy] = useState(false)
  const [deadlineImageBusy, setDeadlineImageBusy] = useState(false)
  const [deadlineOpeningFileId, setDeadlineOpeningFileId] = useState(null)
  const [deadlineFileError, setDeadlineFileError] = useState(null)
  const [ideaImageBusy, setIdeaImageBusy] = useState(false)
  const [ideaImageError, setIdeaImageError] = useState('')
  const [highlightedTaskId, setHighlightedTaskId] = useState(null)
  const [syncPanelOpen, setSyncPanelOpen] = useState(false)
  const [authMode, setAuthMode] = useState('signin')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [cloudAdvancedOpen, setCloudAdvancedOpen] = useState(false)
  const [cloudDeleteStart, setCloudDeleteStart] = useState(() => dateLabel(0))
  const [cloudDeleteEnd, setCloudDeleteEnd] = useState(() => dateLabel(0))
  const [cloudDeletePreview, setCloudDeletePreview] = useState(null)
  const [cloudDeleteConfirm, setCloudDeleteConfirm] = useState(false)
  const [cloudDeleteError, setCloudDeleteError] = useState('')
  const cloud = useCloudSync(tasks, setTasks)
  const dragOrigin = useRef(null)
  const [launcherDragging, setLauncherDragging] = useState(false)
  const suppressClick = useRef(false)
  const highlightTimer = useRef(null)
  const daySwitcherRef = useRef(null)
  const ideaModeSwitcherRef = useRef(null)
  const ideaDestinationRef = useRef(null)
  const ideaImageRequest = useRef(0)
  const deadlineImageRequest = useRef(0)
  const isIdeas = selectedDay === 'ideas'
  const isNotebook = isIdeas && ideaMode === 'notes'
  const isDeadlines = selectedDay === 'deadlines'
  const isHabits = selectedDay === 'habits'
  const isReviews = selectedDay === 'reviews'
  const reminderVisible = Boolean(reminderState.visible)
  const selectedDate = selectedDay === 'today' ? todayDate : selectedDay === 'tomorrow' ? dateLabel(1) : null
  const habitTasks = useMemo(() => tasks.filter((task) => !task?.cloudArchived && task?.bucket === HABIT_BUCKET), [tasks])
  const activeHabit = useMemo(() => habitTasks.find((task) => task.habitState === HABIT_STATE_ACTIVE) || null, [habitTasks])
  const candidateHabits = useMemo(() => habitTasks.filter((task) => task.habitState !== HABIT_STATE_ACTIVE && task.habitState !== HABIT_STATE_FINISHED), [habitTasks])
  const finishedHabits = useMemo(() => habitTasks.filter((task) => task.habitState === HABIT_STATE_FINISHED), [habitTasks])
  const activeHabitProgress = activeHabit ? habitProgress(activeHabit, dateLabel(0)) : null
  const reviewItems = useMemo(() => tasks.filter((task) => !task?.cloudArchived && reviewMatchesFilter(task, reviewFilter)).sort((left, right) => (right.reviewLastOccurredAt || right.reviewDate || '').localeCompare(left.reviewLastOccurredAt || left.reviewDate || '')), [tasks, reviewFilter])
  const reviewCount = useMemo(() => tasks.filter((task) => !task?.cloudArchived && task?.bucket === REVIEW_BUCKET).length, [tasks])

  function moveLens(rail, button, kind) {
    if (!rail || !button) return
    rail.style.setProperty(`--${kind}-x`, `${button.offsetLeft}px`)
    rail.style.setProperty(`--${kind}-width`, `${button.offsetWidth}px`)
    rail.dataset[`${kind}Ready`] = 'true'
  }

  function moveDayLens(button, kind) {
    moveLens(daySwitcherRef.current, button, kind)
  }

  useLayoutEffect(() => {
    const rail = daySwitcherRef.current
    if (!rail) return undefined
    const update = () => {
      moveDayLens(rail.querySelector('button.is-selected'), 'selected')
      const hovered = rail.querySelector('button:hover')
      if (hovered) moveDayLens(hovered, 'hover')
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [selectedDay])

  useLayoutEffect(() => {
    const rail = ideaModeSwitcherRef.current
    if (!rail) return undefined
    const update = () => {
      moveLens(rail, rail.querySelector('button.is-selected'), 'selected')
      const hovered = rail.querySelector('button:hover')
      if (hovered) moveLens(rail, hovered, 'hover')
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [isIdeas, ideaMode])
  useLayoutEffect(() => {
    const rail = ideaDestinationRef.current
    if (!rail) return undefined
    const update = () => {
      moveLens(rail, rail.querySelector('button.is-selected'), 'selected')
      const hovered = rail.querySelector('button:hover')
      if (hovered) moveLens(rail, hovered, 'hover')
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [editingTaskId, taskEditor.destination])
  const noteTasks = useMemo(() => tasks.filter((task) => !task?.cloudArchived && task?.bucket === NOTE_BUCKET), [tasks])
  const noteItems = useMemo(() => noteTasks.filter((note) => noteMatchesQuery(note, noteQuery)).sort(compareNotes), [noteTasks, noteQuery])

  const active = useMemo(() => tasks.filter((task) => {
    if (task.cloudArchived) return false
    if (task.completed) return false
    if (isHabits || isReviews) return false
    if (isIdeas) return !isNotebook && ideaMatchesFilter(task, ideaFilter)
    if (isDeadlines) return task.bucket === DEADLINE_BUCKET
    return task.bucket !== IDEA_BUCKET && task.bucket !== 'unfinished' && task.date === selectedDate
  }).sort(isDeadlines ? compareDeadlineTasks : selectedDay === 'today' ? compareTaskImportance : () => 0), [tasks, isIdeas, isNotebook, isDeadlines, isHabits, isReviews, ideaFilter, selectedDay, selectedDate])

  const completed = useMemo(() => tasks.filter((task) => {
    if (task.cloudArchived) return false
    if (!task.completed) return false
    if (isHabits || isReviews) return false
    if (isIdeas) return !isNotebook && ideaMatchesFilter(task, ideaFilter)
    if (isDeadlines) return task.bucket === DEADLINE_BUCKET
    return task.bucket !== IDEA_BUCKET && task.bucket !== 'unfinished' && task.date === selectedDate
  }).sort(isDeadlines ? compareDeadlineTasks : () => 0), [tasks, isIdeas, isNotebook, isDeadlines, isHabits, isReviews, ideaFilter, selectedDate])

  useEffect(() => {
    localStorage.setItem('glass-todo.tasks.v2', JSON.stringify(tasks))
    localStorage.setItem('glass-todo.tasks.v2.updatedAt', new Date().toISOString())
  }, [tasks])

  useEffect(() => {
    const refreshToday = () => setTodayDate(dateLabel(0))
    const timer = window.setInterval(refreshToday, DATE_CHANGE_CHECK_MS)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    setTasks((current) => materializeDailyTasks(carryOverUnfinishedTasks(current, todayDate), todayDate))
  }, [tasks, todayDate])

  useEffect(() => {
    if (!hasDesktopBridge) return undefined
    const checkDueReminders = () => {
      const dueTasks = findDueTaskReminders(tasks, new Date())
      if (dueTasks.length === 0) return
      setTasks((current) => dueTasks.reduce((next, task) => markTaskReminderFired(next, task.id, reminderOccurrenceKey(task)), current))
      for (const task of dueTasks) {
        window.desktopAPI.showTaskReminder({ taskId: task.id, taskTitle: task.title, time: task.reminderTime })
      }
    }
    checkDueReminders()
    const timer = window.setInterval(checkDueReminders, TASK_REMINDER_CHECK_MS)
    return () => window.clearInterval(timer)
  }, [hasDesktopBridge, tasks])

  useEffect(() => {
    if (!hasDesktopBridge) return undefined
    document.body.classList.add('electron')
    document.documentElement.classList.add('electron-root')
    const unsubscribePanel = window.desktopAPI.onPanelState((state) => {
      setPanelOpen(state.expanded)
      setPanelDirection(state.direction)
    })
    const unsubscribeReminder = window.desktopAPI.onReminderState((state) => {
      setReminderState(state)
      setPanelDirection(state.direction)
    })
    const unsubscribeReminderOpened = window.desktopAPI.onReminderOpened(focusReminderTask)
    const cancelDrag = () => finishDrag(true, 'window-blur')
    window.addEventListener('blur', cancelDrag)
    return () => {
      document.body.classList.remove('electron')
      document.documentElement.classList.remove('electron-root')
      window.removeEventListener('blur', cancelDrag)
      unsubscribePanel()
      unsubscribeReminder()
      unsubscribeReminderOpened()
      if (dragOrigin.current) window.desktopAPI.endDrag('component-unmount')
      dragOrigin.current = null
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current)
    }
  }, [hasDesktopBridge])

  async function togglePanel() {
    if (!hasDesktopBridge) return
    const state = await window.desktopAPI.togglePanel()
    setPanelOpen(state.expanded)
    setPanelDirection(state.direction)
  }

  function startDrag(event) {
    if (!hasDesktopBridge || dragOrigin.current || event.pointerType !== 'mouse' || !event.isPrimary || event.button !== 0 || (event.buttons & 1) !== 1) return
    const startResult = window.desktopAPI.startDrag({
      pointerType: event.pointerType,
      isPrimary: event.isPrimary,
      button: event.button,
      buttons: event.buttons,
      sentAt: Date.now(),
    })
    if (!startResult?.started) return
    suppressClick.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
    dragOrigin.current = { x: event.screenX, y: event.screenY, moved: false }
    setLauncherDragging(true)
  }

  function moveDrag(event) {
    if (!hasDesktopBridge || !dragOrigin.current) return
    if ((event.buttons & 1) !== 1) {
      finishDrag(true, 'buttons-released')
      return
    }
    if (Math.hypot(event.screenX - dragOrigin.current.x, event.screenY - dragOrigin.current.y) > 4) dragOrigin.current.moved = true
    window.desktopAPI.moveDrag({ buttons: event.buttons, sentAt: Date.now() })
  }

  function finishDrag(forceSuppress = false, reason = 'pointerup') {
    if (!hasDesktopBridge || !dragOrigin.current) return
    const moved = dragOrigin.current.moved
    dragOrigin.current = null
    setLauncherDragging(false)
    window.desktopAPI.endDrag(reason)
    suppressClick.current = forceSuppress || moved
  }

  function handleLauncherClick() {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    togglePanel()
  }

  async function openReminder() {
    focusReminderTask(reminderState.reminder)
    setReminderState((current) => ({ ...current, visible: false }))
    const state = await window.desktopAPI.openReminder()
    setPanelOpen(state.expanded)
    setPanelDirection(state.direction)
  }

  function selectList(day) {
    setSelectedDay(day)
    if (day !== 'ideas') setNoteDraft(null)
    setShowCompleted(false)
    setEditingReminderId(null)
    setReminderDraft('')
    setEditingTaskId(null)
    setEditingHabitId(null)
    setEditingReviewId(null)
    setConfirmAction(null)
  }

  function switchIdeaMode(mode) {
    setIdeaMode(mode)
    setNoteDraft(null)
    setEditingTaskId(null)
    setConfirmAction(null)
  }

  function beginNewNote() {
    const now = new Date().toISOString()
    setNoteDraft({
      id: crypto.randomUUID(),
      title: '',
      noteContent: '',
      notePinned: false,
      noteCreatedAt: now,
      noteUpdatedAt: now,
      completed: false,
      bucket: NOTE_BUCKET,
    })
    setConfirmAction(null)
  }

  function editNote(note) {
    setNoteDraft({ ...note })
    setConfirmAction(null)
  }

  function updateNoteDraft(field, value) {
    if (!noteDraft) return
    const next = { ...noteDraft, [field]: value, noteUpdatedAt: new Date().toISOString() }
    setNoteDraft(next)
    if (next.noteContent.trim()) setTasks((current) => upsertNote(current, next))
  }

  function pinNote(id) {
    const updatedAt = new Date().toISOString()
    setTasks((current) => toggleNotePinned(current, id, updatedAt))
    setNoteDraft((current) => current?.id === id ? { ...current, notePinned: !current.notePinned, noteUpdatedAt: updatedAt } : current)
  }

  function deleteNote(id) {
    setTasks((current) => archiveTask(current, id))
    setNoteDraft((current) => current?.id === id ? null : current)
    setConfirmAction(null)
  }

  function noteToToday(id) {
    setTasks((current) => addNoteToToday(current, id, dateLabel(0), crypto.randomUUID()))
  }

  function noteToIdeas(id) {
    setTasks((current) => addNoteToIdeas(current, id, crypto.randomUUID()))
  }

  function focusReminderTask(reminder) {
    setSelectedDay('today')
    setShowCompleted(false)
    setEditingReminderId(null)
    if (reminder?.kind !== 'task' || !reminder.taskId) return
    setHighlightedTaskId(reminder.taskId)
    if (highlightTimer.current) window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => setHighlightedTaskId(null), 4200)
    window.setTimeout(() => {
      document.querySelector(`[data-task-id="${CSS.escape(reminder.taskId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 80)
  }

  function addTask(event) {
    event.preventDefault()
    const title = draft.trim()
    const normalizedDeadlineDate = normalizeDeadlineDate(deadlineDate)
    if (!title || (isDeadlines && !normalizedDeadlineDate) || (!isIdeas && !isDeadlines && !selectedDate)) return
    const normalizedDeadlineTime = normalizeReminderTime(deadlineTime)
    if (selectedDay === 'today' && dailyFixed && !isIdeas && !isDeadlines) {
      setTasks((current) => createDailyTaskSeries(current, title, selectedDate, crypto.randomUUID()))
      setDraft('')
      setDailyFixed(false)
      return
    }
    const nextTask = isIdeas
      ? { id: crypto.randomUUID(), title, completed: false, bucket: IDEA_BUCKET, ideaTags: [] }
      : isDeadlines
        ? { id: crypto.randomUUID(), title, completed: false, bucket: DEADLINE_BUCKET, deadlineDate: normalizedDeadlineDate, ...(normalizedDeadlineTime ? { deadlineTime: normalizedDeadlineTime } : {}) }
        : { id: crypto.randomUUID(), title, completed: false, date: selectedDate }
    setTasks((current) => [nextTask, ...current])
    setDraft('')
    setDailyFixed(false)
    if (isDeadlines) setDeadlineTime('')
  }

  function editTask(task) {
    if (deadlineUploadBusy) return
    setConfirmAction(null)
    setEditingReminderId(null)
    setReminderDraft('')
    setEditingTaskId(task.id)
    ideaImageRequest.current += 1
    setIdeaImageBusy(false)
    setIdeaImageError('')
    deadlineImageRequest.current += 1
    setDeadlineImageBusy(false)
    setDeadlineLinkDraft({ label: '', url: '' })
    setDeadlinePendingFiles([])
    setDeadlinePendingImages([])
    setDeadlineAttachmentError('')
    setTaskEditor({
      title: task.title || '',
      deadlineDate: task.bucket === DEADLINE_BUCKET ? task.deadlineDate || '' : '',
      deadlineTime: task.bucket === DEADLINE_BUCKET ? task.deadlineTime || '' : '',
      deadlineLinks: Array.isArray(task.deadlineLinks) ? task.deadlineLinks : [],
      deadlineFiles: Array.isArray(task.deadlineFiles) ? task.deadlineFiles : [],
      deadlineDescription: typeof task.deadlineDescription === 'string' ? task.deadlineDescription : '',
      deadlineImages: Array.isArray(task.deadlineImages) ? task.deadlineImages : [],
      reminderTime: task.dailyTemplateId ? task.reminderTime || '' : '',
      ideaTags: Array.isArray(task.ideaTags) ? task.ideaTags : [],
      ideaImages: Array.isArray(task.ideaImages) ? task.ideaImages : [],
      destination: task.bucket === IDEA_BUCKET ? 'ideas' : task.date === dateLabel(1) ? 'tomorrow' : 'today',
    })
  }

  function resetTaskEditor() {
    ideaImageRequest.current += 1
    setIdeaImageBusy(false)
    setIdeaImageError('')
    deadlineImageRequest.current += 1
    setDeadlineImageBusy(false)
    setConfirmAction(null)
    setEditingTaskId(null)
    setTaskEditor({ title: '', deadlineDate: '', deadlineTime: '', reminderTime: '' })
    setDeadlineLinkDraft({ label: '', url: '' })
    setDeadlinePendingFiles([])
    setDeadlinePendingImages([])
    setDeadlineAttachmentError('')
  }

  function cancelTaskEdit() {
    if (!deadlineUploadBusy) resetTaskEditor()
  }

  async function saveTaskEdit(event) {
    event.preventDefault()
    if (!editingTaskId || !taskEditor.title.trim() || deadlineUploadBusy || deadlineImageBusy) return
    const task = tasks.find((item) => item.id === editingTaskId)
    let editedDraft = taskEditor
    if (task?.bucket === DEADLINE_BUCKET && (deadlineLinkDraft.url.trim() || deadlineLinkDraft.label.trim())) {
      const url = normalizeDeadlineUrl(deadlineLinkDraft.url)
      if (!url) { setDeadlineAttachmentError('请输入有效的 http 或 https 链接'); return }
      if (!taskEditor.deadlineLinks.some((link) => link.url === url)) {
        if (taskEditor.deadlineLinks.length >= MAX_DEADLINE_LINKS) { setDeadlineAttachmentError(`每条 DDL 最多添加 ${MAX_DEADLINE_LINKS} 个链接`); return }
        editedDraft = { ...taskEditor, deadlineLinks: [...taskEditor.deadlineLinks, { id: crypto.randomUUID(), url, label: deadlineLinkDraft.label.trim() }] }
      }
    }
    if (task?.bucket === DEADLINE_BUCKET && (deadlinePendingFiles.length || deadlinePendingImages.length)) {
      if (!cloud.session?.user) { setDeadlineAttachmentError('请先登录云同步账号，再上传文件'); return }
      setDeadlineUploadBusy(true)
      setDeadlineAttachmentError('')
      const uploadedFiles = []
      const uploadedImages = []
      try {
        for (const file of deadlinePendingFiles) uploadedFiles.push(await uploadDeadlineFile(cloudClient, cloud.session.user.id, file))
        for (const image of deadlinePendingImages) uploadedImages.push(await uploadDeadlineImage(cloudClient, cloud.session.user.id, image))
        setTasks((current) => updateTaskDetails(current, editingTaskId, {
          ...editedDraft,
          deadlineFiles: [...editedDraft.deadlineFiles, ...uploadedFiles],
          deadlineImages: [...editedDraft.deadlineImages, ...uploadedImages],
        }))
        resetTaskEditor()
      } catch (error) {
        const uploadedPaths = [...uploadedFiles, ...uploadedImages].map((item) => item.path)
        if (uploadedPaths.length) await cloudClient.storage.from(DEADLINE_ATTACHMENT_BUCKET).remove(uploadedPaths).catch(() => {})
        setDeadlineAttachmentError(error instanceof Error ? error.message : '附件上传失败，请重试')
      } finally {
        setDeadlineUploadBusy(false)
      }
      return
    }
    if (task?.bucket === IDEA_BUCKET || task?.ideaImages?.length) {
      if (ideaImageBusy) return
      const used = tasks.reduce((sum, item) => sum + (item.id === editingTaskId ? 0 : (item.ideaImages || []).reduce((length, image) => length + image.length, 0)), 0)
      if (used + (taskEditor.ideaImages || []).reduce((length, image) => length + image.length, 0) > MAX_IDEA_IMAGE_DATA_LENGTH) {
        setIdeaImageError('图片已达到本机安全容量，请先移除一些图片')
        return
      }
      setTasks((current) => updateIdeaDetails(current, editingTaskId, editedDraft, dateLabel(0), dateLabel(1)))
    } else {
      setTasks((current) => updateTaskDetails(current, editingTaskId, editedDraft))
    }
    resetTaskEditor()
  }

  function addDeadlineLink() {
    const url = normalizeDeadlineUrl(deadlineLinkDraft.url)
    if (!url) { setDeadlineAttachmentError('请输入有效的 http 或 https 链接'); return }
    if (taskEditor.deadlineLinks.length >= MAX_DEADLINE_LINKS) { setDeadlineAttachmentError(`每条 DDL 最多添加 ${MAX_DEADLINE_LINKS} 个链接`); return }
    if (taskEditor.deadlineLinks.some((link) => link.url === url)) { setDeadlineAttachmentError('这个链接已经添加过了'); return }
    setTaskEditor((current) => ({ ...current, deadlineLinks: [...current.deadlineLinks, { id: crypto.randomUUID(), url, label: deadlineLinkDraft.label.trim() }] }))
    setDeadlineLinkDraft({ label: '', url: '' })
    setDeadlineAttachmentError('')
  }

  function addDeadlinePendingFiles(event) {
    const files = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    if (!files.length) return
    if (!cloud.session?.user) { setDeadlineAttachmentError('请先登录云同步账号，再上传文件'); return }
    if ((taskEditor.deadlineFiles?.length || 0) + deadlinePendingFiles.length + files.length > MAX_DEADLINE_FILES) { setDeadlineAttachmentError(`每条 DDL 最多添加 ${MAX_DEADLINE_FILES} 个文件`); return }
    try {
      files.forEach(validateDeadlineFile)
      setDeadlinePendingFiles((current) => [...current, ...files])
      setDeadlineAttachmentError('')
    } catch (error) {
      setDeadlineAttachmentError(error instanceof Error ? error.message : '文件无法添加')
    }
  }

  async function addDeadlineImages(event) {
    const files = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    if (!files.length) return
    if (!cloud.session?.user) { setDeadlineAttachmentError('请先登录云同步账号，再添加图片'); return }
    if ((taskEditor.deadlineImages?.length || 0) + deadlinePendingImages.length + files.length > MAX_DEADLINE_IMAGES) {
      setDeadlineAttachmentError(`每条 DDL 最多添加 ${MAX_DEADLINE_IMAGES} 张图片`)
      return
    }
    const request = ++deadlineImageRequest.current
    setDeadlineImageBusy(true)
    setDeadlineAttachmentError('')
    try {
      const prepared = []
      for (const file of files) {
        const dataUrl = await compressIdeaImage(file)
        prepared.push({ id: crypto.randomUUID(), name: file.name, dataUrl, blob: jpegDataUrlToBlob(dataUrl) })
      }
      if (deadlineImageRequest.current === request) setDeadlinePendingImages((current) => [...current, ...prepared])
    } catch (error) {
      if (deadlineImageRequest.current === request) setDeadlineAttachmentError(error instanceof Error ? error.message : '添加图片失败')
    } finally {
      if (deadlineImageRequest.current === request) setDeadlineImageBusy(false)
    }
  }

  async function openDeadlineFile(taskId, file) {
    if (!cloudClient || !cloud.session?.user) { setDeadlineFileError({ taskId, message: '请先登录云同步账号，再打开附件' }); return }
    setDeadlineOpeningFileId(file.id)
    setDeadlineFileError(null)
    try {
      const { data, error } = await cloudClient.storage.from(DEADLINE_ATTACHMENT_BUCKET).download(file.path)
      if (error || !data) throw error || new Error('文件为空')
      const url = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = url
      link.download = file.name
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (error) {
      setDeadlineFileError({ taskId, message: error instanceof Error ? `无法打开附件：${error.message}` : '无法打开附件' })
    } finally {
      setDeadlineOpeningFileId(null)
    }
  }

  async function addIdeaImages(event) {
    const files = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    if (!files.length) return
    const request = ++ideaImageRequest.current
    const currentImages = taskEditor.ideaImages || []
    if (currentImages.length + files.length > MAX_IDEA_IMAGES) {
      setIdeaImageError(`每条想法最多添加 ${MAX_IDEA_IMAGES} 张图片`)
      return
    }
    setIdeaImageBusy(true)
    setIdeaImageError('')
    try {
      const images = [...currentImages]
      for (const file of files) images.push(await compressIdeaImage(file))
      if (ideaImageRequest.current !== request) return
      const used = tasks.reduce((sum, task) => sum + (task.id === editingTaskId ? 0 : (task.ideaImages || []).reduce((length, image) => length + image.length, 0)), 0)
      if (used + images.reduce((length, image) => length + image.length, 0) > MAX_IDEA_IMAGE_DATA_LENGTH) throw new Error('图片已达到本机安全容量，请先移除一些图片')
      setTaskEditor((current) => ({ ...current, ideaImages: images }))
    } catch (error) {
      if (ideaImageRequest.current === request) setIdeaImageError(error instanceof Error ? error.message : '添加图片失败')
    } finally {
      if (ideaImageRequest.current === request) setIdeaImageBusy(false)
    }
  }

  function handleTaskEditKeyDown(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    cancelTaskEdit()
  }

  function deleteDailyOccurrence(id) {
    setTasks((current) => skipDailyTaskForDate(current, id))
    cancelTaskEdit()
  }

  function stopDailySeries(id) {
    setTasks((current) => stopDailyTaskSeries(current, id, dateLabel(0)))
    cancelTaskEdit()
  }

  function resetHabitForm() {
    setHabitName('')
    setHabitMinimum('')
    setHabitMinimumUnit(HABIT_MINIMUM_UNIT_MINUTES)
    setHabitDuration('45')
    setHabitWeeklyTarget('4')
    setEditingHabitId(null)
  }

  function saveHabit(event) {
    event.preventDefault()
    const title = habitName.trim()
    const minimum = formatHabitMinimum(habitMinimum, habitMinimumUnit)
    if (!title || !minimum) return
    const settings = {
      title,
      habitMinimum: minimum,
      habitDurationDays: normalizeHabitDuration(habitDuration),
      habitWeeklyTarget: normalizeHabitWeeklyTarget(habitWeeklyTarget),
    }
    setTasks((current) => editingHabitId
      ? current.map((task) => task.id === editingHabitId && task.bucket === HABIT_BUCKET ? { ...task, ...settings } : task)
      : [{ id: crypto.randomUUID(), completed: false, bucket: HABIT_BUCKET, habitState: HABIT_STATE_CANDIDATE, habitCheckIns: [], habitRestDays: [], ...settings }, ...current])
    resetHabitForm()
  }

  function editHabit(task) {
    setConfirmAction(null)
    const parsedMinimum = parseHabitMinimum(task.habitMinimum)
    setHabitName(task.title)
    setHabitMinimum(parsedMinimum.value)
    setHabitMinimumUnit(parsedMinimum.unit)
    setHabitDuration(String(normalizeHabitDuration(task.habitDurationDays)))
    setHabitWeeklyTarget(String(normalizeHabitWeeklyTarget(task.habitWeeklyTarget)))
    setEditingHabitId(task.id)
  }

  function deleteHabit(id) {
    const habit = tasks.find((task) => task.id === id && task.bucket === HABIT_BUCKET)
    if (!habit) return
    setTasks((current) => archiveTask(current, id))
    if (editingHabitId === id) resetHabitForm()
    setConfirmAction(null)
  }

  function beginHabit(id) {
    setTasks((current) => startHabitCycle(current, id, dateLabel(0)))
  }

  function checkInHabit(id) {
    setTasks((current) => recordHabitCheckIn(current, id, dateLabel(0)))
  }

  function restHabit(id) {
    setTasks((current) => recordHabitRest(current, id, dateLabel(0)))
  }

  function addHabitToToday(id) {
    setTasks((current) => moveHabitToToday(current, id, dateLabel(0)))
  }

  function endHabit(id) {
    setTasks((current) => finishHabitCycle(current, id, dateLabel(0)))
    setConfirmAction(null)
  }

  function repeatHabit(task) {
    if (activeHabit) return
    const nextHabit = {
      ...task,
      id: crypto.randomUUID(),
      completed: false,
      habitState: HABIT_STATE_ACTIVE,
      habitStartedAt: dateLabel(0),
      habitCheckIns: [],
      habitRestDays: [],
    }
    delete nextHabit.habitEndedAt
    delete nextHabit.date
    setTasks((current) => [nextHabit, ...current])
  }

  function addReview(event) {
    event.preventDefault()
    const title = reviewDraft.trim()
    if (!title) return
    setTasks((current) => [{
      id: crypto.randomUUID(),
      title,
      completed: false,
      bucket: REVIEW_BUCKET,
      reviewDate: dateLabel(0),
      reviewLastOccurredAt: dateLabel(0),
      reviewOccurrenceCount: 1,
      reviewStatus: REVIEW_STATUS_PENDING,
      reviewCategory: REVIEW_CATEGORY_OTHER,
    }, ...current])
    setReviewDraft('')
  }

  function editReview(task) {
    setConfirmAction(null)
    setFeedbackReviewId(null)
    setReviewFeedbackDraft('')
    cancelReviewFeedbackEdit()
    setEditingReviewId(task.id)
    setReviewEditor({
      title: task.title || '',
      scene: task.reviewScene || '',
      category: normalizeReviewCategory(task.reviewCategory),
      cause: task.reviewCause || '',
      action: task.reviewAction || '',
      status: normalizeReviewStatus(task.reviewStatus),
    })
  }

  function cancelReviewEdit() {
    setConfirmAction(null)
    setEditingReviewId(null)
    setReviewEditor({ title: '', scene: '', category: REVIEW_CATEGORY_OTHER, cause: '', action: '', status: REVIEW_STATUS_PENDING })
  }

  function saveReview(event) {
    event.preventDefault()
    const title = reviewEditor.title.trim()
    const action = reviewEditor.action.trim()
    if (!title || (reviewEditor.status !== REVIEW_STATUS_PENDING && !action)) return
    setTasks((current) => current.map((task) => task.id === editingReviewId && task.bucket === REVIEW_BUCKET ? {
      ...task,
      title,
      reviewScene: reviewEditor.scene.trim(),
      reviewCategory: normalizeReviewCategory(reviewEditor.category),
      reviewCause: reviewEditor.cause.trim(),
      reviewAction: action,
      reviewStatus: normalizeReviewStatus(reviewEditor.status),
    } : task))
    cancelReviewEdit()
  }

  function deleteReview(id) {
    const review = tasks.find((task) => task.id === id && task.bucket === REVIEW_BUCKET)
    if (!review) return
    setTasks((current) => archiveTask(current, id))
    if (editingReviewId === id) cancelReviewEdit()
    if (feedbackReviewId === id) cancelReviewFeedback()
    if (editingReviewFeedback?.reviewId === id) cancelReviewFeedbackEdit()
    setConfirmAction(null)
  }

  function repeatReview(id) {
    setTasks((current) => incrementReviewOccurrence(current, id, dateLabel(0)))
  }

  function beginReviewFeedback(id) {
    setConfirmAction(null)
    setEditingReviewId(null)
    cancelReviewFeedbackEdit()
    setFeedbackReviewId(id)
    setReviewFeedbackDraft('')
  }

  function cancelReviewFeedback() {
    setFeedbackReviewId(null)
    setReviewFeedbackDraft('')
  }

  function saveReviewFeedback(event) {
    event.preventDefault()
    const text = reviewFeedbackDraft.trim()
    if (!text || !feedbackReviewId) return
    const createdAt = new Date().toISOString()
    setTasks((current) => addReviewFeedback(current, feedbackReviewId, text, crypto.randomUUID(), dateLabel(0), createdAt))
    cancelReviewFeedback()
  }

  function beginReviewFeedbackEdit(reviewId, feedback) {
    setConfirmAction(null)
    setEditingReviewId(null)
    cancelReviewFeedback()
    setEditingReviewFeedback({ reviewId, feedbackId: feedback.id })
    setReviewFeedbackEditDraft(feedback.text)
  }

  function cancelReviewFeedbackEdit() {
    setEditingReviewFeedback(null)
    setReviewFeedbackEditDraft('')
  }

  function saveReviewFeedbackEdit(event) {
    event.preventDefault()
    const text = reviewFeedbackEditDraft.trim()
    if (!text || !editingReviewFeedback) return
    const { reviewId, feedbackId } = editingReviewFeedback
    setTasks((current) => updateReviewFeedback(current, reviewId, feedbackId, text))
    cancelReviewFeedbackEdit()
  }

  function reviewActionToToday(id) {
    setTasks((current) => addReviewActionToToday(current, id, dateLabel(0), crypto.randomUUID()))
  }

  function reviewActionToHabit(id) {
    setTasks((current) => addReviewActionToHabits(current, id, crypto.randomUUID()))
  }

  function completeTask(id) {
    if (sinkingId) return
    setSinkingId(id)
    window.setTimeout(() => {
      setTasks((current) => current.map((task) => {
        if (task.id === id && task.bucket === HABIT_BUCKET) return recordHabitCheckIn(current, id, dateLabel(0)).find((item) => item.id === id)
        if (task.id !== id) return task
        const { reminderTime, reminderFiredFor, ...rest } = task
        return { ...rest, completed: true }
      }))
      setSinkingId(null)
    }, 460)
  }

  function restoreTask(id) {
    setTasks((current) => {
      const target = current.find((task) => task.id === id)
      const template = target?.dailyTemplateId ? current.find((task) => task.id === target.dailyTemplateId && task.bucket === DAILY_TEMPLATE_BUCKET) : null
      return current.map((task) => {
        if (task.id !== id) return task
        const reminderTime = normalizeReminderTime(template?.reminderTime)
        return reminderTime ? { ...task, completed: false, reminderTime } : { ...task, completed: false }
      })
    })
  }

  function moveToIdeas(id) {
    setTasks((current) => current.map((task) => {
      if (task.id !== id) return task
      if (task.bucket === HABIT_BUCKET) return task
      const { date, important, reminderTime, reminderFiredFor, deadlineDate: _deadlineDate, deadlineTime: _deadlineTime, ...rest } = task
      return { ...rest, bucket: IDEA_BUCKET, ideaTags: [] }
    }))
  }

  function addDeadlineToToday(id) {
    setTasks((current) => moveDeadlineToToday(current, id, dateLabel(0)))
  }

  function toggleImportant(id) {
    if (selectedDay !== 'today') return
    setTasks((current) => toggleTaskImportance(current, id))
  }

  function updateTaskReminder(id, value) {
    if (selectedDay !== 'today') return
    setTasks((current) => setTaskReminder(current, id, value))
    setEditingReminderId(null)
    setReminderDraft('')
  }

  function toggleReminderEditor(task) {
    if (editingReminderId === task.id) {
      setEditingReminderId(null)
      setReminderDraft('')
      return
    }
    setEditingReminderId(task.id)
    setReminderDraft(task.reminderTime || '')
  }

  async function submitAuth(event) {
    event.preventDefault()
    const email = authEmail.trim()
    if (!email || authPassword.length < 6) return
    const result = authMode === 'signup'
      ? await cloud.signUp(email, authPassword)
      : await cloud.signIn(email, authPassword)
    if (!result?.error) setAuthPassword('')
  }

  function resetCloudDeletePreview() {
    setCloudDeletePreview(null)
    setCloudDeleteConfirm(false)
    setCloudDeleteError('')
  }

  async function previewCloudDelete() {
    resetCloudDeletePreview()
    if (!normalizeDeadlineDate(cloudDeleteStart) || !normalizeDeadlineDate(cloudDeleteEnd) || cloudDeleteStart > cloudDeleteEnd) {
      setCloudDeleteError('请选择有效的开始和结束日期')
      return
    }
    const result = await cloud.previewCloudDeleteRange(cloudDeleteStart, cloudDeleteEnd)
    if (result?.error) {
      setCloudDeleteError(result.error.message)
      return
    }
    setCloudDeletePreview(result)
  }

  async function confirmCloudDelete() {
    const result = await cloud.deleteCloudDateRange(cloudDeleteStart, cloudDeleteEnd)
    if (result?.error) {
      setCloudDeleteError(result.error.message)
      return
    }
    setCloudDeletePreview({ count: 0, items: [], deletedCount: result.count })
    setCloudDeleteConfirm(false)
  }

  function cloudIcon() {
    if (!cloud.configured || cloud.status === 'offline' || cloud.status === 'error') return <CloudSlash size={14} />
    if (cloud.session && cloud.status === 'synced') return <CloudCheck size={14} weight="fill" />
    return <Cloud size={14} />
  }

  const ideaEmptyLabels = {
    [IDEA_FILTER_ALL]: '还没有记录想法',
    [IDEA_TAG_GOAL]: '还没有符合当下目标的想法',
    [IDEA_TAG_INTEREST]: '还没有感兴趣的想法',
  }
  const emptyLabel = isIdeas ? ideaEmptyLabels[ideaFilter] : isDeadlines ? '还没有记录 DDL' : `${selectedDay === 'today' ? '今天' : '明天'}还没有待办`
  const today = dateLabel(0)
  const activeHabitDoneToday = activeHabit?.habitCheckIns?.includes(today) || false
  const activeHabitRestedToday = activeHabit?.habitRestDays?.includes(today) || false

  function renderTaskEditor(task, completed = false) {
    const isDeadlineTask = task.bucket === DEADLINE_BUCKET
    const isDailyTask = Boolean(task.dailyTemplateId)
    const saveDisabled = !taskEditor.title.trim() || (isDeadlineTask && !normalizeDeadlineDate(taskEditor.deadlineDate))
    if (task.bucket === IDEA_BUCKET || task.ideaImages?.length) return <>
      {completed && <span className="done-mark" aria-hidden="true">✓</span>}
      <form className="idea-edit-form" aria-label={`编辑想法：${task.title}`} onSubmit={saveTaskEdit} onKeyDown={handleTaskEditKeyDown}>
        <strong className="idea-edit-heading">编辑想法</strong>
        <label className="idea-edit-field"><span>想法内容</span><input aria-label="想法内容" value={taskEditor.title} onChange={(event) => setTaskEditor((current) => ({ ...current, title: event.target.value }))} autoFocus /></label>
        <div className="idea-edit-field"><span>分类</span><div className="idea-edit-tags">
          {[[IDEA_TAG_GOAL, '目标'], [IDEA_TAG_INTEREST, '感兴趣']].map(([tag, label]) => <button key={tag} type="button" className={taskEditor.ideaTags?.includes(tag) ? 'is-selected' : ''} aria-pressed={taskEditor.ideaTags?.includes(tag) || false} onClick={() => setTaskEditor((current) => ({ ...current, ideaTags: current.ideaTags?.includes(tag) ? current.ideaTags.filter((item) => item !== tag) : [...(current.ideaTags || []), tag] }))}>{label}</button>)}
        </div></div>
        <div className="idea-edit-field"><span>图片</span><div className="idea-edit-images">
          {taskEditor.ideaImages?.length > 0 && <div className="idea-edit-image-grid">{taskEditor.ideaImages.map((src, index) => <div className="idea-edit-image" key={`${index}-${src.length}`}><img src={src} alt={`想法图片 ${index + 1}`} /><button type="button" aria-label={`移除第 ${index + 1} 张图片`} onClick={() => { setTaskEditor((current) => ({ ...current, ideaImages: current.ideaImages.filter((_, itemIndex) => itemIndex !== index) })); setIdeaImageError('') }}>×</button></div>)}</div>}
          <label className="idea-add-image">＋ 添加图片<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple aria-label="添加想法图片" disabled={ideaImageBusy || (taskEditor.ideaImages?.length || 0) >= MAX_IDEA_IMAGES} onChange={addIdeaImages} /></label>
          <small>最多 {MAX_IDEA_IMAGES} 张，添加时自动压缩</small>
          {ideaImageBusy && <small role="status">正在处理图片…</small>}
          {ideaImageError && <small className="idea-image-error" role="alert">{ideaImageError}</small>}
        </div></div>
        <div className="idea-edit-field"><span>保存位置</span><div className="idea-destination-switch" ref={ideaDestinationRef} aria-label="保存位置" onMouseLeave={() => { if (ideaDestinationRef.current) ideaDestinationRef.current.dataset.hoverReady = 'false' }}>
          {[["ideas", "保留在想法"], ["today", "加入今天"], ["tomorrow", "加入明天"]].map(([value, label]) => <button key={value} type="button" className={taskEditor.destination === value ? 'is-selected' : ''} aria-pressed={taskEditor.destination === value} onMouseEnter={(event) => moveLens(ideaDestinationRef.current, event.currentTarget, 'hover')} onClick={() => setTaskEditor((current) => ({ ...current, destination: value }))}>{label}</button>)}
        </div></div>
        <small className="idea-destination-hint">选择“加入今天”或“加入明天”并保存后，想法将移动到对应的待办列表。</small>
        <div className="idea-edit-actions"><button type="button" onClick={cancelTaskEdit}>取消</button><button className="idea-edit-save" type="submit" disabled={!taskEditor.title.trim() || ideaImageBusy}>保存</button></div>
      </form>
    </>
    return <>
      {completed && <span className="done-mark" aria-hidden="true">✓</span>}
      <form className={`task-edit-form ${isDeadlineTask ? 'is-deadline' : ''} ${isDailyTask ? 'is-daily' : ''}`} aria-label={`编辑待办：${task.title}`} onSubmit={saveTaskEdit} onKeyDown={handleTaskEditKeyDown}>
        <input className="task-edit-title" aria-label="待办标题" value={taskEditor.title} onChange={(event) => setTaskEditor((current) => ({ ...current, title: event.target.value }))} autoFocus />
        {isDeadlineTask && <span className="task-edit-deadline-fields">
          <label><CalendarBlank size={14} aria-hidden="true" /><input type="date" aria-label="截止日期" value={taskEditor.deadlineDate} onInput={(event) => { const value = event.currentTarget.value; setTaskEditor((current) => ({ ...current, deadlineDate: value })) }} required /></label>
          <label><Clock size={14} aria-hidden="true" /><input type="time" aria-label="截止时间（可选）" value={taskEditor.deadlineTime} onInput={(event) => { const value = event.currentTarget.value; setTaskEditor((current) => ({ ...current, deadlineTime: value })) }} /></label>
        </span>}
        {isDeadlineTask && <div className="deadline-attachment-editor">
          <div className="deadline-attachment-field"><span>说明</span><div className="deadline-attachment-content">
            <textarea aria-label="DDL 说明" placeholder="补充任务说明、要求或备注" maxLength={MAX_DEADLINE_DESCRIPTION_LENGTH} value={taskEditor.deadlineDescription || ''} onChange={(event) => setTaskEditor((current) => ({ ...current, deadlineDescription: event.target.value }))} rows="4" />
          </div></div>
          <div className="deadline-attachment-field"><span>图片</span><div className="deadline-attachment-content">
            {(taskEditor.deadlineImages?.length > 0 || deadlinePendingImages.length > 0) && <div className="deadline-image-grid">
              {taskEditor.deadlineImages?.map((image, index) => <div className="deadline-edit-image" key={image.id}><DeadlineStoredImage image={image} userId={cloud.session?.user?.id} alt={`DDL 图片 ${index + 1}`} /><button type="button" aria-label={`移除图片：${image.name}`} onClick={() => setTaskEditor((current) => ({ ...current, deadlineImages: current.deadlineImages.filter((item) => item.id !== image.id) }))}>×</button></div>)}
              {deadlinePendingImages.map((image, index) => <div className="deadline-edit-image" key={image.id}><img src={image.dataUrl} alt={`待上传图片 ${index + 1}`} /><button type="button" aria-label={`取消上传图片：${image.name}`} onClick={() => setDeadlinePendingImages((current) => current.filter((item) => item.id !== image.id))}>×</button></div>)}
            </div>}
            <label className="deadline-file-add"><span aria-hidden="true">＋</span> 添加图片<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple aria-label="添加 DDL 图片" disabled={!cloud.session?.user || deadlineUploadBusy || deadlineImageBusy || (taskEditor.deadlineImages?.length || 0) + deadlinePendingImages.length >= MAX_DEADLINE_IMAGES} onChange={addDeadlineImages} /></label>
            <small>{cloud.session?.user ? `最多 ${MAX_DEADLINE_IMAGES} 张，自动压缩；保存时上传` : '登录云同步账号后可添加图片'}</small>
            {deadlineImageBusy && <small role="status">正在处理图片…</small>}
          </div></div>
          <div className="deadline-attachment-field"><span>链接</span><div className="deadline-attachment-content">
            {taskEditor.deadlineLinks?.length > 0 && <div className="deadline-attachment-list">{taskEditor.deadlineLinks.map((link) => <span className="deadline-attachment-edit-chip" key={link.id}><LinkSimple size={13} /><a href={normalizeDeadlineUrl(link.url) || '#'} target="_blank" rel="noopener noreferrer">{deadlineLinkLabel(link)}</a><button type="button" aria-label={`移除链接：${deadlineLinkLabel(link)}`} onClick={() => setTaskEditor((current) => ({ ...current, deadlineLinks: current.deadlineLinks.filter((item) => item.id !== link.id) }))}>×</button></span>)}</div>}
            <div className="deadline-link-entry"><input type="text" inputMode="url" aria-label="链接地址" placeholder="粘贴链接地址" value={deadlineLinkDraft.url} onChange={(event) => { setDeadlineLinkDraft((current) => ({ ...current, url: event.target.value })); setDeadlineAttachmentError('') }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addDeadlineLink() } }} /><input aria-label="链接名称（可选）" placeholder="名称（可选）" value={deadlineLinkDraft.label} onChange={(event) => setDeadlineLinkDraft((current) => ({ ...current, label: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addDeadlineLink() } }} /><button type="button" disabled={!deadlineLinkDraft.url.trim()} onClick={addDeadlineLink}>添加</button></div>
          </div></div>
          <div className="deadline-attachment-field"><span>文件</span><div className="deadline-attachment-content">
            {(taskEditor.deadlineFiles?.length > 0 || deadlinePendingFiles.length > 0) && <div className="deadline-attachment-list">
              {taskEditor.deadlineFiles?.map((file) => <span className="deadline-attachment-edit-chip" key={file.id}><Paperclip size={13} /><span title={file.name}>{file.name}</span><button type="button" aria-label={`移除文件：${file.name}`} onClick={() => setTaskEditor((current) => ({ ...current, deadlineFiles: current.deadlineFiles.filter((item) => item.id !== file.id) }))}>×</button></span>)}
              {deadlinePendingFiles.map((file, index) => <span className="deadline-attachment-edit-chip is-pending" key={`${file.name}-${index}`}><Paperclip size={13} /><span title={file.name}>{file.name}</span><button type="button" aria-label={`取消上传：${file.name}`} onClick={() => setDeadlinePendingFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button></span>)}
            </div>}
            <label className="deadline-file-add"><Paperclip size={14} /> 添加 Word/PDF<input type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple aria-label="添加 DDL 文件" disabled={!cloud.session?.user || deadlineUploadBusy || (taskEditor.deadlineFiles?.length || 0) + deadlinePendingFiles.length >= MAX_DEADLINE_FILES} onChange={addDeadlinePendingFiles} /></label>
            <small>{cloud.session?.user ? `每条最多 ${MAX_DEADLINE_FILES} 个文件，每个不超过 5 MB；保存时上传` : '登录云同步账号后可添加文件'}</small>
          </div></div>
          {deadlineAttachmentError && <small className="deadline-attachment-error" role="alert">{deadlineAttachmentError}</small>}
        </div>}
        {isDailyTask && <label className="daily-edit-reminder"><span>每日提醒</span><input type="time" aria-label="每日提醒时间（可选）" value={taskEditor.reminderTime} onInput={(event) => { const value = event.currentTarget.value; setTaskEditor((current) => ({ ...current, reminderTime: value })) }} /></label>}
        {isDailyTask && (confirmAction?.id === task.id ? (
          <span className="daily-edit-confirm"><span>{confirmAction.type === 'delete-daily-occurrence' ? '只删除今天，明天仍会出现？' : '停止后，明天起不再出现？'}</span><button type="button" onClick={() => setConfirmAction(null)}>取消</button><button className="is-danger" type="button" onClick={() => confirmAction.type === 'delete-daily-occurrence' ? deleteDailyOccurrence(task.id) : stopDailySeries(task.id)}>确认</button></span>
        ) : (
          <span className="daily-edit-options"><small>名称与提醒会用于之后每天</small><button type="button" onClick={() => setConfirmAction({ type: 'delete-daily-occurrence', id: task.id })}>隐藏今天</button><button className="is-danger" type="button" onClick={() => setConfirmAction({ type: 'stop-daily-series', id: task.id })}>停止每日</button></span>
        ))}
        <span className="task-edit-actions">
          <button className="task-edit-save" type="submit" disabled={saveDisabled || deadlineUploadBusy || deadlineImageBusy}>{deadlineUploadBusy ? '上传中…' : '保存'}</button>
          <button type="button" disabled={deadlineUploadBusy} onClick={cancelTaskEdit}>取消</button>
        </span>
      </form>
    </>
  }

  return (
    <main className={isDesktop ? `desktop-shell direction-${panelDirection}` : 'stage'}>
      {isDesktop && (
        <button type="button" className={`pet-launcher ${panelOpen ? 'is-active' : ''} ${reminderVisible ? 'has-reminder' : ''} ${launcherDragging ? 'is-dragging' : ''}`} aria-label={panelOpen ? '收起待办' : '展开待办'} title={panelOpen ? '收起待办' : '展开待办'} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => finishDrag(false, 'pointerup')} onPointerCancel={() => finishDrag(true, 'pointercancel')} onLostPointerCapture={() => finishDrag(true, 'lost-pointer-capture')} onClick={reminderVisible ? openReminder : handleLauncherClick}>
          <ListChecks size={32} weight="duotone" />
        </button>
      )}
      {isDesktop && reminderVisible && <button type="button" className="reminder-toast" onClick={openReminder}><span className="reminder-dot" aria-hidden="true" /><span className="reminder-copy"><strong>{reminderState.reminder?.kind === 'task' ? reminderState.reminder.taskTitle : '看看今日待办'}</strong><small>{reminderState.reminder?.kind === 'task' ? `${reminderState.reminder.time} · 点击打开` : '点击立即打开'}</small></span></button>}
      <div className={`panel-wrap ${panelOpen ? 'is-visible' : ''}`}>
        {isDesktop && <div className="glass-backdrop" aria-hidden="true" />}
        <section className={`todo-window ${isIdeas ? 'is-ideas' : ''} ${isDeadlines ? 'is-deadlines' : ''} ${isHabits ? 'is-habits' : ''} ${isReviews ? 'is-reviews' : ''}`} aria-label="毛玻璃待办清单">
          {isDesktop && <button type="button" className="window-close-button" aria-label="关闭 GlassTodo" title="关闭 GlassTodo" onClick={() => window.desktopAPI.quit()}>×</button>}
          <header className="todo-header">
            <div className="title-line"><h1>{isIdeas ? '想法' : isDeadlines ? 'DDL' : isHabits ? '习惯/计划' : isReviews ? '复盘' : '待办'}</h1><span className="active-count">{isHabits ? (activeHabit ? 1 : 0) : isReviews ? reviewCount : isNotebook ? noteTasks.length : active.length}</span></div>
            <div className="header-meta">
              {isIdeas ? <span className="mode-label">{isNotebook ? '轻量笔记本' : '随手记录'}</span> : isDeadlines ? <span className="mode-label">按截止日期排序</span> : isHabits ? <span className="mode-label">一次专注一个</span> : isReviews ? <span className="mode-label">问题变成行动</span> : <time dateTime={selectedDate}>{selectedDate}</time>}
              <span className="version-label">v7.20.0 · Sync</span>
              <button type="button" className={`cloud-status-button is-${cloud.status}`} aria-expanded={syncPanelOpen} onClick={() => setSyncPanelOpen((value) => !value)}>{cloudIcon()}<span>{cloud.session ? '已连接' : '云同步'}</span></button>
            </div>
          </header>

          {syncPanelOpen && (
            <section className="cloud-panel" aria-label="云同步设置">
              <div className="cloud-panel-heading">
                <span className={`cloud-mark is-${cloud.status}`}>{cloudIcon()}</span>
                <span><strong>{cloud.session ? '同账号自动同步' : '连接云同步'}</strong><small>{cloud.message}</small></span>
              </div>
              {!cloud.configured ? (
                <p className="cloud-config-hint">当前安装包还没有连接云端项目。配置后，本机数据会先备份，再与云端逐条合并。</p>
              ) : cloud.session ? (
                <>
                  <div className="cloud-account-row">
                    <span><small>当前账号</small><strong>{cloud.session.user.email}</strong></span>
                    <button type="button" disabled={cloud.status === 'syncing'} onClick={() => cloud.syncNow()}><ArrowClockwise size={14} />立即同步</button>
                    <button type="button" className="cloud-signout" aria-label="退出云同步账号" title="退出账号" onClick={cloud.signOut}><SignOut size={14} /></button>
                  </div>
                  <div className="cloud-recovery-row">
                    <small>云端保护已开启：本机新增和编辑会上传；本机文件丢失不会删除云端数据。</small>
                  </div>
                  <div className="cloud-advanced">
                    <button className="cloud-advanced-toggle" type="button" aria-expanded={cloudAdvancedOpen} onClick={() => { setCloudAdvancedOpen((value) => !value); resetCloudDeletePreview() }}>
                      <span>高级选项</span><CaretDown size={13} weight="bold" />
                    </button>
                    {cloudAdvancedOpen && <div className="cloud-delete-panel">
                      <span><strong>按任务日期删除云端数据</strong><small>无日期的想法、笔记、习惯和复盘不会被批量删除。执行前会自动备份本机数据。</small></span>
                      <div className="cloud-delete-dates">
                        <label><span>开始</span><input type="date" aria-label="云端删除开始日期" value={cloudDeleteStart} onChange={(event) => { setCloudDeleteStart(event.target.value); resetCloudDeletePreview() }} /></label>
                        <label><span>结束</span><input type="date" aria-label="云端删除结束日期" value={cloudDeleteEnd} onChange={(event) => { setCloudDeleteEnd(event.target.value); resetCloudDeletePreview() }} /></label>
                        <button type="button" disabled={cloud.status === 'syncing'} onClick={previewCloudDelete}>检查范围</button>
                      </div>
                      {cloudDeleteError && <p className="cloud-delete-error">{cloudDeleteError}</p>}
                      {cloudDeletePreview && <div className="cloud-delete-preview">
                        {cloudDeletePreview.deletedCount ? <strong>已删除 {cloudDeletePreview.deletedCount} 条云端任务</strong> : <strong>将删除 {cloudDeletePreview.count} 条云端任务</strong>}
                        {cloudDeletePreview.items?.length > 0 && <ul>{cloudDeletePreview.items.map((item) => <li key={item.id}><span>{item.date}</span>{item.title}</li>)}</ul>}
                        {cloudDeletePreview.count === 0 && !cloudDeletePreview.deletedCount && <small>这个日期范围没有可删除的任务。</small>}
                        {cloudDeletePreview.count > 0 && (cloudDeleteConfirm ? <div className="cloud-delete-confirm"><span>确认后会清空这些任务的云端正文，并同步移除其他设备中的对应任务。</span><span><button type="button" onClick={() => setCloudDeleteConfirm(false)}>取消</button><button className="is-danger" type="button" disabled={cloud.status === 'syncing'} onClick={confirmCloudDelete}>确认永久删除</button></span></div> : <button className="cloud-delete-start" type="button" onClick={() => setCloudDeleteConfirm(true)}>继续删除</button>)}
                      </div>}
                    </div>}
                  </div>
                </>
              ) : (
                <form className="cloud-auth-form" onSubmit={submitAuth}>
                  <input type="email" autoComplete="email" aria-label="邮箱" placeholder="邮箱" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} />
                  <input type="password" minLength="6" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} aria-label="密码" placeholder="密码（至少 6 位）" value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} />
                  <button type="submit" disabled={!authEmail.trim() || authPassword.length < 6 || cloud.status === 'syncing'}>{authMode === 'signup' ? '创建账号' : '登录'}</button>
                  <button type="button" className="cloud-mode-switch" onClick={() => setAuthMode((mode) => mode === 'signup' ? 'signin' : 'signup')}>{authMode === 'signup' ? '已有账号，去登录' : '第一次使用，创建账号'}</button>
                </form>
              )}
            </section>
          )}

          <nav className="day-switcher" ref={daySwitcherRef} aria-label="待办列表" onMouseLeave={() => { if (daySwitcherRef.current) daySwitcherRef.current.dataset.hoverReady = 'false' }}>
            <button type="button" className={selectedDay === 'today' ? 'is-selected' : ''} aria-pressed={selectedDay === 'today'} onMouseEnter={(event) => moveDayLens(event.currentTarget, 'hover')} onClick={() => selectList('today')}>今天</button>
            <button type="button" className={selectedDay === 'tomorrow' ? 'is-selected' : ''} aria-pressed={selectedDay === 'tomorrow'} onMouseEnter={(event) => moveDayLens(event.currentTarget, 'hover')} onClick={() => selectList('tomorrow')}>明天</button>
            <button type="button" className={isIdeas ? 'is-selected' : ''} aria-pressed={isIdeas} onMouseEnter={(event) => moveDayLens(event.currentTarget, 'hover')} onClick={() => selectList('ideas')}>想法</button>
            <button type="button" className={isDeadlines ? 'is-selected' : ''} aria-pressed={isDeadlines} onMouseEnter={(event) => moveDayLens(event.currentTarget, 'hover')} onClick={() => selectList('deadlines')}>DDL</button>
            <button type="button" className={`habit-tab ${isHabits ? 'is-selected' : ''}`} aria-pressed={isHabits} onMouseEnter={(event) => moveDayLens(event.currentTarget, 'hover')} onClick={() => selectList('habits')}>习惯/计划</button>
            <button type="button" className={isReviews ? 'is-selected' : ''} aria-pressed={isReviews} onMouseEnter={(event) => moveDayLens(event.currentTarget, 'hover')} onClick={() => selectList('reviews')}>复盘</button>
          </nav>

          {isIdeas && (
            <>
              <nav className="idea-mode-switch" ref={ideaModeSwitcherRef} aria-label="想法内容类型" onMouseLeave={() => { if (ideaModeSwitcherRef.current) ideaModeSwitcherRef.current.dataset.hoverReady = 'false' }}>
                <button type="button" className={ideaMode === 'ideas' ? 'is-selected' : ''} aria-pressed={ideaMode === 'ideas'} onMouseEnter={(event) => moveLens(ideaModeSwitcherRef.current, event.currentTarget, 'hover')} onClick={() => switchIdeaMode('ideas')}>想法</button>
                <button type="button" className={ideaMode === 'notes' ? 'is-selected' : ''} aria-pressed={ideaMode === 'notes'} onMouseEnter={(event) => moveLens(ideaModeSwitcherRef.current, event.currentTarget, 'hover')} onClick={() => switchIdeaMode('notes')}>笔记</button>
              </nav>
              {!isNotebook && <nav className="idea-filter" aria-label="想法分类">
                <button type="button" className={ideaFilter === IDEA_FILTER_ALL ? 'is-selected' : ''} aria-pressed={ideaFilter === IDEA_FILTER_ALL} onClick={() => setIdeaFilter(IDEA_FILTER_ALL)}>全部</button>
                <button type="button" className={ideaFilter === IDEA_TAG_GOAL ? 'is-selected' : ''} aria-pressed={ideaFilter === IDEA_TAG_GOAL} onClick={() => setIdeaFilter(IDEA_TAG_GOAL)}>符合当下目标</button>
                <button type="button" className={ideaFilter === IDEA_TAG_INTEREST ? 'is-selected' : ''} aria-pressed={ideaFilter === IDEA_TAG_INTEREST} onClick={() => setIdeaFilter(IDEA_TAG_INTEREST)}>感兴趣</button>
              </nav>}
            </>
          )}

          {isHabits && (
            <div className="habit-dashboard">
              {activeHabit ? (
                <section className="habit-focus-card" aria-label={`当前专注的习惯/计划：${activeHabit.title}`}>
                  <div className="habit-focus-top">
                    <span className="habit-focus-icon"><Target size={22} weight="duotone" /></span>
                    <span className="habit-focus-copy"><small>当前专注</small><strong>{activeHabit.title}</strong><span>{habitMinimumLabel(activeHabit.habitMinimum)}</span></span>
                    <button className="habit-icon-button" type="button" aria-label={`编辑习惯/计划：${activeHabit.title}`} title="编辑" onClick={() => editHabit(activeHabit)}><PencilSimple size={15} /></button>
                  </div>
                  <div className="habit-cycle-row"><span>第 {activeHabitProgress.cycleDay} / {activeHabitProgress.durationDays} 天</span><span>至 {activeHabitProgress.endDate}</span></div>
                  <div className="habit-progress-track" aria-label={`周期进度 ${activeHabitProgress.progressPercent}%`}><span style={{ width: `${activeHabitProgress.progressPercent}%` }} /></div>
                  <div className="habit-week-card">
                    <span><small>本周节奏</small><strong>{activeHabitProgress.weeklyCount} / {activeHabitProgress.weeklyTarget} 次</strong></span>
                    <span className="habit-week-steps" aria-hidden="true">{Array.from({ length: activeHabitProgress.weeklyTarget }, (_, index) => <i className={index < activeHabitProgress.weeklyCount ? 'is-filled' : ''} key={index} />)}</span>
                    <small>累计 {activeHabitProgress.totalCount} 次</small>
                  </div>
                  <div className="habit-primary-actions">
                    <button className="habit-checkin-button" type="button" disabled={activeHabitDoneToday} onClick={() => checkInHabit(activeHabit.id)}><CheckCircle size={18} weight={activeHabitDoneToday ? 'fill' : 'bold'} />{activeHabitDoneToday ? '今天已完成' : '完成一次'}</button>
                    <button type="button" disabled={activeHabit.date === today || activeHabitDoneToday} onClick={() => addHabitToToday(activeHabit.id)}>{activeHabit.date === today ? '已在今天' : '加入今天'}</button>
                    <button type="button" className={activeHabitRestedToday ? 'is-rested' : ''} disabled={activeHabitDoneToday || activeHabitRestedToday} onClick={() => restHabit(activeHabit.id)}><Coffee size={16} />{activeHabitRestedToday ? '今天休息' : '今日休息'}</button>
                  </div>
                  {confirmAction?.type === 'end-habit' && confirmAction.id === activeHabit.id ? <div className="inline-confirm habit-end-confirm"><span>确定结束当前周期？记录会保留。</span><button type="button" onClick={() => setConfirmAction(null)}>取消</button><button className="is-danger" type="button" onClick={() => endHabit(activeHabit.id)}>结束</button></div> : <button className="habit-end-button" type="button" onClick={() => setConfirmAction({ type: 'end-habit', id: activeHabit.id })}>结束本周期</button>}
                </section>
              ) : (
                <section className="habit-empty-focus"><Target size={25} weight="duotone" /><span><strong>还没有正在执行的习惯/计划</strong><small>从候选习惯/计划中选择一个，开始阶段性专注。</small></span></section>
              )}

              <form className="habit-form" onSubmit={saveHabit}>
                <div className="habit-form-heading"><strong>{editingHabitId ? '编辑习惯/计划' : '添加候选习惯/计划'}</strong>{editingHabitId && <button type="button" onClick={resetHabitForm}>取消</button>}</div>
                <input aria-label="习惯/计划名称" value={habitName} onChange={(event) => setHabitName(event.target.value)} placeholder="例如：阅读或完成作品集" />
                <div className="habit-minimum-row">
                  <input type={habitMinimumUnit === HABIT_MINIMUM_UNIT_CUSTOM ? 'text' : 'number'} min={habitMinimumUnit === HABIT_MINIMUM_UNIT_CUSTOM ? undefined : '0.1'} step={habitMinimumUnit === HABIT_MINIMUM_UNIT_CUSTOM ? undefined : '0.1'} aria-label="习惯/计划最低完成标准" value={habitMinimum} onChange={(event) => setHabitMinimum(event.target.value)} placeholder={habitMinimumUnit === HABIT_MINIMUM_UNIT_CUSTOM ? '例如：完成一章' : '例如：25'} />
                  <label><span>单位</span><GlassSelect label="选择最低完成标准单位" value={habitMinimumUnit} onChange={setHabitMinimumUnit} options={[[HABIT_MINIMUM_UNIT_MINUTES, '分钟'], [HABIT_MINIMUM_UNIT_HOURS, '小时'], [HABIT_MINIMUM_UNIT_CUSTOM, '自定义']]} /></label>
                </div>
                <div className="habit-form-options">
                  <label><span>执行周期</span><GlassSelect label="选择习惯/计划执行周期" value={habitDuration} onChange={(value) => setHabitDuration(String(value))} options={[['30', '30 天'], ['45', '45 天'], ['60', '60 天']]} /></label>
                  <label><span>每周目标</span><GlassSelect label="选择每周目标次数" value={habitWeeklyTarget} onChange={(value) => setHabitWeeklyTarget(String(value))} options={Array.from({ length: 7 }, (_, index) => [String(index + 1), `${index + 1} 次`])} /></label>
                  <button type="submit" disabled={!habitName.trim() || !formatHabitMinimum(habitMinimum, habitMinimumUnit)}>{editingHabitId ? '保存' : '添加'}</button>
                </div>
              </form>

              <section className="habit-pool">
                <div className="habit-section-title"><strong>候选习惯/计划</strong><span>{candidateHabits.length}</span></div>
                {candidateHabits.length === 0 ? <p className="habit-list-empty">先记下一个想坚持的习惯/计划</p> : candidateHabits.map((habit) => (
                  <div className="habit-pool-row" key={habit.id}>
                    <span><strong>{habit.title}</strong><small>{habit.habitDurationDays} 天 · 每周 {habit.habitWeeklyTarget} 次 · {habitMinimumLabel(habit.habitMinimum)}</small></span>
                    {confirmAction?.type === 'delete-habit' && confirmAction.id === habit.id ? <span className="inline-confirm is-compact"><span>确定归档？</span><button type="button" onClick={() => setConfirmAction(null)}>取消</button><button className="is-danger" type="button" onClick={() => deleteHabit(habit.id)}>归档</button></span> : <span className="habit-pool-actions">
                      <button className="habit-start-button" type="button" disabled={Boolean(activeHabit)} title={activeHabit ? '请先结束当前周期' : '开始执行'} onClick={() => beginHabit(habit.id)}><Play size={14} weight="fill" />开始</button>
                      <button className="habit-icon-button" type="button" aria-label={`编辑习惯/计划：${habit.title}`} onClick={() => editHabit(habit)}><PencilSimple size={15} /></button>
                      <button className="habit-icon-button is-danger" type="button" aria-label={`归档习惯/计划：${habit.title}`} onClick={() => setConfirmAction({ type: 'delete-habit', id: habit.id })}><Trash size={15} /></button>
                    </span>}
                  </div>
                ))}
              </section>

              {finishedHabits.length > 0 && <section className="habit-finished">
                <div className="habit-section-title"><strong>已结束</strong><span>{finishedHabits.length}</span></div>
                {finishedHabits.map((habit) => <div className="habit-finished-row" key={habit.id}><span><strong>{habit.title}</strong><small>累计 {habit.habitCheckIns?.length || 0} 次 · {habit.habitEndedAt}</small></span><button type="button" disabled={Boolean(activeHabit)} onClick={() => repeatHabit(habit)}>再来一轮</button></div>)}
              </section>}
            </div>
          )}

          {isReviews && (
            <div className="review-dashboard">
              <form className="review-quick-add" onSubmit={addReview}>
                <WarningCircle size={19} weight="duotone" aria-hidden="true" />
                <input aria-label="快速记录问题" value={reviewDraft} onChange={(event) => setReviewDraft(event.target.value)} placeholder="今天遇到了什么问题？" />
                <button type="submit" disabled={!reviewDraft.trim()}>记录</button>
              </form>

              <nav className="review-filter" aria-label="复盘状态筛选">
                <button type="button" className={reviewFilter === REVIEW_FILTER_ALL ? 'is-selected' : ''} onClick={() => setReviewFilter(REVIEW_FILTER_ALL)}>全部</button>
                {REVIEW_STATUSES.map(([value, label]) => <button type="button" className={reviewFilter === value ? 'is-selected' : ''} key={value} onClick={() => setReviewFilter(value)}>{label}</button>)}
              </nav>

              <div className="review-list" aria-live="polite">
                {reviewItems.length === 0 && <p className="review-empty">这个分类里还没有复盘记录</p>}
                {reviewItems.map((review) => {
                  const linkedToday = tasks.some((task) => task.sourceReviewId === review.id && task.date === today && !task.completed)
                  const linkedHabit = tasks.some((task) => task.sourceReviewId === review.id && task.bucket === HABIT_BUCKET)
                  const isEditing = editingReviewId === review.id
                  const isFeedbacking = feedbackReviewId === review.id
                  const feedbacks = reviewFeedbacks(review)
                  const reviewStatus = normalizeReviewStatus(review.reviewStatus)
                  return <article className={`review-card is-${reviewStatus}`} key={review.id}>
                    <div className="review-card-header">
                      <span className={`review-card-icon ${reviewStatus === REVIEW_STATUS_IMPROVED ? 'is-improved' : ''}`}>{reviewStatus === REVIEW_STATUS_IMPROVED ? <CheckCircle size={18} weight="fill" /> : <WarningCircle size={18} weight="duotone" />}</span>
                      <span className="review-card-title"><strong>{review.title}</strong><small>{reviewCategoryLabel(review.reviewCategory)} · {review.reviewLastOccurredAt || review.reviewDate}</small></span>
                      <span className={`review-status is-${reviewStatus}`}>{reviewStatusLabel(review.reviewStatus)}</span>
                    </div>
                    <div className="review-meta-row"><span>发生 {Math.max(1, Number(review.reviewOccurrenceCount) || 1)} 次</span>{review.reviewScene && <span>{review.reviewScene}</span>}</div>

                    {isEditing ? (
                      <form className="review-editor" onSubmit={saveReview}>
                        <input aria-label="编辑问题标题" value={reviewEditor.title} onChange={(event) => setReviewEditor((current) => ({ ...current, title: event.target.value }))} placeholder="发生了什么？" />
                        <textarea aria-label="问题发生场景" value={reviewEditor.scene} onChange={(event) => setReviewEditor((current) => ({ ...current, scene: event.target.value }))} placeholder="当时的具体场景（可选）" rows="2" />
                        <div className="review-editor-selects">
                          <label><span>主要原因</span><GlassSelect label="选择问题原因分类" value={reviewEditor.category} onChange={(value) => setReviewEditor((current) => ({ ...current, category: value }))} options={REVIEW_CATEGORIES} /></label>
                          <label><span>当前状态</span><GlassSelect label="选择复盘状态" value={reviewEditor.status} onChange={(value) => setReviewEditor((current) => ({ ...current, status: value }))} options={REVIEW_STATUSES} /></label>
                        </div>
                        <textarea aria-label="问题根本原因" value={reviewEditor.cause} onChange={(event) => setReviewEditor((current) => ({ ...current, cause: event.target.value }))} placeholder="为什么会发生？" rows="2" />
                        <textarea aria-label="下次改进行动" value={reviewEditor.action} onChange={(event) => setReviewEditor((current) => ({ ...current, action: event.target.value }))} placeholder="下次怎么做？写成一条可执行行动" rows="2" />
                        {reviewEditor.status !== REVIEW_STATUS_PENDING && !reviewEditor.action.trim() && <small className="review-editor-hint">进入待验证或已改善前，需要填写下次行动。</small>}
                        {confirmAction?.type === 'delete-review' && confirmAction.id === review.id ? <div className="inline-confirm review-delete-confirm"><span>确定归档这条复盘吗？</span><button type="button" onClick={() => setConfirmAction(null)}>取消</button><button className="is-danger" type="button" onClick={() => deleteReview(review.id)}>归档</button></div> : <div className="review-editor-actions"><button type="button" className="is-danger" onClick={() => setConfirmAction({ type: 'delete-review', id: review.id })}>归档</button><span /><button type="button" onClick={cancelReviewEdit}>取消</button><button className="is-primary" type="submit" disabled={!reviewEditor.title.trim() || (reviewEditor.status !== REVIEW_STATUS_PENDING && !reviewEditor.action.trim())}>保存</button></div>}
                      </form>
                    ) : (
                      <>
                        {(review.reviewCause || review.reviewAction) && <div className="review-insight">
                          {review.reviewCause && <span><small>原因</small><p>{review.reviewCause}</p></span>}
                          {review.reviewAction && <span><small>下次行动</small><p>{review.reviewAction}</p></span>}
                        </div>}
                        {isFeedbacking && <form className="review-feedback-form" onSubmit={saveReviewFeedback}>
                          <input aria-label={`输入回评：${review.title}`} value={reviewFeedbackDraft} onChange={(event) => setReviewFeedbackDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelReviewFeedback() } else if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} placeholder="写下采取行动后的改变，回车确认" autoFocus />
                          <button className="is-primary" type="submit" disabled={!reviewFeedbackDraft.trim()}>确认</button>
                          <button type="button" onClick={cancelReviewFeedback}>取消</button>
                        </form>}
                        {feedbacks.length > 0 && <div className="review-feedback-list" aria-label={`${review.title}的回评记录`}>
                          {feedbacks.map((feedback) => {
                            const isFeedbackEditing = editingReviewFeedback?.reviewId === review.id && editingReviewFeedback.feedbackId === feedback.id
                            return <div className="review-feedback-item" key={feedback.id}>
                              {isFeedbackEditing ? <form className="review-feedback-edit-form" onSubmit={saveReviewFeedbackEdit}>
                                <time dateTime={feedback.createdDate}>{feedback.createdDate}</time>
                                <input aria-label={`编辑回评：${feedback.text}`} value={reviewFeedbackEditDraft} onChange={(event) => setReviewFeedbackEditDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelReviewFeedbackEdit() } else if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} autoFocus />
                                <button className="is-primary" type="submit" disabled={!reviewFeedbackEditDraft.trim()}>保存</button>
                                <button type="button" onClick={cancelReviewFeedbackEdit}>取消</button>
                              </form> : <>
                                <time dateTime={feedback.createdDate}>{feedback.createdDate}</time>
                                <p>{feedback.text}</p>
                                <button className="review-feedback-edit-button" type="button" aria-label={`编辑回评：${feedback.text}`} onClick={() => beginReviewFeedbackEdit(review.id, feedback)}><PencilSimple size={15} /></button>
                              </>}
                            </div>
                          })}
                        </div>}
                        <div className="review-card-actions">
                          <button type="button" onClick={() => repeatReview(review.id)}>再次发生 +1</button>
                          <button type="button" onClick={() => editReview(review)}><PencilSimple size={15} />复盘</button>
                          <button type="button" disabled={isFeedbacking} onClick={() => beginReviewFeedback(review.id)}>{isFeedbacking ? '正在回评' : '回评'}</button>
                          {review.reviewAction && <>
                            <button type="button" disabled={linkedToday} onClick={() => reviewActionToToday(review.id)}>{linkedToday ? '已加入今天' : '加入今天'}</button>
                            <button type="button" disabled={linkedHabit} onClick={() => reviewActionToHabit(review.id)}>{linkedHabit ? '已转习惯/计划' : '转为习惯/计划'}<ArrowRight size={13} /></button>
                          </>}
                        </div>
                      </>
                    )}
                  </article>
                })}
              </div>
            </div>
          )}

          {isNotebook && (
            <div className="note-dashboard">
              <div className="note-toolbar">
                <label className="note-search">
                  <MagnifyingGlass size={16} aria-hidden="true" />
                  <input aria-label="搜索笔记" value={noteQuery} onChange={(event) => setNoteQuery(event.target.value)} placeholder="搜索标题或正文" />
                </label>
                <button className="note-new-button" type="button" onClick={beginNewNote}><NotePencil size={16} weight="bold" />新建笔记</button>
              </div>

              {noteDraft ? (
                <section className="note-editor" aria-label="笔记编辑器">
                  <div className="note-editor-top">
                    <span>{noteDraft.noteContent.trim() ? '正在自动保存' : '输入正文后自动保存'}</span>
                    <span className="note-editor-actions">
                      <button type="button" className={noteDraft.notePinned ? 'is-pinned' : ''} aria-label={noteDraft.notePinned ? '取消置顶笔记' : '置顶笔记'} title={noteDraft.notePinned ? '取消置顶' : '置顶'} onClick={() => pinNote(noteDraft.id)}><PushPin size={14} weight={noteDraft.notePinned ? 'fill' : 'regular'} /></button>
                      <button type="button" onClick={() => setNoteDraft(null)}>完成</button>
                    </span>
                  </div>
                  <input className="note-title-input" aria-label="笔记标题（可选）" value={noteDraft.title || ''} onChange={(event) => updateNoteDraft('title', event.target.value)} placeholder="标题（可选）" />
                  <textarea aria-label="笔记正文" value={noteDraft.noteContent || ''} onChange={(event) => updateNoteDraft('noteContent', event.target.value)} placeholder="把杂七杂八的想法先记下来……" rows="9" autoFocus />
                  <small className="note-save-status">{noteDraft.noteContent.trim() ? `已自动保存 · ${formatNoteTime(noteDraft.noteUpdatedAt)}` : '正文为空时不会创建空白笔记'}</small>
                </section>
              ) : (
                <div className="note-list" aria-live="polite">
                  {noteItems.length === 0 && <p className="note-empty">{noteQuery.trim() ? '没有找到相关笔记' : '还没有笔记，先把脑海里的内容记下来'}</p>}
                  {noteItems.map((note) => {
                    const linkedIdea = tasks.some((task) => task.sourceNoteId === note.id && task.bucket === IDEA_BUCKET)
                    const linkedToday = tasks.some((task) => task.sourceNoteId === note.id && task.date === today && !task.completed)
                    return <article className={`note-card ${note.notePinned ? 'is-pinned' : ''}`} key={note.id}>
                      <button className="note-open-button" type="button" onClick={() => editNote(note)}>
                        <span className="note-card-heading"><strong>{noteDisplayTitle(note)}</strong>{note.notePinned && <PushPin size={14} weight="fill" aria-label="已置顶" />}</span>
                        <span className="note-card-excerpt">{note.noteContent}</span>
                        <small>{formatNoteTime(note.noteUpdatedAt || note.noteCreatedAt)}</small>
                      </button>
                      {confirmAction?.type === 'delete-note' && confirmAction.id === note.id ? (
                        <div className="inline-confirm note-delete-confirm"><span>确定归档这条笔记？</span><button type="button" onClick={() => setConfirmAction(null)}>取消</button><button className="is-danger" type="button" onClick={() => deleteNote(note.id)}>归档</button></div>
                      ) : (
                        <div className="note-card-actions">
                          <button type="button" className={note.notePinned ? 'is-pinned' : ''} onClick={() => pinNote(note.id)}><PushPin size={14} weight={note.notePinned ? 'fill' : 'regular'} />{note.notePinned ? '取消置顶' : '置顶'}</button>
                          <button type="button" disabled={linkedIdea} onClick={() => noteToIdeas(note.id)}>{linkedIdea ? '已转想法' : '转为想法'}</button>
                          <button type="button" disabled={linkedToday} onClick={() => noteToToday(note.id)}>{linkedToday ? '已加入今天' : '加入今天'}</button>
                          <button className="is-danger" type="button" aria-label={`归档笔记：${noteDisplayTitle(note)}`} onClick={() => setConfirmAction({ type: 'delete-note', id: note.id })}><Trash size={15} /></button>
                        </div>
                      )}
                    </article>
                  })}
                </div>
              )}
            </div>
          )}

          {!isHabits && !isReviews && !isNotebook && <>
          <form className={isDeadlines ? 'deadline-add' : 'quick-add'} onSubmit={addTask}>
            <input className="task-draft-input" aria-label={isIdeas ? '输入新的想法' : isDeadlines ? '输入新的 DDL' : `输入${selectedDay === 'today' ? '今天' : '明天'}的新任务`} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={isIdeas ? '记下突然想到的事，回车添加' : isDeadlines ? '输入有截止日期的事项' : `输入${selectedDay === 'today' ? '今天' : '明天'}的任务，回车添加`} autoFocus={!isDesktop} />
            {selectedDay === 'today' && !isIdeas && !isDeadlines && <button className={`daily-add-toggle ${dailyFixed ? 'is-active' : ''}`} type="button" aria-pressed={dailyFixed} onClick={() => setDailyFixed((value) => !value)}><span aria-hidden="true">↻</span>每日</button>}
            {isDeadlines && <span className="deadline-add-controls">
              <label><CalendarBlank size={15} aria-hidden="true" /><input type="date" aria-label="选择截止日期" value={deadlineDate} onChange={(event) => setDeadlineDate(event.target.value)} required /></label>
              <label><Clock size={15} aria-hidden="true" /><input type="time" aria-label="选择截止时间（可选）" value={deadlineTime} onInput={(event) => setDeadlineTime(event.currentTarget.value)} /></label>
              <button type="submit" disabled={!draft.trim() || !normalizeDeadlineDate(deadlineDate)}>添加</button>
            </span>}
          </form>

          <div className="task-list" aria-live="polite">
            {active.length === 0 && <p className="empty">{emptyLabel}</p>}
            {active.map((task) => (
              <div className={`task-row ${task.ideaImages?.length || task.deadlineImages?.length ? 'has-images' : ''} ${editingTaskId === task.id && (task.bucket === IDEA_BUCKET || task.ideaImages?.length) ? 'is-editing-idea' : ''} ${selectedDay === 'today' && task.important ? 'is-important' : ''} ${selectedDay === 'today' && task.carryoverCount ? 'is-carried-over' : ''} ${highlightedTaskId === task.id ? 'is-reminder-highlighted' : ''} ${sinkingId === task.id ? 'is-sinking' : ''}`} data-task-id={task.id} key={task.id}>
                {editingTaskId === task.id ? renderTaskEditor(task) : <>
                <button className="check-button" type="button" aria-label={`完成任务：${task.title}`} onClick={() => completeTask(task.id)} />
                <span className="task-copy">
                  <span className="task-title">{task.title}</span>
                  {selectedDay === 'today' && task.carryoverCount && <span className="task-carryover-label"><ArrowRight size={13} weight="bold" />{carryoverLabel(task)}</span>}
                  {selectedDay === 'today' && task.dailyTemplateId && <span className="task-daily-label"><span aria-hidden="true">↻</span>每日固定</span>}
                  {isDeadlines && (() => { const status = deadlineStatus(task); return <span className="deadline-meta"><span className="deadline-date"><CalendarBlank size={13} weight="fill" />{task.deadlineDate}{task.deadlineTime ? ` · ${task.deadlineTime}` : ''}</span><span className={`deadline-status is-${status.key}`}>{status.label}</span></span> })()}
                  {task.bucket === DEADLINE_BUCKET && task.deadlineDescription && <span className="deadline-card-description">{task.deadlineDescription}</span>}
                  {task.bucket === DEADLINE_BUCKET && (task.deadlineLinks?.length > 0 || task.deadlineFiles?.length > 0) && <span className="deadline-card-attachments" aria-label="DDL 附件">
                    {task.deadlineLinks?.map((link) => normalizeDeadlineUrl(link.url) && <a href={normalizeDeadlineUrl(link.url)} target="_blank" rel="noopener noreferrer" key={link.id} title={link.url}><LinkSimple size={13} />{deadlineLinkLabel(link)}</a>)}
                    {task.deadlineFiles?.map((file) => <button type="button" key={file.id} disabled={deadlineOpeningFileId === file.id} onClick={() => openDeadlineFile(task.id, file)} title={file.name}><Paperclip size={13} />{deadlineOpeningFileId === file.id ? '下载中…' : file.name}</button>)}
                  </span>}
                  {task.bucket === DEADLINE_BUCKET && deadlineFileError?.taskId === task.id && <small className="deadline-file-error" role="alert">{deadlineFileError.message}</small>}
                  {selectedDay === 'today' && task.bucket === HABIT_BUCKET && <span className="task-habit-label"><Target size={13} weight="fill" />习惯/计划 · {habitMinimumLabel(task.habitMinimum)}</span>}
                  {selectedDay === 'today' && task.reminderTime && <span className="task-reminder-label"><Clock size={13} weight="fill" />今天 {task.reminderTime}</span>}
                  {isIdeas && task.ideaTags?.length > 0 && (
                    <span className="idea-tags" aria-label="想法标签">
                      {task.ideaTags.includes(IDEA_TAG_GOAL) && <span>目标</span>}
                      {task.ideaTags.includes(IDEA_TAG_INTEREST) && <span>感兴趣</span>}
                    </span>
                  )}
                </span>
                {isIdeas ? (
                  <span className="idea-schedule-actions">
                    <button className="task-edit-button" type="button" aria-label={`编辑待办：${task.title}`} title="编辑" onClick={() => editTask(task)}><PencilSimple size={15} /></button>
                  </span>
                ) : isDeadlines ? (
                  <span className="deadline-actions">
                    <button type="button" disabled={task.date === dateLabel(0)} onClick={() => addDeadlineToToday(task.id)}>{task.date === dateLabel(0) ? '已在今天' : '加入今天'}</button>
                    <button className="task-edit-button" type="button" aria-label={`编辑待办：${task.title}`} title="编辑" onClick={() => editTask(task)}><PencilSimple size={15} /></button>
                  </span>
                ) : (
                  <span className="task-row-actions">
                    {selectedDay === 'today' && (
                      <>
                        <button className={`reminder-button ${task.reminderTime ? 'is-active' : ''}`} type="button" aria-label={task.reminderTime ? `修改提醒时间：${task.title}，当前${task.reminderTime}` : `设置提醒时间：${task.title}`} aria-expanded={editingReminderId === task.id} title={task.reminderTime ? `提醒时间 ${task.reminderTime}` : '设置提醒时间'} onClick={() => toggleReminderEditor(task)}>
                          <Clock size={17} weight={task.reminderTime ? 'fill' : 'regular'} />
                        </button>
                        {task.bucket !== HABIT_BUCKET && <button className={`important-button ${task.important ? 'is-active' : ''}`} type="button" aria-label={task.important ? `取消重要标记：${task.title}` : `标记为重要：${task.title}`} aria-pressed={Boolean(task.important)} title={task.important ? '取消重要标记' : '标记为重要'} onClick={() => toggleImportant(task.id)}>
                          <Flag size={17} weight={task.important ? 'fill' : 'regular'} />
                        </button>}
                      </>
                    )}
                    {task.bucket !== HABIT_BUCKET && !task.dailyTemplateId && <button className="move-task-button" type="button" onClick={() => moveToIdeas(task.id)}>转为想法</button>}
                    <button className="task-edit-button" type="button" aria-label={`编辑待办：${task.title}`} title="编辑" onClick={() => editTask(task)}><PencilSimple size={15} /></button>
                  </span>
                )}
                {task.ideaImages?.length > 0 && <div className="idea-card-images" aria-label="想法图片">{task.ideaImages.map((src, index) => <img src={src} alt={`想法图片 ${index + 1}`} key={`${index}-${src.length}`} />)}</div>}
                {task.bucket === DEADLINE_BUCKET && task.deadlineImages?.length > 0 && <div className="deadline-card-images" aria-label="DDL 图片">{task.deadlineImages.map((image, index) => <DeadlineStoredImage image={image} userId={cloud.session?.user?.id} alt={`DDL 图片 ${index + 1}`} key={image.id} />)}</div>}
                {selectedDay === 'today' && editingReminderId === task.id && (
                  <span className="task-reminder-editor">
                    <ReminderTimePicker label={`设置提醒时间：${task.title}`} value={reminderDraft} onChange={setReminderDraft} />
                    <button className="save-button" type="button" disabled={!reminderDraft} aria-label={`保存提醒：${task.title}`} onClick={() => updateTaskReminder(task.id, reminderDraft)}>保存</button>
                    {task.reminderTime && <button type="button" onClick={() => updateTaskReminder(task.id, '')}>清除</button>}
                  </span>
                )}
                </>}
              </div>
            ))}
          </div>

          <section className={`completed-shelf ${showCompleted ? 'is-open' : ''}`}>
            <button type="button" className="completed-toggle" aria-expanded={showCompleted} onClick={() => setShowCompleted((open) => !open)}>
              <span className="disclosure" aria-hidden="true"><CaretDown size={16} weight="bold" /></span><span>已完成</span><span className="completed-count">{completed.length}</span>
            </button>
            {showCompleted && <div className="completed-list">{completed.length === 0 ? <p className="completed-empty">还没有已完成任务</p> : completed.map((task) => (
              <div className={`completed-row ${selectedDay === 'today' && task.important ? 'is-important' : ''}`} key={task.id}>
                {editingTaskId === task.id ? renderTaskEditor(task, true) : <>
                  <button type="button" className="completed-restore" onClick={() => restoreTask(task.id)} title="点击恢复任务"><span className="done-mark" aria-hidden="true">✓</span><s>{task.title}</s>{selectedDay === 'today' && task.important && <Flag className="completed-important-mark" size={15} weight="fill" aria-label="重要事项" />}</button>
                  <button className="task-edit-button completed-edit-button" type="button" aria-label={`编辑已完成待办：${task.title}`} title="编辑" onClick={() => editTask(task)}><PencilSimple size={15} /></button>
                </>}
              </div>
            ))}</div>}
          </section>
          </>}
        </section>
      </div>
    </main>
  )
}
