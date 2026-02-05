/**
 * Collaborative Whiteboard - Client Application
 *
 * Architecture:
 * - Infinite canvas with virtual camera (pan & zoom)
 * - Vector-based drawing system (objects, not pixels)
 * - Real-time synchronization via Socket.IO
 * - Local state management with remote updates
 */

// ============================================
// Global State
// ============================================

const state = {
  // Connection
  socket: null,
  roomCode: null,
  isConnected: false,

  // Canvas & Camera
  canvas: null,
  ctx: null,
  camera: {
    x: 0, // Camera offset X
    y: 0, // Camera offset Y
    zoom: 1, // Zoom level (1 = 100%)
  },

  // Drawing state
  currentTool: "draw", // 'draw' or 'select'
  currentColor: "#000000",
  currentThickness: 3,
  isDrawing: false,
  isPanning: false,

  // Objects on the canvas
  drawings: new Map(), // { id: drawingObject }

  // Current drawing being created
  currentDrawing: null,

  // Selection state
  selectedDrawingIds: new Set(), // Multiple selection support
  isDragging: false,
  isBoxSelecting: false,
  boxSelectStart: null,
  boxSelectEnd: null,
  dragStart: { x: 0, y: 0 },
  dragOffsets: new Map(), // Store offset for each selected drawing

  // Mouse state
  lastMousePos: { x: 0, y: 0 },
  panStart: { x: 0, y: 0 },

  // Pen tablet support
  isPenInput: false,
  lastPressure: 0.5,

  // UI state
  uiVisible: true,

  // Undo/Redo
  undoStack: [],
  redoStack: [],
};

// ============================================
// Initialization
// ============================================

// ============================================
// Undo / Redo System
// ============================================

function pushUndo(action) {
  state.undoStack.push(action);
  state.redoStack.length = 0;
}

function undo() {
  if (!state.undoStack.length) return;
  const action = state.undoStack.pop();
  applyInverse(action);
  state.redoStack.push(action);
  render();
}

function redo() {
  if (!state.redoStack.length) return;
  const action = state.redoStack.pop();
  applyAction(action);
  state.undoStack.push(action);
  render();
}

function applyAction(action) {
  switch (action.type) {
    case "create":
      state.drawings.set(action.after.id, action.after);
      break;

    case "delete":
      state.drawings.delete(action.before.id);
      break;

    case "update":
      state.drawings.set(action.after.id, action.after);
      break;

    case "clear":
      state.drawings.clear();
      action.after.forEach((d) => state.drawings.set(d.id, d));
      break;
  }
}

function applyInverse(action) {
  switch (action.type) {
    case "create":
      state.drawings.delete(action.after.id);
      break;

    case "delete":
      state.drawings.set(action.before.id, action.before);
      break;

    case "update":
      state.drawings.set(action.before.id, action.before);
      break;

    case "clear":
      state.drawings.clear();
      break;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initializeCanvas();
  initializeSocket();
  initializeUI();
  initializeEventListeners();

  // Start render loop
  requestAnimationFrame(render);
});

/**
 * Initialize the canvas element
 */
function initializeCanvas() {
  state.canvas = document.getElementById("whiteboard");
  state.ctx = state.canvas.getContext("2d");

  // Set canvas to window size
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
}

/**
 * Resize canvas to fill the window
 */
function resizeCanvas() {
  state.canvas.width = window.innerWidth;
  state.canvas.height = window.innerHeight;
  render();
}

/**
 * Initialize Socket.IO connection
 */
function initializeSocket() {
  state.socket = io();

  // Room created
  state.socket.on("room-created", (data) => {
    console.log("Room created:", data.roomCode);
    joinedRoom(data.roomCode);
  });

  // Room joined
  state.socket.on("room-joined", (data) => {
    console.log("Room joined:", data.roomCode);
    joinedRoom(data.roomCode);

    // Load existing drawings
    data.existingDrawings.forEach((drawing) => {
      state.drawings.set(drawing.id, drawing);
    });
    render();
  });

  // Room error
  state.socket.on("room-error", (data) => {
    showError(data.message);
  });

  // Drawing created by another user
  state.socket.on("drawing-created", (data) => {
    state.drawings.set(data.id, data);
    render();
  });

  // Drawing updated by another user
  state.socket.on("drawing-updated", (data) => {
    if (state.drawings.has(data.id)) {
      const drawing = state.drawings.get(data.id);
      Object.assign(drawing, data);
      render();
    }
  });

  // Drawing deleted by another user
  state.socket.on("drawing-deleted", (data) => {
    state.drawings.delete(data.id);
    if (state.selectedDrawingId === data.id) {
      state.selectedDrawingId = null;
    }
    render();
  });

  // User joined/left (for future user count)
  state.socket.on("user-joined", (data) => {
    console.log("User joined:", data.userId);
    updateUserCount(1);
  });

  state.socket.on("user-left", (data) => {
    console.log("User left:", data.userId);
    updateUserCount(-1);
  });
}

