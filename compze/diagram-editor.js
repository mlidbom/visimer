// The finished editor, in diagram-editor.html: Visimer's canvas, with a bar of buttons and the keys. The application that shows the page has the
// history of the source, and calls window.diagramEditor. README.md tells what it calls, and which messages the page sends.
;(() => {
  const tell = (message) => invokeCSharpAction(JSON.stringify(message))

  const bar = document.querySelector('#bar')
  const canvas = document.querySelector('#canvas')

  let editor
  let view
  let isDrawn = false
  let history = { canUndo: false, canRedo: false }

  // ---------- which changes belong to the same edit, and which add something ----------

  // While a person types a label, Visimer writes it at each pause, in one session. It doesn't tell that of a change, so this does.
  class Editor extends Visimer.MermaidWysiwygEditor {
    #edits = 0
    #edit = 0
    #session = null

    // What Visimer wrote last of a label that was open, and that label.
    written = null

    // Visimer's own buttons and keys come here too.
    dispatch(op, origin) {
      if (!opsThatAdd.has(op.type)) return super.dispatch(op, origin)
      const zoomBefore = isWholeInView() ? zoom() : null
      const result = super.dispatch(op, origin)
      if (result) keepInViewFrom(zoomBefore)
      return result
    }

    beginEdit(origin) {
      const session = super.beginEdit(origin)
      let edit = null
      const within = (change) => {
        this.#session = { number: () => (edit ??= ++this.#edits) }
        try {
          return change()
        } finally {
          this.#session = null
        }
      }
      const update = (op) => {
        this.written = { op, label: openLabel() }
        return within(() => session.update(op))
      }
      return { ...session, update, abort: () => within(() => session.abort()) }
    }

    numberOfTheEditOf({ origin }) {
      // Nobody uses Visimer's own history here. It only takes back what it has just written, when that turns out not to be drawable.
      if (origin !== 'history') this.#edit = this.#session ? this.#session.number() : ++this.#edits
      return this.#edit
    }
  }

  // ---------- the bar ----------

  const icon = (paths, width = 16) => `<svg viewBox="0 0 ${width} 16" aria-hidden="true">${paths}</svg>`
  const icons = {
    undo: icon('<path d="M6 3 2.5 6.5 6 10"/><path d="M2.5 6.5H9a4 4 0 0 1 0 8H6"/>'),
    redo: icon('<path d="m10 3 3.5 3.5L10 10"/><path d="M13.5 6.5H7a4 4 0 0 0 0 8h3"/>'),
    add: icon('<path d="M8 3v10M3 8h10"/>'),
    connect: icon('<rect x="1.5" y="1.5" width="5" height="5" rx="1"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M4 9v3h3"/>'),
    open: icon('<path d="m2 6 3 3 3-3"/>', 10),
  }

  const shapes = [
    { shape: 'rect', text: 'Rectangle', icon: '<rect x="2" y="2.5" width="20" height="11"/>' },
    { shape: 'round', text: 'Rounded', icon: '<rect x="2" y="2.5" width="20" height="11" rx="3"/>' },
    { shape: 'stadium', text: 'Stadium', icon: '<rect x="2" y="2.5" width="20" height="11" rx="5.5"/>' },
    { shape: 'diamond', text: 'Diamond', icon: '<path d="m12 1 10 7-10 7L2 8Z"/>' },
    { shape: 'hexagon', text: 'Hexagon', icon: '<path d="M6 2.5h12L22 8l-4 5.5H6L2 8Z"/>' },
    { shape: 'circle', text: 'Circle', icon: '<circle cx="12" cy="8" r="6.5"/>' },
    { shape: 'cylinder', text: 'Cylinder', icon: '<ellipse cx="12" cy="3.5" rx="7" ry="2"/><path d="M5 3.5v9c0 1.1 3.1 2 7 2s7-.9 7-2v-9"/>' },
    { shape: 'subroutine', text: 'Subroutine', icon: '<rect x="2" y="2.5" width="20" height="11"/><path d="M5.5 2.5v11M18.5 2.5v11"/>' },
  ]

  const directions = [
    { direction: 'TB', text: 'Top to bottom' },
    { direction: 'LR', text: 'Left to right' },
    { direction: 'BT', text: 'Bottom to top' },
    { direction: 'RL', text: 'Right to left' },
  ]

  // What the bar has for each type of diagram beside Undo and Redo. The other types have nothing more.
  const types = [
    {
      graph: ({ classGraph }) => classGraph,
      adds: [{ text: 'Class', op: { type: 'cl.addClass' } }],
      connects: true,
      direction: { of: (graph) => graph.direction?.value, op: 'cl.setDirection' },
    },
    {
      graph: ({ sequence }) => sequence,
      adds: [
        { text: 'Participant', op: { type: 'seq.addParticipant', ptype: 'participant' } },
        { text: 'Actor', op: { type: 'seq.addParticipant', ptype: 'actor' } },
      ],
      numbersMessages: true,
    },
    {
      graph: ({ state }) => state,
      adds: [{ text: 'State', op: { type: 'st.addState', label: 'New state' } }],
      connects: true,
      direction: { of: (graph) => graph.direction?.value, op: 'st.setDirection' },
    },
    { graph: ({ er }) => er, adds: [{ text: 'Entity', op: { type: 'er.addEntity' } }], connects: true },
    { graph: ({ lineItems }) => ['usecase', 'c4beta', 'wardley'].includes(lineItems?.typeId) && lineItems, adds: [], connects: true },
    // Visimer reads swimlane and Agentflow diagrams as flowcharts too, but refuses most of what the bar has for those. It has buttons of its own
    // for adding to them.
    {
      graph: ({ typeInfo, flowchart }) => typeInfo?.id === 'swimlane' && flowchart,
      adds: [],
      connects: true,
      direction: { of: (graph) => graph.direction, op: 'setDirection' },
    },
    {
      graph: ({ typeInfo, flowchart }) => typeInfo?.id === 'flowchart' && flowchart,
      adds: [{ text: 'Box', op: { type: 'addNode', shape: 'rect', label: 'New box' } }],
      addsShapes: true,
      connects: true,
      direction: { of: (graph) => graph.direction, op: 'setDirection' },
    },
  ]
  const typeOfTheDiagram = () => types.find((type) => type.graph(editor.result))

  // Those of the buttons above, and of the ones that Visimer has for adding something beside what is selected, which add boxes too.
  const opsThatAdd = new Set([
    ...types.flatMap(({ adds }) => adds.map(({ op }) => op.type)),
    'li.addItem',
    'gantt.addTask',
    'swimlane.addStep',
    'swimlane.addLane',
    'eventmodeling.addFrame',
    'agentflow.addTask',
    'json.addProperty',
    'yaml.addProperty',
    'yaml.addItem',
    'railroad.addAlternative',
  ])

  let typeInBar = null
  let refreshes = []

  const group = () => {
    const element = document.createElement('div')
    element.className = 'group'
    bar.append(element)
    return element
  }

  const button = (parent, { text = '', title = '', icon = '', click, refresh }) => {
    const element = document.createElement('button')
    element.innerHTML = icon
    if (text) element.append(text)
    if (title) element.title = title
    if (icon && !text) element.setAttribute('aria-label', title)
    if (click) element.addEventListener('click', click)
    if (refresh) refreshes.push(() => refresh(element))
    parent.append(element)
    return element
  }

  const menu = (parent, opener, items) => {
    const element = document.createElement('div')
    element.popover = 'auto'
    parent.append(element)
    opener.popoverTargetElement = element
    for (const item of items)
      button(element, {
        ...item,
        click: () => {
          element.hidePopover()
          item.click()
        },
      })
  }

  const buildBar = (type) => {
    typeInBar = type
    refreshes = []
    bar.replaceChildren()

    const undoAndRedo = group()
    button(undoAndRedo, { icon: icons.undo, title: 'Undo (Ctrl+Z)', click: () => askFor('undo'), refresh: (it) => (it.disabled = !history.canUndo) })
    button(undoAndRedo, { icon: icons.redo, title: 'Redo (Ctrl+Y)', click: () => askFor('redo'), refresh: (it) => (it.disabled = !history.canRedo) })
    if (!type) return

    const offWhileItCannotBeEdited = (it) => (it.disabled = !canBeEdited())

    const adds = group()
    for (const { text, op } of type.adds)
      button(adds, { icon: icons.add, text, title: `Add ${/^[AE]/.test(text) ? 'an' : 'a'} ${text.toLowerCase()}`, click: () => add(op), refresh: offWhileItCannotBeEdited })
    if (type.addsShapes) {
      const opener = button(adds, { icon: icons.open, title: 'Add a box of another shape', refresh: offWhileItCannotBeEdited })
      opener.className = 'opens-shapes'
      const op = type.adds[0].op
      menu(adds, opener, shapes.map(({ shape, text, icon: paths }) => ({ icon: icon(paths, 24), text, click: () => add({ ...op, shape }) })))
    }

    const others = group()
    if (type.connects)
      button(others, {
        icon: icons.connect,
        text: 'Connect',
        title: 'Drag from one box to another to connect them. Without this button, hold Alt while you drag.',
        click: () => {
          canvas.focus({ preventScroll: true })
          view.setTool(view.currentTool === 'connect' ? 'select' : 'connect')
        },
        refresh: (it) => {
          offWhileItCannotBeEdited(it)
          it.setAttribute('aria-pressed', view.currentTool === 'connect')
        },
      })
    if (type.numbersMessages)
      button(others, {
        text: 'Numbered messages',
        click: () => change({ type: 'seq.toggleAutonumber' }),
        refresh: (it) => {
          offWhileItCannotBeEdited(it)
          it.setAttribute('aria-pressed', type.graph(editor.result).autonumber.enabled)
        },
      })
    if (type.direction) {
      const current = () => (type.direction.of(type.graph(editor.result)) ?? 'TB').replace('TD', 'TB')
      const opener = button(others, {
        title: 'Direction',
        refresh: (it) => {
          offWhileItCannotBeEdited(it)
          it.replaceChildren(directions.find(({ direction }) => direction === current())?.text ?? current())
          it.insertAdjacentHTML('beforeend', icons.open)
        },
      })
      menu(
        others,
        opener,
        directions.map(({ direction, text }) => ({
          text,
          click: () => change({ type: type.direction.op, direction }),
          refresh: (it) => it.setAttribute('aria-pressed', direction === current()),
        })),
      )
    }
  }

  const refreshBar = () => {
    const type = typeOfTheDiagram()
    if (type !== typeInBar) buildBar(type)
    if (!type?.connects && view.currentTool === 'connect') view.setTool('select')
    for (const refresh of refreshes) refresh()
  }

  // Mermaid can't draw a class diagram without classes. Adding the first one is what helps.
  const canBeEdited = () => isDrawn || editor.result.classGraph?.classes.length === 0

  // ---------- what the buttons and the keys do ----------

  const openLabel = () => canvas.querySelector('[contenteditable="true"]')
  const openPrompt = () => canvas.querySelector('dialog[open]:has(form)')

  // Visimer checks what was being typed against a new drawing first. When it refuses that, the label stays open, and Visimer says why.
  const onceNothingIsBeingChecked = async (action) => {
    const outcomes = [outcomeSincePress, view.whenWritesSettle()]
    outcomeSincePress = true
    const areWritten = (await Promise.all(outcomes)).every(Boolean)
    const refused = areWritten ? null : openLabel()
    ;(refused ?? canvas).focus({ preventScroll: true })
    if (areWritten) action()
  }

  // Pressing the mouse on the bar ends the typing. The outcome of that is often known before the click, and even before Visimer has handled the
  // press, so this comes before Visimer.
  let outcomeSincePress = true
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (view && bar.contains(event.target)) outcomeSincePress = view.commitEdit()
    },
    { capture: true },
  )

  const askFor = (kind) => onceNothingIsBeingChecked(() => tell({ kind }))
  const change = (op) => onceNothingIsBeingChecked(() => editor.dispatch(op))

  let toBeNamed = null
  const add = (op) => onceNothingIsBeingChecked(() => (toBeNamed = editor.dispatch(op)?.created?.[0] ?? null))
  const nameWhatWasAdded = () => {
    const added = toBeNamed
    toBeNamed = null
    if (!added || !isDrawn) return
    // Visimer tells that it has drawn before it's quite done with that.
    queueMicrotask(() => editor.entityExists(added) && view.editEntityLabel(added))
  }

  // A diagram that is in view as a whole stays so when something is added, and when that gets its name. Visimer itself keeps the zoom, and moves
  // the view to what is typed. Zooming while typing ends this. Null when there is nothing to keep in view.
  let zoomToKeepInView = null
  let isAdditionDrawn = true
  const keepInViewFrom = (zoomBefore) => {
    zoomToKeepInView = zoomBefore
    isAdditionDrawn = false
  }
  const drawing = () => canvas.querySelector('.mw-svg-host > svg')
  const zoom = () => drawing()?.getScreenCTM().a ?? 1
  const isWholeInView = () => {
    const [inner, outer] = [drawing() ?? canvas, canvas].map((it) => it.getBoundingClientRect())
    return inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom
  }
  const keepInView = () => {
    if (zoomToKeepInView === null) return
    if (Math.abs(zoom() / zoomToKeepInView - 1) < 0.001 && !isWholeInView()) view.fitView()
    // The drawing after that of the addition is the one with its name, and the last one that this is for.
    zoomToKeepInView = isAdditionDrawn || !isDrawn ? null : zoom()
    isAdditionDrawn = true
  }
  // When the name was left as it was, nothing is drawn. What the person then does is something else.
  const endOfNaming = () => {
    if (isAdditionDrawn && !openLabel() && !isTyping()) zoomToKeepInView = null
  }
  for (const event of ['pointerdown', 'keydown']) window.addEventListener(event, endOfNaming, { capture: true })

  const isTyping = () => canvas.contains(document.activeElement) && document.activeElement.matches('input, textarea, [contenteditable="true"]')

  const actionOf = (event) => {
    const control = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (control && key === 'enter') return () => tell({ kind: 'accept' })
    if (isTyping() || openPrompt()) return null // Its keys are its own.
    if (control && key === 'z') return () => askFor(event.shiftKey ? 'redo' : 'undo')
    if (control && key === 'y') return () => askFor('redo')
    if (key !== 'escape') return null

    // It goes back one step. Out of the editor is the last one.
    if (bar.querySelector(':popover-open') || canvas.querySelector('.mw-plus-menu')) return null
    if (view.currentTool === 'connect') return () => view.setTool('select')
    if (canvas.classList.contains('mw-exploring')) return null // Pan & zoom, which begins with dragging the background too.
    if (editor.selection.length) return null
    return () => tell({ kind: 'cancel' })
  }

  // Before Visimer, which has a history of its own.
  window.addEventListener(
    'keydown',
    (event) => {
      const action = view && !event.isComposing && actionOf(event)
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      action()
    },
    { capture: true },
  )

  // ---------- what the application calls ----------

  // Visimer asks for the name of a new property in JSON and YAML in a dialog, which view.commitEdit() leaves as it is. When the name can't be
  // used, the dialog stays open and says why.
  const finishPrompt = async () => {
    const dialog = openPrompt()
    if (!dialog.querySelector('input').value) return true
    dialog.querySelector('form').requestSubmit()
    return !dialog.open && view.whenWritesSettle()
  }

  // Closes the label without writing anything, and returns whether that dropped a text that isn't in the source. Visimer does both when it becomes
  // read-only, and announces what it dropped.
  const dropLabel = () => {
    const status = canvas.querySelector('.mw-action-status')
    status.textContent = ''
    view.setReadOnly(true)
    const isDropped = status.textContent.startsWith('Discarded')
    view.setReadOnly(false)
    canvas.focus({ preventScroll: true })
    return isDropped
  }

  const showBackground = ({ theme, background }) => {
    document.body.style.background = background
    bar.style.colorScheme = theme === 'dark' ? 'dark' : 'light'
  }

  // What is between backticks is code.
  const partsOf = (error) =>
    error.split(/`([^`]+)`/).map((text, i) => {
      if (i % 2 === 0) return text
      const code = document.createElement('code')
      code.textContent = text
      return code
    })

  // Always with fontFamily, as Visimer keeps what it isn't given. Undefined is Mermaid's default.
  const configOf = ({ theme, fontFamily }) => ({ theme, fontFamily })

  window.diagramEditor = {
    open(source, looks) {
      showBackground(looks)
      editor = new Editor({ code: source })
      let previous = source
      editor.on('change', (change) => {
        if (change.origin !== 'external') tell({ kind: 'edited', source: change.code, previous, edit: editor.numberOfTheEditOf(change) })
        previous = change.code
        refreshBar()
      })
      view = new Visimer.MermaidCanvasView({
        editor,
        container: canvas,
        mermaid: Visimer.mermaid,
        mermaidConfig: { ...configOf(looks), securityLevel: 'strict' },
        panZoom: true,
      })
      view.on('render', ({ ok, error }) => {
        isDrawn = ok
        tell({ kind: 'drawn', error: ok ? null : error })
        refreshBar()
        keepInView()
        nameWhatWasAdded()
      })
      view.on('toolChange', refreshBar)
      buildBar(typeOfTheDiagram())
      refreshBar()
    },

    setSource(source) {
      if (source === editor.code) return
      editor.setCode(source, 'external')
      // When the application has undone the text of an open label, Visimer leaves that open, and would write the text again.
      const { op, label } = editor.written ?? {}
      if (op && label && label === openLabel() && editor.preview(op) !== editor.code) dropLabel()
    },

    setLooks(looks) {
      showBackground(looks)
      view.setMermaidConfig(configOf(looks))
    },

    setHistory({ canUndo, canRedo }) {
      history = { canUndo, canRedo }
      if (view) refreshBar()
    },

    setError(error) {
      const element = document.querySelector('#error')
      element.parentElement.classList.add('shows-given-errors')
      element.replaceChildren(...partsOf(error ?? ''))
      element.hidden = !error
    },

    async finishLabel() {
      const isWritten = await (openPrompt() ? finishPrompt() : view.commitEdit())
      tell({ kind: 'finished', isWritten })
    },

    async closeDialog() {
      const prompt = openPrompt()
      prompt?.dispatchEvent(new Event('cancel'))
      // What was typed just before may still be on its way to the source, or to a label that opens only then.
      await view.whenWritesSettle()
      const isDropped = openLabel() !== null && dropLabel()
      tell({ kind: 'dialogClosed', wasOpen: prompt !== null || isDropped })
    },
  }

  tell({ kind: 'loaded' })
})()