/**
 * Initialize UI elements
 */
function initializeUI() {
  // Color picker
  const colorPicker = document.getElementById("color-picker");
  const colorPreview = document.getElementById("color-preview");

  colorPicker.addEventListener("input", (e) => {
    state.currentColor = e.target.value;
    colorPreview.style.background = e.target.value;
  });

  // Set initial color
  colorPreview.style.background = state.currentColor;

  // Thickness slider
  const thicknessSlider = document.getElementById("thickness-slider");
  const thicknessValue = document.getElementById("thickness-value");

  thicknessSlider.addEventListener("input", (e) => {
    state.currentThickness = parseInt(e.target.value);
    thicknessValue.textContent = state.currentThickness;
  });

  // Tool buttons
  document.getElementById("tool-draw").addEventListener("click", () => {
    setTool("draw");
  });

  document.getElementById("tool-select").addEventListener("click", () => {
    setTool("select");
  });

  document.getElementById("tool-delete").addEventListener("click", () => {
    deleteSelected();
  });

  document.getElementById("tool-clear").addEventListener("click", () => {
    if (confirm("Clear all drawings? This cannot be undone.")) {
      clearAll();
    }
  });

  // Connection buttons
  document
    .getElementById("create-room-btn")
    .addEventListener("click", createRoom);
  document.getElementById("join-room-btn").addEventListener("click", joinRoom);

  // Room code input - only allow numbers
  const roomCodeInput = document.getElementById("room-code-input");
  roomCodeInput.addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/[^0-9]/g, "");
  });

  // Enter key to join
  roomCodeInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") {
      joinRoom();
    }
  });

  // Toggle UI button
  document.getElementById("toggle-ui-btn").addEventListener("click", toggleUI);

  // Help button
  document.getElementById("help-btn").addEventListener("click", () => {
    document.getElementById("help-modal").classList.remove("hidden");
  });

  document.getElementById("close-help").addEventListener("click", () => {
    document.getElementById("help-modal").classList.add("hidden");
  });

  // Close modal on background click
  document.getElementById("help-modal").addEventListener("click", (e) => {
    if (e.target.id === "help-modal") {
      document.getElementById("help-modal").classList.add("hidden");
    }
  });
}

/**
 * Initialize event listeners for drawing and camera
 */
function initializeEventListeners() {
  const container = document.getElementById("canvas-container");

  // Mouse events
  container.addEventListener("mousedown", handleMouseDown);
  container.addEventListener("mousemove", handleMouseMove);
  window.addEventListener("mouseup", handleMouseUp);

  // Pointer events for pen tablet support
  container.addEventListener("pointerdown", handlePointerDown);
  container.addEventListener("pointermove", handlePointerMove);
  window.addEventListener("pointerup", handlePointerUp);

  // Touch events for mobile
  container.addEventListener("touchstart", handleTouchStart, {
    passive: false,
  });
  container.addEventListener("touchmove", handleTouchMove, { passive: false });
  container.addEventListener("touchend", handleTouchEnd);

  // Wheel (zoom)
  container.addEventListener("wheel", handleWheel, { passive: false });

  // Keyboard shortcuts
  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("keyup", handleKeyUp);

  // Prevent context menu on canvas
  container.addEventListener("contextmenu", (e) => e.preventDefault());
}

// ============================================
// Room Management
// ============================================

/**
 * Create a new room
 */
function createRoom() {
  state.socket.emit("create-room");
}

/**
 * Join an existing room
 */
function joinRoom() {
  const input = document.getElementById("room-code-input");
  const roomCode = input.value.trim();

  if (roomCode.length !== 5) {
    showError("Please enter a 5-digit room code");
    return;
  }

  state.socket.emit("join-room", { roomCode });
}

/**
 * Handle successful room join
 */
function joinedRoom(roomCode) {
  state.roomCode = roomCode;
  state.isConnected = true;

  // Hide connection panel
  document.getElementById("connection-panel").classList.add("hidden");

  // Show toolbar, top bar, and bottom controls
  document.getElementById("toolbar").classList.remove("hidden");
  document.getElementById("top-bar").classList.remove("hidden");
  document.getElementById("bottom-controls").classList.remove("hidden");

  // Display room code
  document.getElementById("room-code-display").textContent = roomCode;

  // Clear error
  hideError();
}

/**
 * Show error message
 */
function showError(message) {
  const errorEl = document.getElementById("error-message");
  errorEl.textContent = message;
  errorEl.classList.remove("hidden");
}

/**
 * Hide error message
 */
function hideError() {
  const errorEl = document.getElementById("error-message");
  errorEl.classList.add("hidden");
}

/**
 * Update user count display
 */
function updateUserCount(delta) {
  const countEl = document.getElementById("user-count-number");
  const current = parseInt(countEl.textContent);
  countEl.textContent = Math.max(1, current + delta);
}

// ============================================
// Tool Management
// ============================================

/**
 * Set the current tool
 */
function setTool(tool) {
  state.currentTool = tool;

  // Update UI
  document.querySelectorAll(".tool-btn").forEach((btn) => {
    btn.classList.remove("active");
  });

  if (tool === "draw") {
    document.getElementById("tool-draw").classList.add("active");
  } else if (tool === "select") {
    document.getElementById("tool-select").classList.add("active");
  }

  // Update cursor
  updateCursor();
}

/**
 * Update cursor based on tool and state
 */
function updateCursor() {
  const container = document.getElementById("canvas-container");
  container.classList.remove("panning", "drawing");

  if (state.isPanning) {
    container.classList.add("panning");
  } else if (state.currentTool === "draw") {
    container.classList.add("drawing");
  }
}

/**
 * Toggle UI visibility
 */
function toggleUI() {
  state.uiVisible = !state.uiVisible;
  const overlay = document.getElementById("ui-overlay");

  if (state.uiVisible) {
    overlay.classList.remove("ui-hidden");
  } else {
    overlay.classList.add("ui-hidden");
  }
}

// ============================================
// Input Handlers
// ============================================

function handleMouseDown(e) {
  const mousePos = getMousePos(e);
  const worldPos = screenToWorld(mousePos);

  // RIGHT CLICK = PAN
  if (e.button === 2) {
    e.preventDefault();
    state.isPanning = true;
    state.lastMousePos = mousePos;
    updateCursor();
    return;
  }

  // MIDDLE CLICK or SHIFT + LEFT = PAN
  if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
    e.preventDefault();
    state.isPanning = true;
    state.lastMousePos = mousePos;
    updateCursor();
    return;
  }

  // LEFT CLICK
  if (e.button === 0) {
    if (state.currentTool === "draw") {
      startDrawing(worldPos);
    } else if (state.currentTool === "rect" || state.currentTool === "circle") {
      startShape(worldPos);
    } else if (state.currentTool === "select") {
      handleSelectionStart(worldPos, e.shiftKey);
    }
  }

  state.lastMousePos = mousePos;
}

/**
 * Handle pointer down (for pen tablet support)
 */
function handlePointerDown(e) {
  // Only handle if not already handled by mouse
  if (e.pointerType === "pen") {
    state.isPenInput = true;
    state.lastPressure = e.pressure;

    const mousePos = { x: e.clientX, y: e.clientY };
    const worldPos = screenToWorld(mousePos);

    if (state.currentTool === "draw") {
      startDrawing(worldPos, e.pressure);
    }
  }
}

/**
 * Handle mouse move
 */
function handleMouseMove(e) {
  const mousePos = getMousePos(e);
  const worldPos = screenToWorld(mousePos);

  // Panning
  if (state.isPanning) {
    const dx = mousePos.x - state.lastMousePos.x;
    const dy = mousePos.y - state.lastMousePos.y;

    state.camera.x += dx;
    state.camera.y += dy;

    render();
  }
  // Drawing
  else if (state.isDrawing && state.currentTool === "draw") {
    continueDrawing(worldPos);
  }
  // Box selecting
  else if (state.isBoxSelecting) {
    state.boxSelectEnd = worldPos;
    render();
  }
  // Dragging selected objects
  else if (state.isDragging && state.selectedDrawingIds.size > 0) {
    const dx = worldPos.x - state.dragStart.x;
    const dy = worldPos.y - state.dragStart.y;

    // Move all selected drawings
    state.selectedDrawingIds.forEach((id) => {
      const drawing = state.drawings.get(id);
      if (drawing) {
        const offset = state.dragOffsets.get(id);
        drawing.position.x = offset.x + dx;
        drawing.position.y = offset.y + dy;

        // Emit update
        state.socket.emit("drawing-updated", {
          id: drawing.id,
          position: drawing.position,
        });
      }
    });

    render();
  }

  state.lastMousePos = mousePos;
}

/**
 * Handle pointer move (for pen tablet support)
 */
function handlePointerMove(e) {
  if (state.isPenInput && e.pointerType === "pen") {
    state.lastPressure = e.pressure;

    const mousePos = { x: e.clientX, y: e.clientY };
    const worldPos = screenToWorld(mousePos);

    if (state.isDrawing && state.currentTool === "draw") {
      continueDrawing(worldPos, e.pressure);
    }
  }
}

/**
 * Handle mouse up
 */
function handleMouseUp(e) {
  if (state.isPanning) {
    state.isPanning = false;
    updateCursor();
  }

  if (state.isDrawing) {
    finishDrawing();
  }

  if (state.isBoxSelecting) {
    finishBoxSelect();
  }

  if (state.isDragging) {
    state.isDragging = false;
  }
}

/**
 * Handle pointer up (for pen tablet support)
 */
function handlePointerUp(e) {
  if (state.isPenInput && e.pointerType === "pen") {
    if (state.isDrawing) {
      finishDrawing();
    }
    state.isPenInput = false;
  }
}

/**
 * Handle touch start (for mobile/tablet support)
 */
function handleTouchStart(e) {
  e.preventDefault();

  if (e.touches.length === 1) {
    const touch = e.touches[0];
    const mousePos = { x: touch.clientX, y: touch.clientY };
    const worldPos = screenToWorld(mousePos);

    if (state.currentTool === "draw") {
      startDrawing(worldPos);
    } else if (state.currentTool === "select") {
      handleSelectionStart(worldPos, false);
    }

    state.lastMousePos = mousePos;
  } else if (e.touches.length === 2) {
    // Two finger pan
    state.isPanning = true;
    const touch = e.touches[0];
    state.panStart = { x: touch.clientX, y: touch.clientY };
  }
}

/**
 * Handle touch move
 */
function handleTouchMove(e) {
  e.preventDefault();

  if (e.touches.length === 1 && !state.isPanning) {
    const touch = e.touches[0];
    const mousePos = { x: touch.clientX, y: touch.clientY };
    const worldPos = screenToWorld(mousePos);

    if (state.isDrawing) {
      continueDrawing(worldPos);
    } else if (state.isBoxSelecting) {
      state.boxSelectEnd = worldPos;
      render();
    } else if (state.isDragging) {
      const dx = worldPos.x - state.dragStart.x;
      const dy = worldPos.y - state.dragStart.y;

      state.selectedDrawingIds.forEach((id) => {
        const drawing = state.drawings.get(id);
        if (drawing) {
          const offset = state.dragOffsets.get(id);
          drawing.position.x = offset.x + dx;
          drawing.position.y = offset.y + dy;
        }
      });
      render();
    }

    state.lastMousePos = mousePos;
  } else if (e.touches.length === 2 && state.isPanning) {
    const touch = e.touches[0];
    const mousePos = { x: touch.clientX, y: touch.clientY };

    const dx = mousePos.x - state.lastMousePos.x;
    const dy = mousePos.y - state.lastMousePos.y;

    state.camera.x += dx;
    state.camera.y += dy;

    state.lastMousePos = mousePos;
    render();
  }
}

/**
 * Handle touch end
 */
function handleTouchEnd(e) {
  if (state.isDrawing) {
    finishDrawing();
  }

  if (state.isBoxSelecting) {
    finishBoxSelect();
  }

  if (state.isDragging) {
    state.isDragging = false;
  }

  if (state.isPanning) {
    state.isPanning = false;
  }
}

/**
 * Handle mouse wheel (zoom)
 */
function handleWheel(e) {
  e.preventDefault();

  const mousePos = getMousePos(e);
  const worldPosBefore = screenToWorld(mousePos);

  // Zoom
  const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
  state.camera.zoom *= zoomFactor;

  // Clamp zoom
  state.camera.zoom = Math.max(0.1, Math.min(5, state.camera.zoom));

  // Adjust camera to keep mouse position stable
  const worldPosAfter = screenToWorld(mousePos);
  state.camera.x += (worldPosAfter.x - worldPosBefore.x) * state.camera.zoom;
  state.camera.y += (worldPosAfter.y - worldPosBefore.y) * state.camera.zoom;

  render();
}

/**
 * Handle key down
 */
function handleKeyDown(e) {
  // Don't process shortcuts if typing in input
  if (e.target.tagName === "INPUT") return;

  // Spacebar = pan mode
  if (e.code === "Space" && !state.isPanning) {
    e.preventDefault();
    state.isPanning = true;
    updateCursor();
  }

  // Tab = toggle UI
  if (e.code === "Tab") {
    e.preventDefault();
    toggleUI();
  }

  // D = draw tool
  if (e.code === "KeyD") {
    setTool("draw");
  }

  // V = select tool
  if (e.code === "KeyV") {
    setTool("select");
  }

  // Escape = deselect all
  if (e.code === "Escape") {
    state.selectedDrawingIds.clear();
    render();
  }

  // Delete = delete selected
  if (e.code === "Delete" || e.code === "Backspace") {
    if (state.selectedDrawingIds.size > 0) {
      e.preventDefault();
      deleteSelected();
    }
  }

  // Ctrl/Cmd + D = duplicate
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyD") {
    e.preventDefault();
    duplicateSelected();
  }

  // Ctrl/Cmd + A = select all
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyA") {
    e.preventDefault();
    selectAll();
  }

  // F = zoom to fit
  if (e.code === "KeyF") {
    e.preventDefault();
    zoomToFit();
  }

  // H = reset view
  if (e.code === "KeyH") {
    e.preventDefault();
    resetView();
  }

  // ? = help
  if (e.key === "?") {
    document.getElementById("help-modal").classList.remove("hidden");
  }
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ" && !e.shiftKey) {
    e.preventDefault();
    undo();
  }

  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === "KeyZ") {
    e.preventDefault();
    redo();
  }
}

/**
 * Handle key up
 */
function handleKeyUp(e) {
  // Release spacebar
  if (e.code === "Space") {
    state.isPanning = false;
    updateCursor();
  }
}

// ============================================
// Drawing Functions
// ============================================

/**
 * Start drawing a new stroke
 */
function startDrawing(worldPos, pressure = 0.5) {
  state.isDrawing = true;

  state.currentDrawing = {
    id: generateId(),
    type: "freehand",
    points: [{ x: worldPos.x, y: worldPos.y, pressure }],
    color: state.currentColor,
    thickness: state.currentThickness,
    position: { x: 0, y: 0 },
  };
}

/**
 * Continue drawing (add points)
 */
/**
 * Continue drawing (add points only if they've moved enough)
 */
function continueDrawing(worldPos, pressure = 0.5) {
  if (!state.currentDrawing) return;

  const lastPoint =
    state.currentDrawing.points[state.currentDrawing.points.length - 1];

  // Only add a point if the mouse has moved more than 2 pixels
  // This helps eliminate "jitter" and makes curves
  const dist = Math.sqrt(
    Math.pow(worldPos.x - lastPoint.x, 2) +
      Math.pow(worldPos.y - lastPoint.y, 2),
  );

  if (dist > 2) {
    state.currentDrawing.points.push({
      x: worldPos.x,
      y: worldPos.y,
      pressure,
    });
    render();
  }
}
function finishDrawing() {
  if (!state.currentDrawing) return;

  if (state.currentDrawing.points.length > 1) {
    const drawingCopy = JSON.parse(JSON.stringify(state.currentDrawing));

    pushUndo({
      type: "create",
      before: null,
      after: drawingCopy,
    });

    state.drawings.set(state.currentDrawing.id, state.currentDrawing);

    state.socket.emit("drawing-created", state.currentDrawing);
  }

  state.currentDrawing = null;
  state.isDrawing = false;
  render();
}

function handleSelectionStart(worldPos, shiftKey) {
  // Check if we clicked on a drawing
  let clickedDrawingId = null;

  for (const [id, drawing] of state.drawings) {
    if (isPointInDrawing(worldPos, drawing)) {
      clickedDrawingId = id;
      break;
    }
  }

  // If we clicked on a drawing
  if (clickedDrawingId) {
    // Multi-select with shift
    if (shiftKey) {
      if (state.selectedDrawingIds.has(clickedDrawingId)) {
        state.selectedDrawingIds.delete(clickedDrawingId);
      } else {
        state.selectedDrawingIds.add(clickedDrawingId);
      }
    } else {
      // Single select (clear others if not already selected)
      if (!state.selectedDrawingIds.has(clickedDrawingId)) {
        state.selectedDrawingIds.clear();
        state.selectedDrawingIds.add(clickedDrawingId);
      }
    }

    // Start dragging
    state.isDragging = true;
    state.dragStart = worldPos;

    // Store initial positions
    state.dragOffsets.clear();
    state.selectedDrawingIds.forEach((id) => {
      const drawing = state.drawings.get(id);
      if (drawing) {
        state.dragOffsets.set(id, { ...drawing.position });
      }
    });
  } else {
    // Start box select if not clicking on anything
    if (!shiftKey) {
      state.selectedDrawingIds.clear();
    }
    state.isBoxSelecting = true;
    state.boxSelectStart = worldPos;
    state.boxSelectEnd = worldPos;
  }

  render();
}

/**
 * Finish box selection
 */
function finishBoxSelect() {
  if (!state.boxSelectStart || !state.boxSelectEnd) {
    state.isBoxSelecting = false;
    return;
  }

  // Calculate selection box bounds
  const minX = Math.min(state.boxSelectStart.x, state.boxSelectEnd.x);
  const maxX = Math.max(state.boxSelectStart.x, state.boxSelectEnd.x);
  const minY = Math.min(state.boxSelectStart.y, state.boxSelectEnd.y);
  const maxY = Math.max(state.boxSelectStart.y, state.boxSelectEnd.y);

  // Select all drawings that intersect the box
  for (const [id, drawing] of state.drawings) {
    const bounds = getDrawingBounds(drawing);

    // Check if drawing bounds intersect selection box
    if (
      bounds.maxX >= minX &&
      bounds.minX <= maxX &&
      bounds.maxY >= minY &&
      bounds.minY <= maxY
    ) {
      state.selectedDrawingIds.add(id);
    }
  }

  state.isBoxSelecting = false;
  state.boxSelectStart = null;
  state.boxSelectEnd = null;
  render();
}

/**
 * Check if a point is inside a drawing's bounding box
 */
function isPointInDrawing(point, drawing) {
  const bounds = getDrawingBounds(drawing);
  const padding = 10 / state.camera.zoom; // Hit area padding

  return (
    point.x >= bounds.minX - padding &&
    point.x <= bounds.maxX + padding &&
    point.y >= bounds.minY - padding &&
    point.y <= bounds.maxY + padding
  );
}

/**
 * Get bounding box of a drawing
 */
function getDrawingBounds(drawing) {
  let minX = Infinity,
    minY = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity;

  drawing.points.forEach((point) => {
    const x = point.x + drawing.position.x;
    const y = point.y + drawing.position.y;

    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  });

  return { minX, minY, maxX, maxY };
}

/**
 * Delete selected drawings
 */
function deleteSelected() {
  if (state.selectedDrawingIds.size === 0) return;

  state.selectedDrawingIds.forEach((id) => {
    const drawing = state.drawings.get(id);
    if (!drawing) return;

    pushUndo({
      type: "delete",
      before: JSON.parse(JSON.stringify(drawing)),
      after: null,
    });

    state.drawings.delete(id);
    state.socket.emit("drawing-deleted", { id });
  });

  state.selectedDrawingIds.clear();
  render();
}

/**
 * Duplicate selected drawings
 */
function duplicateSelected() {
  if (state.selectedDrawingIds.size === 0) return;

  const newIds = new Set();
  const offset = 20 / state.camera.zoom; // Offset for duplicates

  state.selectedDrawingIds.forEach((id) => {
    const original = state.drawings.get(id);
    if (original) {
      const duplicate = {
        ...JSON.parse(JSON.stringify(original)),
        id: generateId(),
        position: {
          x: original.position.x + offset,
          y: original.position.y + offset,
        },
      };

      state.drawings.set(duplicate.id, duplicate);
      state.socket.emit("drawing-created", duplicate);
      newIds.add(duplicate.id);
    }
  });

  // Select the duplicates
  state.selectedDrawingIds = newIds;
  render();
}

/**
 * Select all drawings
 */
function selectAll() {
  state.selectedDrawingIds.clear();
  state.drawings.forEach((drawing, id) => {
    state.selectedDrawingIds.add(id);
  });
  render();
}
function handleSelectionStart(worldPos, shiftKey) {
  let clickedDrawingId = null;

  for (const [id, drawing] of state.drawings) {
    if (isPointInDrawing(worldPos, drawing)) {
      clickedDrawingId = id;
      break;
    }
  }

  if (clickedDrawingId) {
    if (shiftKey) {
      if (state.selectedDrawingIds.has(clickedDrawingId)) {
        state.selectedDrawingIds.delete(clickedDrawingId);
      } else {
        state.selectedDrawingIds.add(clickedDrawingId);
      }
    } else {
      if (!state.selectedDrawingIds.has(clickedDrawingId)) {
        state.selectedDrawingIds.clear();
        state.selectedDrawingIds.add(clickedDrawingId);
      }
    }

    state.isDragging = true;
    state.dragStart = worldPos;

    state.dragOffsets.clear();
    state.dragSnapshots = new Map();

    state.selectedDrawingIds.forEach((id) => {
      const drawing = state.drawings.get(id);
      if (drawing) {
        state.dragOffsets.set(id, { ...drawing.position });
        state.dragSnapshots.set(id, JSON.parse(JSON.stringify(drawing)));
      }
    });
  } else {
    if (!shiftKey) state.selectedDrawingIds.clear();

    state.isBoxSelecting = true;
    state.boxSelectStart = worldPos;
    state.boxSelectEnd = worldPos;
  }

  render();
}
function handleMouseUp() {
  if (state.isPanning) {
    state.isPanning = false;
    updateCursor();
  }

  if (state.isDrawing) {
    finishDrawing();
  }

  if (state.isBoxSelecting) {
    finishBoxSelect();
  }

  if (state.isDragging && state.dragSnapshots) {
    state.dragSnapshots.forEach((before, id) => {
      const after = state.drawings.get(id);
      if (!after) return;

      pushUndo({
        type: "update",
        before,
        after: JSON.parse(JSON.stringify(after)),
      });
    });

    state.dragSnapshots = null;
    state.isDragging = false;
  }
}

/**
 * Zoom to fit all drawings
 */
function zoomToFit() {
  if (state.drawings.size === 0) return;

  let minX = Infinity,
    minY = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity;

  // Find bounds of all drawings
  state.drawings.forEach((drawing) => {
    const bounds = getDrawingBounds(drawing);
    minX = Math.min(minX, bounds.minX);
    minY = Math.min(minY, bounds.minY);
    maxX = Math.max(maxX, bounds.maxX);
    maxY = Math.max(maxY, bounds.maxY);
  });

  // Calculate zoom and position
  const width = maxX - minX;
  const height = maxY - minY;
  const padding = 100;

  const zoomX = (state.canvas.width - padding * 2) / width;
  const zoomY = (state.canvas.height - padding * 2) / height;
  state.camera.zoom = Math.min(zoomX, zoomY, 2);

  // Center the view
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  state.camera.x = state.canvas.width / 2 - centerX * state.camera.zoom;
  state.camera.y = state.canvas.height / 2 - centerY * state.camera.zoom;

  render();
}

/**
 * Reset view to origin
 */
function resetView() {
  state.camera.x = 0;
  state.camera.y = 0;
  state.camera.zoom = 1;
  render();
}

function clearAll() {
  pushUndo({
    type: "clear",
    before: null,
    after: Array.from(state.drawings.values()).map((d) =>
      JSON.parse(JSON.stringify(d)),
    ),
  });

  for (const id of state.drawings.keys()) {
    state.socket.emit("drawing-deleted", { id });
  }

  state.drawings.clear();
  state.selectedDrawingIds.clear();
  render();
}

// ============================================
// Rendering
// ============================================

/**
 * Main render loop
 */
function render() {
  const ctx = state.ctx;
  const canvas = state.canvas;

  // Clear canvas
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Save context state
  ctx.save();

  // Apply camera transform
  ctx.translate(state.camera.x, state.camera.y);
  ctx.scale(state.camera.zoom, state.camera.zoom);

  // Draw grid (optional - helpful for infinite canvas feel)
  drawGrid(ctx);

  // Draw all finished drawings
  state.drawings.forEach((drawing, id) => {
    drawObject(ctx, drawing, state.selectedDrawingIds.has(id));
  });

  // Draw current drawing being created
  if (state.currentDrawing) {
    drawObject(ctx, state.currentDrawing, false);
  }

  // Draw box selection
  if (state.isBoxSelecting && state.boxSelectStart && state.boxSelectEnd) {
    drawBoxSelection(ctx);
  }

  // Restore context state
  ctx.restore();
}

/**
 * Draw a subtle grid
 */
function drawGrid(ctx) {
  const gridSize = 50;
  const gridColor = "#f0f0f0";

  // Calculate visible area in world space
  const startX =
    Math.floor(-state.camera.x / state.camera.zoom / gridSize) * gridSize;
  const startY =
    Math.floor(-state.camera.y / state.camera.zoom / gridSize) * gridSize;
  const endX = startX + state.canvas.width / state.camera.zoom + gridSize;
  const endY = startY + state.canvas.height / state.camera.zoom + gridSize;

  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1 / state.camera.zoom;

  // Draw vertical lines
  for (let x = startX; x <= endX; x += gridSize) {
    ctx.beginPath();
    ctx.moveTo(x, startY);
    ctx.lineTo(x, endY);
    ctx.stroke();
  }

  // Draw horizontal lines
  for (let y = startY; y <= endY; y += gridSize) {
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(endX, y);
    ctx.stroke();
  }
}

/**
 * Draw a single drawing object
 */

// Draw selection box

/**
 * Draw a single drawing object with smoothed curves
 */
function drawObject(ctx, drawing, isSelected) {
  if (drawing.type === "freehand" && drawing.points.length > 0) {
    ctx.beginPath();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = drawing.color;
    ctx.lineWidth = drawing.thickness;

    // Apply the object's position offset
    const offsetX = drawing.position.x;
    const offsetY = drawing.position.y;

    const pts = drawing.points;

    if (pts.length < 3) {
      // Not enough points for a curve, just draw a dot or a simple line
      ctx.moveTo(pts[0].x + offsetX, pts[0].y + offsetY);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x + offsetX, pts[i].y + offsetY);
      }
    } else {
      // SMOOTHING ALGORITHM: Quadratic Bezier
      ctx.moveTo(pts[0].x + offsetX, pts[0].y + offsetY);

      for (var i = 1; i < pts.length - 2; i++) {
        // Calculate midpoint between this point and the next
        const xc = (pts[i].x + pts[i + 1].x) / 2 + offsetX;
        const yc = (pts[i].y + pts[i + 1].y) / 2 + offsetY;

        // Use the current point as the control point and the midpoint as the end
        ctx.quadraticCurveTo(pts[i].x + offsetX, pts[i].y + offsetY, xc, yc);
      }

      // For the last two points
      ctx.quadraticCurveTo(
        pts[i].x + offsetX,
        pts[i].y + offsetY,
        pts[i + 1].x + offsetX,
        pts[i + 1].y + offsetY,
      );
    }

    ctx.stroke();

    // Draw selection highlight if selected
    if (isSelected) {
      ctx.strokeStyle = "#00a2ff";
      ctx.lineWidth = (drawing.thickness + 4) / state.camera.zoom;
      ctx.globalAlpha = 0.3;
      ctx.stroke();
      ctx.globalAlpha = 1.0;
    }
  }
}

/**
 * Draw box selection rectangle
 */
function drawBoxSelection(ctx) {
  const minX = Math.min(state.boxSelectStart.x, state.boxSelectEnd.x);
  const minY = Math.min(state.boxSelectStart.y, state.boxSelectEnd.y);
  const width = Math.abs(state.boxSelectEnd.x - state.boxSelectStart.x);
  const height = Math.abs(state.boxSelectEnd.y - state.boxSelectStart.y);

  // Fill
  ctx.fillStyle = "rgba(37, 99, 235, 0.1)";
  ctx.fillRect(minX, minY, width, height);

  // Border
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 2 / state.camera.zoom;
  ctx.setLineDash([5 / state.camera.zoom, 5 / state.camera.zoom]);
  ctx.strokeRect(minX, minY, width, height);
  ctx.setLineDash([]);
}

// ============================================
// Utility Functions
// ============================================

/**
 * Get mouse position relative to canvas
 */
function getMousePos(e) {
  const rect = state.canvas.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

/**
 * Convert screen coordinates to world coordinates
 */
function screenToWorld(screenPos) {
  return {
    x: (screenPos.x - state.camera.x) / state.camera.zoom,
    y: (screenPos.y - state.camera.y) / state.camera.zoom,
  };
}

/**
 * Generate a unique ID for drawings
 */
function generateId() {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}
